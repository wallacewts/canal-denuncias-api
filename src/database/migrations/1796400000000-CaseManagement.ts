import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gestão do caso (feature 011, research R9, D83 a D85):
 * - `report_assignments`: autor do encerramento (`released_by_id`) e uma atribuição aberta por denúncia.
 * - `report_access_blocks`: id próprio (o motivo é cifrado com AAD pelo id do bloqueio), encerramento lógico
 *   (`released_at`, `released_by_id`) e um bloqueio ativo por pessoa e denúncia.
 * - `reports`: `closed_at` só e sempre em encerrada, `retention_until` em toda encerrada, `due_at` só nos status com
 *   prazo correndo.
 *
 * Preenchimento defensivo antes dos CHECKs (nenhuma rota gravava esses campos antes desta feature): encerrada sem
 * `closed_at` recebe o instante da última entrada em `CONCLUDED`/`INVALID` (ou `updated_at`); sem `retention_until`,
 * o prazo do desfecho (ou da invalidação) lido de `settings` só nesta migration; `due_at` fora dos status com prazo
 * vira nulo; atribuição encerrada sem autor recebe quem atribuiu.
 */
export class CaseManagement1796400000000 implements MigrationInterface {
  name = 'CaseManagement1796400000000';

  public async up(q: QueryRunner): Promise<void> {
    // Atribuições
    await q.query(`ALTER TABLE "report_assignments" ADD "released_by_id" uuid`);
    await q.query(
      `UPDATE "report_assignments" SET "released_by_id" = "assigned_by_id"
        WHERE "released_at" IS NOT NULL AND "released_by_id" IS NULL`,
    );
    await q.query(
      `ALTER TABLE "report_assignments" ADD CONSTRAINT "CHK_report_assignments_release" CHECK (("released_at" IS NULL) = ("released_by_id" IS NULL))`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "UQ_report_assignments_open" ON "report_assignments" ("report_id") WHERE "released_at" IS NULL`,
    );
    await q.query(
      `ALTER TABLE "report_assignments" ADD CONSTRAINT "FK_c65843b150642bb9efbfd190164" FOREIGN KEY ("released_by_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );

    // Bloqueios por conflito
    await q.query(`ALTER TABLE "report_access_blocks" ADD "id" uuid NOT NULL DEFAULT uuidv7()`);
    await q.query(`ALTER TABLE "report_access_blocks" DROP CONSTRAINT "PK_35d0ae145bf4cf3eec17593d8a3"`);
    await q.query(
      `ALTER TABLE "report_access_blocks" ADD CONSTRAINT "PK_4a33dc0489aaf3d841fd915b87d" PRIMARY KEY ("id")`,
    );
    await q.query(`ALTER TABLE "report_access_blocks" ADD "released_at" TIMESTAMP WITH TIME ZONE`);
    await q.query(`ALTER TABLE "report_access_blocks" ADD "released_by_id" uuid`);
    await q.query(
      `ALTER TABLE "report_access_blocks" ADD CONSTRAINT "CHK_report_access_blocks_release" CHECK (("released_at" IS NULL) = ("released_by_id" IS NULL))`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "UQ_report_access_blocks_active" ON "report_access_blocks" ("report_id", "user_id") WHERE "released_at" IS NULL`,
    );
    await q.query(
      `ALTER TABLE "report_access_blocks" ADD CONSTRAINT "FK_3670f4a4b2596ff986e577911b8" FOREIGN KEY ("released_by_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );

    // Denúncias: preenchimento defensivo e CHECKs
    await q.query(`UPDATE "reports" SET "closed_at" = NULL WHERE "status" NOT IN ('CONCLUDED', 'INVALID', 'ARCHIVED')`);
    await q.query(`
      UPDATE "reports" r
         SET "closed_at" = COALESCE(
               (SELECT max(h."created_at") FROM "report_status_history" h
                 WHERE h."report_id" = r."id" AND h."to_status" IN ('CONCLUDED', 'INVALID')),
               r."updated_at")
       WHERE r."status" IN ('CONCLUDED', 'INVALID', 'ARCHIVED') AND r."closed_at" IS NULL`);
    await q.query(`
      UPDATE "reports" r
         SET "retention_until" = r."closed_at" + make_interval(days => (
               SELECT (s."value" #>> '{}')::int FROM "settings" s
                WHERE s."key" = CASE
                  WHEN r."outcome" IS NULL THEN 'retention.invalidDays'
                  WHEN r."outcome" = 'UNSUBSTANTIATED' THEN 'retention.unsubstantiatedDays'
                  ELSE 'retention.substantiatedDays' END))
       WHERE r."closed_at" IS NOT NULL AND r."retention_until" IS NULL`);
    await q.query(
      `UPDATE "reports" SET "due_at" = NULL WHERE "status" NOT IN ('RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION')`,
    );
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_closed_at_when_closed" CHECK (("status" IN ('CONCLUDED', 'INVALID', 'ARCHIVED')) = ("closed_at" IS NOT NULL))`,
    );
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_retention_when_closed" CHECK ("closed_at" IS NULL OR "retention_until" IS NOT NULL)`,
    );
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_due_at_open" CHECK ("due_at" IS NULL OR "status" IN ('RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION'))`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_due_at_open"`);
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_retention_when_closed"`);
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_closed_at_when_closed"`);

    // Volta à PK composta: fica uma linha por (denúncia, pessoa) — o bloqueio ativo, ou o mais recente.
    await q.query(`
      DELETE FROM "report_access_blocks" b
       WHERE EXISTS (
         SELECT 1 FROM "report_access_blocks" o
          WHERE o."report_id" = b."report_id" AND o."user_id" = b."user_id" AND o."id" <> b."id"
            AND ((o."released_at" IS NULL AND b."released_at" IS NOT NULL)
              OR ((o."released_at" IS NULL) = (b."released_at" IS NULL) AND (o."created_at", o."id") > (b."created_at", b."id"))))`);
    await q.query(`ALTER TABLE "report_access_blocks" DROP CONSTRAINT "FK_3670f4a4b2596ff986e577911b8"`);
    await q.query(`DROP INDEX "public"."UQ_report_access_blocks_active"`);
    await q.query(`ALTER TABLE "report_access_blocks" DROP CONSTRAINT "CHK_report_access_blocks_release"`);
    await q.query(`ALTER TABLE "report_access_blocks" DROP COLUMN "released_by_id"`);
    await q.query(`ALTER TABLE "report_access_blocks" DROP COLUMN "released_at"`);
    await q.query(`ALTER TABLE "report_access_blocks" DROP CONSTRAINT "PK_4a33dc0489aaf3d841fd915b87d"`);
    await q.query(
      `ALTER TABLE "report_access_blocks" ADD CONSTRAINT "PK_35d0ae145bf4cf3eec17593d8a3" PRIMARY KEY ("report_id", "user_id")`,
    );
    await q.query(`ALTER TABLE "report_access_blocks" DROP COLUMN "id"`);

    await q.query(`ALTER TABLE "report_assignments" DROP CONSTRAINT "FK_c65843b150642bb9efbfd190164"`);
    await q.query(`DROP INDEX "public"."UQ_report_assignments_open"`);
    await q.query(`ALTER TABLE "report_assignments" DROP CONSTRAINT "CHK_report_assignments_release"`);
    await q.query(`ALTER TABLE "report_assignments" DROP COLUMN "released_by_id"`);
  }
}
