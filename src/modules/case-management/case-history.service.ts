import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import type { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import type { ReportStatus } from '../../common/enums/report-status.enum.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { CaseTextCipher } from './case-text-cipher.js';
import type { CaseHistory, HistoryEvent } from './case.responses.js';

/** Teto da linha do tempo (exceção justificada ao `paginate()`, D86): acima disso, erro genérico e log só com o id. */
export const HISTORY_MAX_EVENTS = 1000;

/** Desempate no mesmo instante (escritas da mesma transação): retirada antes de nova atribuição e do bloqueio. */
const RANK: Record<HistoryEvent['type'], number> = {
  STATUS_CHANGED: 0,
  UNASSIGNED: 1,
  ASSIGNED: 2,
  ACCESS_UNBLOCKED: 3,
  ACCESS_BLOCKED: 4,
};

interface StatusRow {
  id: string;
  from_status: ReportStatus | null;
  to_status: ReportStatus;
  outcome: ReportOutcome | null;
  actor_type: 'STAFF' | 'REPORTER' | 'SYSTEM';
  actor_id: string | null;
  actor_name: string | null;
  justification_enc: Buffer | null;
  created_at: Date;
}

interface PeriodRow {
  id: string;
  user_id: string;
  user_name: string;
  opened_by_id: string;
  opened_by_name: string;
  opened_at: Date;
  closed_by_id: string | null;
  closed_by_name: string | null;
  closed_at: Date | null;
}

type Sortable = { event: HistoryEvent; at: Date; id: string };

const staff = (id: string, name: string | null) => ({ type: 'STAFF' as const, user: { id, name: name ?? '' } });

/**
 * Linha do tempo única do caso (CASE-07, research R8, D86): mudanças de status (justificativas decifradas com uma
 * chamada ao Vault), atribuições e retiradas, bloqueios e desbloqueios, em ordem de instante. Nunca o motivo do bloqueio
 * nem dado do denunciante. A leitura grava `REPORT_VIEWED` antes da resposta.
 */
@Injectable()
export class CaseHistoryService {
  private readonly logger = new Logger(CaseHistoryService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly cipher: CaseTextCipher,
  ) {}

  async history(user: StaffUser, reportId: string): Promise<CaseHistory> {
    const facts = await this.access.resolve(user, reportId, 'reports.read', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'read', user, facts);

    const statuses = (await this.ds.query(
      `SELECT h.id::text AS id, h.from_status, h.to_status, h.outcome, h.actor_type, h.actor_user_id::text AS actor_id,
              u.name AS actor_name, h.justification_enc, h.created_at
         FROM report_status_history h LEFT JOIN users u ON u.id = h.actor_user_id
        WHERE h.report_id = $1
        LIMIT ${HISTORY_MAX_EVENTS + 1}`,
      [reportId],
    )) as StatusRow[];
    const assignments = await this.periods(
      `SELECT a.id::text AS id, a.user_id::text AS user_id, u.name AS user_name,
              a.assigned_by_id::text AS opened_by_id, o.name AS opened_by_name, a.assigned_at AS opened_at,
              a.released_by_id::text AS closed_by_id, c.name AS closed_by_name, a.released_at AS closed_at
         FROM report_assignments a
         JOIN users u ON u.id = a.user_id JOIN users o ON o.id = a.assigned_by_id
         LEFT JOIN users c ON c.id = a.released_by_id
        WHERE a.report_id = $1`,
      reportId,
    );
    const blocks = await this.periods(
      `SELECT b.id::text AS id, b.user_id::text AS user_id, u.name AS user_name,
              b.created_by_id::text AS opened_by_id, o.name AS opened_by_name, b.created_at AS opened_at,
              b.released_by_id::text AS closed_by_id, c.name AS closed_by_name, b.released_at AS closed_at
         FROM report_access_blocks b
         JOIN users u ON u.id = b.user_id JOIN users o ON o.id = b.created_by_id
         LEFT JOIN users c ON c.id = b.released_by_id
        WHERE b.report_id = $1`,
      reportId,
    );

    const sealed = statuses.filter((s) => s.justification_enc !== null);
    const opened = await this.cipher.openMany(
      reportId,
      sealed.map((s) => ({
        field: 'report_status_history.justification_enc' as const,
        recordId: s.id,
        sealed: s.justification_enc!,
      })),
    );
    const justifications = new Map(sealed.map((s, i) => [s.id, opened[i]]));

    const events: Sortable[] = [
      ...statuses.map((s) => ({
        at: s.created_at,
        id: s.id,
        event: {
          type: 'STATUS_CHANGED' as const,
          at: s.created_at.toISOString(),
          actor:
            s.actor_type === 'STAFF' && s.actor_id
              ? staff(s.actor_id, s.actor_name)
              : { type: s.actor_type === 'REPORTER' ? ('REPORTER' as const) : ('SYSTEM' as const) },
          from: s.from_status,
          to: s.to_status,
          outcome: s.outcome,
          justification: justifications.get(s.id) ?? null,
        },
      })),
      ...this.periodEvents(assignments, 'ASSIGNED', 'UNASSIGNED', false),
      ...this.periodEvents(blocks, 'ACCESS_BLOCKED', 'ACCESS_UNBLOCKED', true),
    ];
    if (events.length > HISTORY_MAX_EVENTS) {
      this.logger.error({ reportId, events: events.length }, 'Linha do tempo acima do teto');
      throw new InternalServerErrorException('Linha do tempo indisponível.');
    }
    events.sort(
      (a, b) => a.at.getTime() - b.at.getTime() || RANK[a.event.type] - RANK[b.event.type] || a.id.localeCompare(b.id),
    );

    await this.audit.record({
      action: AuditAction.REPORT_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: reportId,
      result: AuditResult.SUCCESS,
    });
    return { items: events.map((e) => e.event) };
  }

  private async periods(sql: string, reportId: string): Promise<PeriodRow[]> {
    return (await this.ds.query(`${sql} LIMIT ${HISTORY_MAX_EVENTS + 1}`, [reportId])) as PeriodRow[];
  }

  private periodEvents(
    rows: PeriodRow[],
    open: 'ASSIGNED' | 'ACCESS_BLOCKED',
    close: 'UNASSIGNED' | 'ACCESS_UNBLOCKED',
    withSelf: boolean,
  ): Sortable[] {
    const result: Sortable[] = [];
    for (const r of rows) {
      const user = { id: r.user_id, name: r.user_name };
      const base = { at: r.opened_at.toISOString(), actor: staff(r.opened_by_id, r.opened_by_name), user };
      result.push({
        at: r.opened_at,
        id: r.id,
        event: (withSelf
          ? { type: open, ...base, self: r.user_id === r.opened_by_id }
          : { type: open, ...base }) as HistoryEvent,
      });
      if (r.closed_at && r.closed_by_id) {
        result.push({
          at: r.closed_at,
          id: r.id,
          event: {
            type: close,
            at: r.closed_at.toISOString(),
            actor: staff(r.closed_by_id, r.closed_by_name),
            user,
          } as HistoryEvent,
        });
      }
    }
    return result;
  }
}
