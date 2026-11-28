import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Catálogo (feature 008, research R6, D65): o banco também guarda as regras críticas das categorias e dos parâmetros.
 * - Código da categoria no formato e imutável (gatilho), ordem não negativa.
 * - Parâmetro sempre número; prazos de retenção entre 30 e 3650 dias. O CASE só converte o valor depois de confirmar
 *   que é número: texto numa chave de retenção é violação de CHECK, nunca erro de conversão.
 * Os dados da `SeedCatalog` já cumprem tudo; nenhuma linha muda.
 */
export class CatalogConstraints1796100000000 implements MigrationInterface {
  name = 'CatalogConstraints1796100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "categories" ADD CONSTRAINT "CHK_categories_code_format" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,39}$')`,
    );
    await q.query(`ALTER TABLE "categories" ADD CONSTRAINT "CHK_categories_sort_order" CHECK ("sort_order" >= 0)`);
    await q.query(`
      CREATE FUNCTION categories_code_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.code IS DISTINCT FROM OLD.code THEN
          RAISE EXCEPTION 'o código da categoria é imutável' USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN NEW;
      END
      $$`);
    await q.query(
      `CREATE TRIGGER "categories_code_immutable" BEFORE UPDATE OF "code" ON "categories"
       FOR EACH ROW EXECUTE FUNCTION categories_code_immutable()`,
    );
    await q.query(
      `ALTER TABLE "settings" ADD CONSTRAINT "CHK_settings_value_number" CHECK (jsonb_typeof("value") = 'number')`,
    );
    await q.query(
      `ALTER TABLE "settings" ADD CONSTRAINT "CHK_settings_retention_range" CHECK ("key" NOT LIKE 'retention.%' OR CASE WHEN jsonb_typeof("value") = 'number' THEN ("value")::numeric BETWEEN 30 AND 3650 ELSE false END)`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "settings" DROP CONSTRAINT "CHK_settings_retention_range"`);
    await q.query(`ALTER TABLE "settings" DROP CONSTRAINT "CHK_settings_value_number"`);
    await q.query(`DROP TRIGGER "categories_code_immutable" ON "categories"`);
    await q.query(`DROP FUNCTION categories_code_immutable()`);
    await q.query(`ALTER TABLE "categories" DROP CONSTRAINT "CHK_categories_sort_order"`);
    await q.query(`ALTER TABLE "categories" DROP CONSTRAINT "CHK_categories_code_format"`);
  }
}
