import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Anexos (feature 013, research R11, D94 a D100):
 * - `attachments`: pessoa da equipe (`uploaded_by_id`), número do anexo do denunciante (`reporter_seq`, nome mostrado
 *   `anexo-N.ext`) e `original_name_enc` só da equipe (o nome enviado pelo denunciante nunca é guardado), com CHECK de
 *   coerência; tipo pela lista fechada, tamanho até 25 MiB, hash e chave do storage no formato; só arquivo limpo
 *   (`scan_status = 'CLEAN'`, padrão `CLEAN`); índice `(report_id, created_at)`; mensagem ligada sempre da mesma
 *   denúncia (FK composta para `messages (id, report_id)`).
 * - `settings`: `attachments.reporterMaxFiles = 5` (D97), com CHECK de 1 a 20.
 *
 * A tabela não tinha linhas (nenhuma rota gravava anexos antes desta feature), então os CHECKs entram sem preenchimento.
 */
export class AttachmentsIntake1796500000000 implements MigrationInterface {
  name = 'AttachmentsIntake1796500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "FK_623e10eec51ada466c5038979e3"`);
    await q.query(`DROP INDEX "public"."IDX_00829c7ec94859cc964d6fff39"`);
    await q.query(`ALTER TABLE "attachments" ADD "uploaded_by_id" uuid`);
    await q.query(`ALTER TABLE "attachments" ADD "reporter_seq" smallint`);
    await q.query(`ALTER TABLE "attachments" ALTER COLUMN "original_name_enc" DROP NOT NULL`);
    await q.query(`ALTER TABLE "attachments" ALTER COLUMN "scan_status" SET DEFAULT 'CLEAN'`);
    await q.query(`CREATE INDEX "IDX_6f0ef39066727daf8c1bda8b26" ON "attachments"  ("report_id", "created_at") `);
    await q.query(`ALTER TABLE "attachments" ADD CONSTRAINT "attachment_scan_clean" CHECK ("scan_status" = 'CLEAN')`);
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "attachment_storage_key_format" CHECK ("storage_key" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`,
    );
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "attachment_hash_format" CHECK ("ciphertext_hash" ~ '^[0-9a-f]{64}$')`,
    );
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "attachment_mime_allowed" CHECK ("mime_type" IN ('application/pdf', 'image/png', 'image/jpeg', 'text/plain'))`,
    );
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "attachment_reporter_seq_positive" CHECK ("reporter_seq" > 0)`,
    );
    await q.query(`ALTER TABLE "attachments" ADD CONSTRAINT "attachment_size_max" CHECK ("size_bytes" <= 26214400)`);
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "attachment_uploader_consistency" CHECK (("uploaded_by_type" = 'REPORTER' AND "uploaded_by_id" IS NULL AND "reporter_seq" IS NOT NULL AND "original_name_enc" IS NULL) OR ("uploaded_by_type" = 'STAFF' AND "uploaded_by_id" IS NOT NULL AND "reporter_seq" IS NULL AND "original_name_enc" IS NOT NULL))`,
    );
    await q.query(`ALTER TABLE "messages" ADD CONSTRAINT "UQ_messages_id_report" UNIQUE ("id", "report_id")`);
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "UQ_attachments_reporter_seq" UNIQUE ("report_id", "reporter_seq")`,
    );
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "FK_530b4bd8a7d27d399d6cf71540e" FOREIGN KEY ("message_id", "report_id") REFERENCES "messages"("id","report_id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "FK_70a38fc450d3b433c86b67e69d6" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await q.query(`INSERT INTO "settings" ("key", "value") VALUES ('attachments.reporterMaxFiles', '5'::jsonb)`);
    await q.query(
      `ALTER TABLE "settings" ADD CONSTRAINT "CHK_settings_attachments_range" CHECK ("key" NOT LIKE 'attachments.%' OR CASE WHEN jsonb_typeof("value") = 'number' THEN ("value")::numeric BETWEEN 1 AND 20 ELSE false END)`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "settings" DROP CONSTRAINT "CHK_settings_attachments_range"`);
    await q.query(`DELETE FROM "settings" WHERE "key" = 'attachments.reporterMaxFiles'`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "FK_70a38fc450d3b433c86b67e69d6"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "FK_530b4bd8a7d27d399d6cf71540e"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "UQ_attachments_reporter_seq"`);
    await q.query(`ALTER TABLE "messages" DROP CONSTRAINT "UQ_messages_id_report"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "attachment_uploader_consistency"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "attachment_size_max"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "attachment_reporter_seq_positive"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "attachment_mime_allowed"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "attachment_hash_format"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "attachment_storage_key_format"`);
    await q.query(`ALTER TABLE "attachments" DROP CONSTRAINT "attachment_scan_clean"`);
    await q.query(`DROP INDEX "public"."IDX_6f0ef39066727daf8c1bda8b26"`);
    await q.query(`ALTER TABLE "attachments" ALTER COLUMN "scan_status" SET DEFAULT 'PENDING'`);
    await q.query(`ALTER TABLE "attachments" ALTER COLUMN "original_name_enc" SET NOT NULL`);
    await q.query(`ALTER TABLE "attachments" DROP COLUMN "reporter_seq"`);
    await q.query(`ALTER TABLE "attachments" DROP COLUMN "uploaded_by_id"`);
    await q.query(`CREATE INDEX "IDX_00829c7ec94859cc964d6fff39" ON "attachments" USING btree ("report_id") `);
    await q.query(
      `ALTER TABLE "attachments" ADD CONSTRAINT "FK_623e10eec51ada466c5038979e3" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }
}
