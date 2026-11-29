import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { runAsSystem } from '../audit/audit-context.js';
import { AuditService } from '../audit/audit.service.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { RETENTION_LOCKS, type CleanupResult, type SkippedRun } from './retention-jobs.js';
import { withRetentionLock } from './retention-lock.js';

/** Sessões vencidas (ou paradas) há mais que isto são apagadas (RET-05). */
export const SESSION_GRACE_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * Limpeza de dados auxiliares (RET-05, feature 016, D117), numa transação com `RETENTION_CLEANUP_RUN`: apaga sessões da
 * equipe vencidas ou sem atividade há mais de 30 dias e grava `EXPIRED` nos pedidos de revelação aprovados com a janela
 * vencida (a leitura já mostrava `EXPIRED`, D103). Códigos de recuperação usados e sessões revogadas já são apagados na
 * hora (feature 006).
 */
@Injectable()
export class RetentionCleanupService {
  private readonly logger = new Logger(RetentionCleanupService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  run(): Promise<CleanupResult | SkippedRun> {
    return runAsSystem(async () => {
      const result = await withRetentionLock(this.ds, RETENTION_LOCKS.cleanup, () => this.clean());
      if (!result) {
        this.logger.log('Limpeza já em execução: esta execução foi pulada');
        return { skipped: true };
      }
      this.logger.log({ ...result }, 'Limpeza de dados auxiliares concluída');
      return result;
    });
  }

  private clean(): Promise<CleanupResult> {
    const now = this.clock.now();
    const cutoff = new Date(now.getTime() - SESSION_GRACE_DAYS * DAY_MS);
    return this.ds.transaction(async (m) => {
      const [, sessionsDeleted] = (await m.query(`DELETE FROM sessions WHERE expires_at < $1 OR last_active_at < $1`, [
        cutoff,
      ])) as [unknown, number];
      const [, revealRequestsExpired] = (await m.query(
        `UPDATE identity_reveal_requests SET status = 'EXPIRED' WHERE status = 'APPROVED' AND expires_at <= $1`,
        [now],
      )) as [unknown, number];
      const result = { sessionsDeleted, revealRequestsExpired };
      await this.audit.record(
        {
          action: AuditAction.RETENTION_CLEANUP_RUN,
          resourceType: AuditResourceType.SYSTEM,
          result: AuditResult.SUCCESS,
          metadata: { ...result },
        },
        m,
      );
      return result;
    });
  }
}
