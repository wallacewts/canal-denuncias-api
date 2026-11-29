import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { errorName } from '../../common/events/domain-events.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { runAsSystem } from '../audit/audit-context.js';
import { AuditService } from '../audit/audit.service.js';
import { IdentityVaultService } from '../identity-vault/identity-vault.service.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { RETENTION_LOCKS, type PurgeResult, type SkippedRun } from './retention-jobs.js';
import { withRetentionLock } from './retention-lock.js';

/** Denúncias por lote na seleção (keyset, sem carregar tudo). */
export const PURGE_BATCH = 50;

/** Marcador que substitui o hash da chave do denunciante na denúncia expurgada (D118; CHECK no banco). */
export const SHREDDED_KEY_MARKER = 'SHREDDED';

/** Posição no keyset: o instante em microssegundos (o `Date` do JS perderia a posição exata e repetiria a linha). */
interface Candidate {
  id: string;
  micros: string;
}

/** Vencida e sem hold, ou com o expurgo já iniciado (que vai até o fim, D113). */
const ELIGIBLE = `shredded_at IS NULL AND retention_until IS NOT NULL
  AND (shredding_started_at IS NOT NULL OR (retention_until <= $1 AND legal_hold = false))`;

const deleted = (result: unknown): number => (result as [unknown, number])[1];

/**
 * Expurgo por crypto-shredding (RET-02, feature 016, D113, D114). Uma execução fixa o instante no início, percorre as
 * candidatas por keyset `(retention_until, id)` em lotes e expurga cada uma em três passos: marca o início (o legal hold
 * passa a ser recusado), apaga os objetos do storage e, numa transação com a denúncia travada, apaga o conteúdo, destrói
 * a chave de dados e grava `REPORT_SHREDDED`. Falha numa denúncia conta e segue. Nada de conteúdo em log: só o id da
 * denúncia e o nome do erro.
 */
@Injectable()
export class RetentionPurgeService {
  private readonly logger = new Logger(RetentionPurgeService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
    private readonly identity: IdentityVaultService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  /** Uma execução completa, com a trava da rotina e o `RETENTION_RUN`. Ator sistema (job, CLI ou teste). */
  run(): Promise<PurgeResult | SkippedRun> {
    return runAsSystem(async () => {
      const result = await withRetentionLock(this.ds, RETENTION_LOCKS.purge, () => this.purgeAll());
      if (!result) {
        this.logger.log('Expurgo já em execução: esta execução foi pulada');
        return { skipped: true };
      }
      await this.audit.record({
        action: AuditAction.RETENTION_RUN,
        resourceType: AuditResourceType.SYSTEM,
        result: AuditResult.SUCCESS,
        metadata: { ...result },
      });
      this.logger.log({ ...result }, 'Expurgo por retenção concluído');
      return result;
    });
  }

  private async purgeAll(): Promise<PurgeResult> {
    const now = this.clock.now();
    const result: PurgeResult = { shredded: 0, failed: 0 };
    let after: Candidate | null = null;
    for (;;) {
      const batch = await this.candidates(now, after);
      for (const candidate of batch) {
        try {
          if (await this.shredReport(candidate.id, now)) result.shredded++;
        } catch (error) {
          result.failed++;
          this.logger.warn({ reportId: candidate.id, error: errorName(error) }, 'Falha ao expurgar denúncia');
        }
      }
      if (batch.length < PURGE_BATCH) return result;
      after = batch.at(-1)!;
    }
  }

  private async candidates(now: Date, after: Candidate | null): Promise<Candidate[]> {
    const cursor = after
      ? `AND (retention_until, id) > (TIMESTAMPTZ 'epoch' + $3::bigint * INTERVAL '1 microsecond', $4::uuid)`
      : '';
    return (await this.ds.query(
      `SELECT id::text AS id, (EXTRACT(EPOCH FROM retention_until) * 1000000)::bigint::text AS micros
         FROM reports WHERE ${ELIGIBLE} ${cursor}
        ORDER BY retention_until, reports.id LIMIT $2`,
      after ? [now, PURGE_BATCH, after.micros, after.id] : [now, PURGE_BATCH],
    )) as Candidate[];
  }

  /**
   * Expurga uma denúncia (idempotente). `true` se esta chamada expurgou; `false` se não era elegível (hold ligado no
   * meio, prazo futuro) ou se outra chamada terminou antes. Erro do storage ou do banco sobe para quem chama.
   */
  shredReport(reportId: string, now: Date): Promise<boolean> {
    return runAsSystem(async () => {
      // 1. Início: uma instrução condicionada na linha (o hold é gravado condicionado a este campo nulo).
      const started = (await this.ds.query(
        `UPDATE reports SET shredding_started_at = COALESCE(shredding_started_at, $1)
          WHERE id = $2 AND ${ELIGIBLE} RETURNING id`,
        [now, reportId],
      )) as [unknown[], number];
      if (started[1] === 0) return false;

      // 2. Storage, fora de transação (D100: idempotente; as linhas guardam as chaves para repetir).
      await this.attachments.deleteAllForReport(reportId);

      // 3. Banco, com a denúncia travada; outra chamada que chegou antes já terminou → nada a fazer.
      return this.ds.transaction(async (m) => {
        const [row] = (await m.query(`SELECT shredded_at, shredding_started_at FROM reports WHERE id = $1 FOR UPDATE`, [
          reportId,
        ])) as Array<{ shredded_at: Date | null; shredding_started_at: Date | null }>;
        if (!row || row.shredded_at || !row.shredding_started_at) return false;

        // Anexos antes das mensagens (`message_id`).
        const attachments = deleted(await m.query(`DELETE FROM attachments WHERE report_id = $1`, [reportId]));
        const messages = deleted(await m.query(`DELETE FROM messages WHERE report_id = $1`, [reportId]));
        const notes = deleted(await m.query(`DELETE FROM internal_notes WHERE report_id = $1`, [reportId]));
        await m.query(`DELETE FROM report_access_blocks WHERE report_id = $1`, [reportId]);
        await m.query(`DELETE FROM report_legal_hold_events WHERE report_id = $1`, [reportId]);
        const identity = await this.identity.deleteAllForReport(m, reportId);
        await m.query(
          `UPDATE report_status_history SET justification_enc = NULL
            WHERE report_id = $1 AND justification_enc IS NOT NULL`,
          [reportId],
        );
        const done = (await m.query(
          `UPDATE reports SET content_enc = NULL, wrapped_dek = NULL, access_key_hash = $2, shredded_at = $3,
                  updated_at = now()
            WHERE id = $1 AND shredded_at IS NULL`,
          [reportId, SHREDDED_KEY_MARKER, now],
        )) as [unknown, number];
        if (done[1] !== 1) throw new Error('Denúncia mudou durante o expurgo');

        await this.audit.record(
          {
            action: AuditAction.REPORT_SHREDDED,
            resourceType: AuditResourceType.REPORT,
            resourceId: reportId,
            result: AuditResult.SUCCESS,
            metadata: {
              attachments,
              messages,
              notes,
              revealRequests: identity.requests,
              identity: identity.identity,
            },
          },
          m,
        );
        return true;
      });
    });
  }
}
