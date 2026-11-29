import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Denúncia expurgada não tem relato nem chave de dados (feature 016, D118, decisão do usuário no analyze): a garantia do
 * crypto-shredding fica também no banco, além do `RetentionPurgeService`. Os testes simulam o expurgo pela fábrica
 * `markShredded`, coerente com este CHECK.
 */
export class RetentionShreddedCheck1796700000001 implements MigrationInterface {
  name = 'RetentionShreddedCheck1796700000001';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "reports" ADD CONSTRAINT "CHK_reports_shredded_no_content" CHECK ("shredded_at" IS NULL OR ("content_enc" IS NULL AND "wrapped_dek" IS NULL))`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "reports" DROP CONSTRAINT "CHK_reports_shredded_no_content"`);
  }
}
