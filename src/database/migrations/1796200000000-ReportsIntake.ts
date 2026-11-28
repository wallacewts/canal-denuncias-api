import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Denúncias (feature 009, research R8, D67, D68): o banco também guarda as regras críticas do envio.
 * - Protocolo no formato `DV-XXXXX-XXXXX`, em base32 Crockford (sem I, L, O, U).
 * - `access_key_hash` só como argon2id (formato PHC): o banco recusa gravar a chave em claro.
 * - Índice `(due_at, id)` para a ordem padrão da caixa (vencidas primeiro, D71).
 * Nenhuma denúncia real existe antes desta migration.
 */
export class ReportsIntake1796200000000 implements MigrationInterface {
  name = 'ReportsIntake1796200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_protocol_format" CHECK ("protocol" ~ '^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$')`,
    );
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_access_key_hash_argon2id" CHECK ("access_key_hash" LIKE '$argon2id$%')`,
    );
    await q.query(`CREATE INDEX "IDX_reports_due_at_id" ON "reports" ("due_at", "id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "public"."IDX_reports_due_at_id"`);
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_access_key_hash_argon2id"`);
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_protocol_format"`);
  }
}
