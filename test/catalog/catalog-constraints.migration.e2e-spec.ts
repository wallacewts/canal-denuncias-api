import type { DataSource } from 'typeorm';
import { loadLocalEnv } from '../support/db-urls.js';
import { withRole } from '../support/db-roles.js';
import { migrationDataSource } from '../support/migrations.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';

/**
 * Migration CatalogConstraints (T002, research R6, D65): código de categoria no formato e imutável, ordem não
 * negativa, parâmetro sempre número e retenção entre 30 e 3650 dias também no banco; `down()` desfaz.
 */
describe('Migration CatalogConstraints (e2e)', () => {
  let db: SuiteDatabase;
  let ds: DataSource;

  const sql = <T = unknown>(text: string, params: unknown[] = []) =>
    withRole(db, 'superuser', async (c) => (await c.query(text, params)).rows as T[]);
  const constraints = () =>
    sql<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conrelid IN ('categories'::regclass, 'settings'::regclass) AND contype = 'c'
        ORDER BY conname`,
    );
  /** Erro do Postgres por código (23514 = violação de CHECK). */
  const pgCode = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 'ok';
    } catch (error) {
      return (error as { code?: string }).code ?? 'sem código';
    }
  };

  beforeAll(async () => {
    loadLocalEnv();
    applyTestEnv();
    db = await createSuiteDatabase();
    ds = await migrationDataSource(db);
  }, 120_000);

  afterAll(async () => {
    await ds?.destroy();
    await db.drop();
  });

  it('os dados da SeedCatalog continuam válidos', async () => {
    const [{ count: categories }] = await sql<{ count: number }>(`SELECT count(*)::int AS count FROM categories`);
    const [{ count: settings }] = await sql<{ count: number }>(`SELECT count(*)::int AS count FROM settings`);
    expect(categories).toBe(3);
    // 7 da SeedCatalog + `attachments.reporterMaxFiles` da AttachmentsIntake (feature 013).
    expect(settings).toBe(8);
  });

  it('categoria: código fora do formato e ordem negativa são violação de CHECK', async () => {
    for (const code of ['minusculas', 'COM ESPACO', 'X', '1ABC', 'A'.repeat(41), 'XQZ-1']) {
      expect(await pgCode(sql(`INSERT INTO categories (code, name) VALUES ($1, 'T')`, [code])), code).not.toBe('ok');
    }
    expect(await pgCode(sql(`INSERT INTO categories (code, name) VALUES ('TESTE_OK', 'T')`))).toBe('ok');
    expect(await pgCode(sql(`INSERT INTO categories (code, name, sort_order) VALUES ('NEG', 'T', -1)`))).toBe('23514');
  });

  it('categoria: o código não muda nem por SQL direto; os outros campos mudam', async () => {
    expect(await pgCode(sql(`UPDATE categories SET code = 'OUTRO' WHERE code = 'DATA_LEAK'`))).not.toBe('ok');
    expect(await pgCode(sql(`UPDATE categories SET name = 'Novo', sort_order = 9 WHERE code = 'DATA_LEAK'`))).toBe(
      'ok',
    );
    expect(await pgCode(sql(`UPDATE categories SET code = code WHERE code = 'DATA_LEAK'`))).toBe('ok');
  });

  it('parâmetro: só número; retenção entre 30 e 3650 (texto em retenção é CHECK, não erro de conversão)', async () => {
    const set = (key: string, value: string) =>
      pgCode(sql(`UPDATE settings SET value = $2::jsonb WHERE key = $1`, [key, value]));
    expect(await set('sla.triageHours', '"XQZ"')).toBe('23514');
    expect(await set('retention.invalidDays', '"XQZ"')).toBe('23514');
    expect(await set('retention.invalidDays', '"90"')).toBe('23514');
    expect(await set('retention.invalidDays', '29')).toBe('23514');
    expect(await set('retention.unsubstantiatedDays', '3651')).toBe('23514');
    expect(await set('retention.substantiatedDays', '30')).toBe('ok');
    expect(await set('retention.substantiatedDays', '3650')).toBe('ok');
    expect(await set('sla.triageHours', '5000')).toBe('ok'); // o limite de SLA fica na aplicação
    expect(await set('sla.triageHours', '72')).toBe('ok');
  });

  it('down(): remove as restrições e o gatilho; up() reaplica', async () => {
    const before = await constraints();
    // Desfaz esta migration e as posteriores (como as outras suítes de migration).
    const [{ count }] = (await ds.query(
      `SELECT count(*)::int AS count FROM typeorm_migrations WHERE "timestamp" >= 1796100000000`,
    )) as Array<{ count: number }>;
    for (let i = 0; i < count; i++) await ds.undoLastMigration({ transaction: 'each' });
    expect((await constraints()).length).toBeLessThan(before.length);
    expect(await pgCode(sql(`UPDATE categories SET code = 'TROCADO' WHERE code = 'TESTE_OK'`))).toBe('ok');
    await sql(`UPDATE categories SET code = 'TESTE_OK' WHERE code = 'TROCADO'`);
    await ds.runMigrations({ transaction: 'each' });
    expect(await constraints()).toEqual(before);
  });
});
