import type { MigrationInterface, QueryRunner } from 'typeorm';

const ARGON2ID_ONLY = `"access_key_hash" LIKE '$argon2id$%'`;
const ARGON2ID_OR_MARKER = `${ARGON2ID_ONLY} OR ("shredded_at" IS NOT NULL AND "access_key_hash" = 'SHREDDED')`;

/**
 * Retenção e expurgo (feature 016, research R1, R3, R6; D113, D115, D118):
 * - `reports.legal_hold` (RET-03) e `reports.shredding_started_at` (início do expurgo: depois dele, o hold é recusado);
 * - CHECK: expurgo iniciado só sem hold e com data de expurgo;
 * - CHECK do hash da chave: o marcador `SHREDDED` só em denúncia expurgada (o argon2id segue obrigatório nas demais);
 * - índice parcial `(retention_until, id)` das não expurgadas (seleção do expurgo e lista dos próximos expurgos);
 * - `report_legal_hold_events`: histórico do hold com a justificativa cifrada, apagado com a denúncia.
 * O `app_runtime` recebe os privilégios da tabela nova pelos privilégios padrão do `app_migrator`.
 */
export class RetentionPurge1796700000000 implements MigrationInterface {
  name = 'RetentionPurge1796700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE TABLE "report_legal_hold_events" ("id" uuid NOT NULL DEFAULT uuidv7(), "report_id" uuid NOT NULL, "legal_hold" boolean NOT NULL, "actor_user_id" uuid NOT NULL, "justification_enc" bytea NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_35166403d42a88e45052cfdd8be" PRIMARY KEY ("id"))`,
    );
    await q.query(
      `CREATE INDEX "IDX_5869905049747b5b785d2fa4a2" ON "report_legal_hold_events" ("report_id", "created_at")`,
    );
    await q.query(`ALTER TABLE "reports" ADD "shredding_started_at" TIMESTAMP WITH TIME ZONE`);
    await q.query(`ALTER TABLE "reports" ADD "legal_hold" boolean NOT NULL DEFAULT false`);
    await q.query(
      `CREATE INDEX "IDX_reports_retention_pending" ON "reports" ("retention_until", "id") WHERE "shredded_at" IS NULL`,
    );
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_shredding_not_held" CHECK ("shredding_started_at" IS NULL OR ("legal_hold" = false AND "retention_until" IS NOT NULL))`,
    );
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_access_key_hash_argon2id"`);
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_access_key_hash_argon2id" CHECK (${ARGON2ID_OR_MARKER})`,
    );
    await q.query(
      `ALTER TABLE "report_legal_hold_events" ADD CONSTRAINT "FK_ce2054538a16b4c1f33dbbe5259" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await q.query(
      `ALTER TABLE "report_legal_hold_events" ADD CONSTRAINT "FK_384e86be0c02c3a2bf7e4fb8a71" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "report_legal_hold_events" DROP CONSTRAINT "FK_384e86be0c02c3a2bf7e4fb8a71"`);
    await q.query(`ALTER TABLE "report_legal_hold_events" DROP CONSTRAINT "FK_ce2054538a16b4c1f33dbbe5259"`);
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_access_key_hash_argon2id"`);
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_access_key_hash_argon2id" CHECK (${ARGON2ID_ONLY})`,
    );
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_shredding_not_held"`);
    await q.query(`DROP INDEX "public"."IDX_reports_retention_pending"`);
    await q.query(`ALTER TABLE "reports" DROP COLUMN "legal_hold"`);
    await q.query(`ALTER TABLE "reports" DROP COLUMN "shredding_started_at"`);
    await q.query(`DROP INDEX "public"."IDX_5869905049747b5b785d2fa4a2"`);
    await q.query(`DROP TABLE "report_legal_hold_events"`);
  }
}
