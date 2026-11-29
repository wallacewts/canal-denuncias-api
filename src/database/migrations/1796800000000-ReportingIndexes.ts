import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Indicadores agregados (feature 020, D125): as faixas de data do resumo, da série mensal e do CSV filtram por
 * recebimento e por encerramento. Só índices; nenhuma coluna nova.
 */
export class ReportingIndexes1796800000000 implements MigrationInterface {
  name = 'ReportingIndexes1796800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX "IDX_reports_received_at" ON "reports" ("received_at")`);
    await q.query(`CREATE INDEX "IDX_reports_closed_at" ON "reports" ("closed_at") WHERE "closed_at" IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "public"."IDX_reports_closed_at"`);
    await q.query(`DROP INDEX "public"."IDX_reports_received_at"`);
  }
}
