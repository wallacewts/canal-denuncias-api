import { Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import type { Priority } from '../../common/enums/priority.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { REPORT_CLOSED_MESSAGE } from './assignment.service.js';
import { CaseStateService } from './case-state.service.js';
import type { ReportCaseState } from './case.responses.js';
import { OPEN_STATUSES } from './report-state-machine.js';

/**
 * Prioridade (CASE-04, research R2): uma instrução condicionada a denúncia aberta e valor diferente, com o anterior pelo
 * `RETURNING old` do PostgreSQL 18 (sem ler e salvar). Nenhuma linha: relê para distinguir "mesmo valor" (200 sem
 * gravar nem auditar) de "encerrada" (409 `REPORT_CLOSED`).
 */
@Injectable()
export class PriorityService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly states: CaseStateService,
  ) {}

  async set(user: StaffUser, id: string, priority: Priority): Promise<ReportCaseState> {
    const facts = await this.access.resolve(user, id, 'reports.triage');
    await this.authorization.authorize(ReportsPolicy, 'triage', user, facts);
    await this.ds.transaction(async (m) => {
      const [rows] = (await m.query(
        `UPDATE reports SET priority = $2::priority, updated_at = now()
          WHERE id = $1 AND status = ANY($3::report_status[]) AND priority IS DISTINCT FROM $2::priority
          RETURNING old.priority::text AS before`,
        [id, priority, OPEN_STATUSES],
      )) as [Array<{ before: Priority | null }>, number];
      if (rows.length === 0) {
        const [current] = (await m.query(`SELECT status::text AS status FROM reports WHERE id = $1`, [id])) as Array<{
          status: string;
        }>;
        if (!OPEN_STATUSES.includes(current?.status as never)) {
          throw new DomainConflictError('REPORT_CLOSED', REPORT_CLOSED_MESSAGE);
        }
        return;
      }
      const before = rows[0].before;
      await this.audit.record(
        {
          action: AuditAction.REPORT_PRIORITY_CHANGED,
          resourceType: AuditResourceType.REPORT,
          resourceId: id,
          result: AuditResult.SUCCESS,
          metadata: { ...(before ? { from: before } : {}), to: priority },
        },
        m,
      );
    });
    return this.states.state(user, id);
  }
}
