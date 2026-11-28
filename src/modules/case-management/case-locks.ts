import { InternalServerErrorException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import type { ReportStatus } from '../../common/enums/report-status.enum.js';

export interface LockedReport {
  status: ReportStatus;
  /** Para o status público na mensagem do denunciante (`reporterCanReply`, feature 012). */
  outcome: ReportOutcome | null;
  assigned_to_id: string | null;
}

/**
 * Trava a linha da denúncia no início de uma escrita que mexe em mais de uma tabela (atribuição, bloqueio, mensagem; D81, D84, D88).
 * Ordem fixa: denúncia antes da pessoa. Removida entre o `resolve` e a trava: erro genérico, sem 404 próprio.
 */
export async function lockReport(manager: EntityManager, reportId: string): Promise<LockedReport> {
  const [row] = (await manager.query(
    `SELECT status, outcome, assigned_to_id::text AS assigned_to_id FROM reports WHERE id = $1 FOR UPDATE`,
    [reportId],
  )) as LockedReport[];
  if (!row) throw new InternalServerErrorException('Denúncia indisponível.');
  return row;
}

/** Fecha a atribuição aberta (troca, retirada, bloqueio da responsável) e zera o responsável da denúncia. */
export async function releaseAssignment(
  manager: EntityManager,
  reportId: string,
  releasedById: string,
  now: Date,
): Promise<void> {
  await manager.query(
    `UPDATE report_assignments SET released_at = $3, released_by_id = $2 WHERE report_id = $1 AND released_at IS NULL`,
    [reportId, releasedById, now],
  );
  await manager.query(`UPDATE reports SET assigned_to_id = NULL, updated_at = now() WHERE id = $1`, [reportId]);
}
