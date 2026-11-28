import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Acompanhamento público (feature 010, research R5, D78):
 * - `reports.reply_due_at`: prazo de resposta do denunciante, gravado (não recalculado quando o parâmetro muda) e
 *   presente se, e somente se, a denúncia estiver em `AWAITING_REPORTER`. Quem grava e limpa é a transição de status
 *   (CASE-01); a PUB-03 só lê.
 * - Desfecho obrigatório em `CONCLUDED` (o status público de `ARCHIVED` depende disso).
 *
 * Preenchimento defensivo antes do CHECK: denúncia que já estivesse em `AWAITING_REPORTER` recebe o prazo a partir da
 * última entrada no status (ou do recebimento) mais `reporter.replyDeadlineDays`. A leitura de `settings` por SQL é
 * exceção desta migration; os módulos leem parâmetros só pelo `SettingsService`.
 */
export class ReporterTracking1796300000000 implements MigrationInterface {
  name = 'ReporterTracking1796300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "reports" ADD "reply_due_at" TIMESTAMP WITH TIME ZONE`);
    await q.query(`
      UPDATE "reports" r
         SET "reply_due_at" = COALESCE(
               (SELECT max(h."created_at") FROM "report_status_history" h
                 WHERE h."report_id" = r."id" AND h."to_status" = 'AWAITING_REPORTER'),
               r."received_at")
             + make_interval(days => (SELECT (s."value" #>> '{}')::int FROM "settings" s
                                       WHERE s."key" = 'reporter.replyDeadlineDays'))
       WHERE r."status" = 'AWAITING_REPORTER'`);
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_reply_due_at_awaiting" CHECK (("status" = 'AWAITING_REPORTER') = ("reply_due_at" IS NOT NULL))`,
    );
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_concluded_has_outcome" CHECK ("status" <> 'CONCLUDED' OR "outcome" IS NOT NULL)`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_concluded_has_outcome"`);
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_reply_due_at_awaiting"`);
    await q.query(`ALTER TABLE "reports" DROP COLUMN "reply_due_at"`);
  }
}
