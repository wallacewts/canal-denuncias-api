import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { DomainConflictError, DomainError } from '../../common/http/domain-error.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { RetentionPolicy } from '../access-control/policies/retention.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { CaseTextCipher } from '../case-management/case-text-cipher.js';
import { newRecordId } from '../crypto/record-id.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import type { LegalHoldHistory, LegalHoldState } from './retention.responses.js';

const JUSTIFICATION_FIELD = 'report_legal_hold_events.justification_enc';
/** Teto do histórico devolvido (sem paginação, D115). */
export const LEGAL_HOLD_HISTORY_CAP = 200;

interface HoldRow {
  legal_hold: boolean;
  shredding_started_at: Date | null;
  shredded_at: Date | null;
}

interface EventRow {
  id: string;
  legal_hold: boolean;
  created_at: Date;
  actor_id: string;
  actor_name: string;
  justification_enc: Buffer;
}

const shredded = () => new DomainError(410, 'REPORT_SHREDDED', 'O conteúdo desta denúncia foi expurgado.');
const shredding = () =>
  new DomainConflictError('REPORT_SHREDDING', 'O expurgo desta denúncia já começou e não pode ser suspenso.');

/**
 * Legal hold (RET-03, feature 016, D115): só o DPO (`retention.manage`, escopo com bloqueio por conflito) liga e desliga,
 * com justificativa cifrada pela DEK da denúncia antes da transação. A gravação trava a denúncia e só muda o estado se o
 * expurgo não começou (D113); o mesmo estado responde sem gravar. O histórico decifra as justificativas e grava a leitura
 * na trilha antes de responder.
 */
@Injectable()
export class LegalHoldService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly cipher: CaseTextCipher,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async change(user: StaffUser, reportId: string, legalHold: boolean, justification: string): Promise<LegalHoldState> {
    const facts = await this.access.resolve(user, reportId, 'retention.manage', { content: true });
    await this.authorization.authorize(RetentionPolicy, 'manageReport', user, facts);

    const current = await this.state(reportId);
    if (current.legal_hold === legalHold) return { legalHold };
    if (current.shredding_started_at) throw shredding();

    const eventId = newRecordId();
    const sealed = await this.cipher.seal(reportId, JUSTIFICATION_FIELD, eventId, justification);
    return this.ds.transaction(async (m) => {
      const [row] = (await m.query(
        `SELECT legal_hold, shredding_started_at, shredded_at FROM reports WHERE id = $1 FOR UPDATE`,
        [reportId],
      )) as HoldRow[];
      if (!row) throw new InternalServerErrorException('Denúncia indisponível.');
      if (row.shredded_at) throw shredded();
      if (row.shredding_started_at) throw shredding();
      if (row.legal_hold === legalHold) return { legalHold };

      const now = this.clock.now();
      await m.query(`UPDATE reports SET legal_hold = $2, updated_at = now() WHERE id = $1`, [reportId, legalHold]);
      await m.query(
        `INSERT INTO report_legal_hold_events (id, report_id, legal_hold, actor_user_id, justification_enc, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [eventId, reportId, legalHold, user.id, sealed, now],
      );
      await this.audit.record(
        {
          action: AuditAction.LEGAL_HOLD_CHANGED,
          resourceType: AuditResourceType.REPORT,
          resourceId: reportId,
          result: AuditResult.SUCCESS,
          metadata: { legalHold },
        },
        m,
      );
      return { legalHold };
    });
  }

  async history(user: StaffUser, reportId: string): Promise<LegalHoldHistory> {
    const facts = await this.access.resolve(user, reportId, 'retention.manage', { content: true });
    await this.authorization.authorize(RetentionPolicy, 'manageReport', user, facts);

    const current = await this.state(reportId);
    const rows = (await this.ds.query(
      `SELECT e.id::text AS id, e.legal_hold, e.created_at, u.id::text AS actor_id, u.name AS actor_name,
              e.justification_enc
         FROM report_legal_hold_events e
         JOIN users u ON u.id = e.actor_user_id
        WHERE e.report_id = $1
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT $2`,
      [reportId, LEGAL_HOLD_HISTORY_CAP],
    )) as EventRow[];
    const justifications = await this.cipher.openMany(
      reportId,
      rows.map((r) => ({ field: JUSTIFICATION_FIELD, recordId: r.id, sealed: r.justification_enc })),
    );
    await this.audit.record({
      action: AuditAction.LEGAL_HOLD_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: reportId,
      result: AuditResult.SUCCESS,
      metadata: { count: rows.length },
    });
    return {
      legalHold: current.legal_hold,
      events: rows.map((r, i) => ({
        id: r.id,
        legalHold: r.legal_hold,
        createdAt: r.created_at.toISOString(),
        actor: { id: r.actor_id, name: r.actor_name },
        justification: justifications[i],
      })),
    };
  }

  private async state(reportId: string): Promise<HoldRow> {
    const [row] = (await this.ds.query(
      `SELECT legal_hold, shredding_started_at, shredded_at FROM reports WHERE id = $1`,
      [reportId],
    )) as HoldRow[];
    // Removida entre o `resolve` e a leitura: erro genérico, sem 404 próprio.
    if (!row) throw new InternalServerErrorException('Denúncia indisponível.');
    return row;
  }
}
