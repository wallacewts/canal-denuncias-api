import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import { DOMAIN_EVENTS, publishDomainEvent } from '../../common/events/domain-events.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { lockReport, releaseAssignment } from './case-locks.js';
import { CaseStateService } from './case-state.service.js';
import type { AssignableUsers, ReportCaseState } from './case.responses.js';
import { isOpen } from './report-state-machine.js';

export const REPORT_CLOSED_MESSAGE = 'A denúncia está encerrada.';

/**
 * Atribuição (CASE-03, research R5, D84). Trava a denúncia (`FOR UPDATE`) e depois a analista (`FOR SHARE`), e confere
 * status e perfil da pessoa já com a trava (cada conferência numa instrução nova, para ver o que foi confirmado antes
 * da trava): a desativação da feature 005 trava a pessoa (`FOR UPDATE`) e conta as abertas, então uma das duas
 * operações sempre vê a outra (R4 da feature 005). Repetir a mesma pessoa ou retirar sem responsável não grava nada.
 */
@Injectable()
export class AssignmentService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly states: CaseStateService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
    private readonly events: EventEmitter2,
  ) {}

  async assign(user: StaffUser, id: string, userId: string): Promise<ReportCaseState> {
    await this.authorizeTriage(user, id);
    const assignmentId = await this.ds.transaction(async (m): Promise<string | null> => {
      const report = await lockReport(m, id);
      if (!isOpen(report.status)) throw new DomainConflictError('REPORT_CLOSED', REPORT_CLOSED_MESSAGE);
      if (report.assigned_to_id === userId) return null;
      await this.assertEligible(m, id, userId);
      const now = this.clock.now();
      if (report.assigned_to_id) {
        await releaseAssignment(m, id, user.id, now);
        await this.record(m, AuditAction.REPORT_UNASSIGNED, id, report.assigned_to_id);
      }
      const [assignment] = (await m.query(
        `INSERT INTO report_assignments (report_id, user_id, assigned_by_id, assigned_at) VALUES ($1, $2, $3, $4)
         RETURNING id::text AS id`,
        [id, userId, user.id, now],
      )) as Array<{ id: string }>;
      await m.query(`UPDATE reports SET assigned_to_id = $2, updated_at = now() WHERE id = $1`, [id, userId]);
      await this.record(m, AuditAction.REPORT_ASSIGNED, id, userId);
      return assignment.id;
    });
    // Depois do commit, só quando houve atribuição nova (D109, D111).
    if (assignmentId) {
      publishDomainEvent(this.events, DOMAIN_EVENTS.reportAssigned, {
        reportId: id,
        assignmentId,
        assigneeId: userId,
        assignedById: user.id,
      });
    }
    return this.states.state(user, id);
  }

  async unassign(user: StaffUser, id: string): Promise<ReportCaseState> {
    await this.authorizeTriage(user, id);
    await this.ds.transaction(async (m) => {
      const report = await lockReport(m, id);
      if (!isOpen(report.status)) throw new DomainConflictError('REPORT_CLOSED', REPORT_CLOSED_MESSAGE);
      if (!report.assigned_to_id) return;
      await releaseAssignment(m, id, user.id, this.clock.now());
      await this.record(m, AuditAction.REPORT_UNASSIGNED, id, report.assigned_to_id);
    });
    return this.states.state(user, id);
  }

  /** Analistas elegíveis: ativas, com o perfil e sem bloqueio ativo na denúncia; por nome, até 500 (exceção ao paginate). */
  async eligible(user: StaffUser, id: string): Promise<AssignableUsers> {
    await this.authorizeTriage(user, id);
    const items = (await this.ds.query(
      `SELECT u.id::text AS id, u.name
         FROM users u
        WHERE u.status = 'ACTIVE'
          AND EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = 'ANALYST')
          AND NOT EXISTS (SELECT 1 FROM report_access_blocks b
                           WHERE b.report_id = $1 AND b.user_id = u.id AND b.released_at IS NULL)
        ORDER BY lower(u.name), u.id
        LIMIT 500`,
      [id],
    )) as Array<{ id: string; name: string }>;
    return { items };
  }

  private async authorizeTriage(user: StaffUser, id: string): Promise<void> {
    const facts = await this.access.resolve(user, id, 'reports.triage');
    await this.authorization.authorize(ReportsPolicy, 'triage', user, facts);
  }

  private async assertEligible(m: EntityManager, reportId: string, userId: string): Promise<void> {
    const [person] = (await m.query(`SELECT status FROM users WHERE id = $1 FOR SHARE`, [userId])) as Array<{
      status: string;
    }>;
    const notEligible = () =>
      new DomainConflictError('ASSIGNEE_NOT_ELIGIBLE', 'Só é possível atribuir a uma Analista ativa.');
    if (person?.status !== 'ACTIVE') throw notEligible();
    const [facts] = (await m.query(
      `SELECT EXISTS (SELECT 1 FROM user_roles WHERE user_id = $2 AND role = 'ANALYST') AS analyst,
              EXISTS (SELECT 1 FROM report_access_blocks
                       WHERE report_id = $1 AND user_id = $2 AND released_at IS NULL) AS blocked`,
      [reportId, userId],
    )) as Array<{ analyst: boolean; blocked: boolean }>;
    if (!facts.analyst) throw notEligible();
    if (facts.blocked) {
      throw new DomainConflictError('ASSIGNEE_BLOCKED', 'A pessoa está impedida de acessar esta denúncia (conflito).');
    }
  }

  private record(m: EntityManager, action: AuditAction, reportId: string, userId: string) {
    return this.audit.record(
      {
        action,
        resourceType: AuditResourceType.REPORT,
        resourceId: reportId,
        result: AuditResult.SUCCESS,
        metadata: { userId },
      },
      m,
    );
  }
}
