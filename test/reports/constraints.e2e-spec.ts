import type { DataSource } from 'typeorm';
import { loadLocalEnv } from '../support/db-urls.js';
import { withRole } from '../support/db-roles.js';
import { TEST_ACCESS_KEY_HASH, testProtocol } from '../support/factories.js';
import { migrationDataSource } from '../support/migrations.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';

/**
 * Migration ReportsIntake (T003, research R8, D67, D68): o banco recusa protocolo fora do formato Crockford e qualquer
 * `access_key_hash` que não seja argon2id (proteção contra gravar a chave em claro); índice da ordem da caixa.
 */
describe('Migration ReportsIntake (e2e)', () => {
  let db: SuiteDatabase;
  let ds: DataSource;
  let categoryId: string;

  const sql = <T = unknown>(text: string, params: unknown[] = []) =>
    withRole(db, 'superuser', async (c) => (await c.query(text, params)).rows as T[]);
  const pgCode = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 'ok';
    } catch (error) {
      return (error as { code?: string }).code ?? 'sem código';
    }
  };
  const insert = (protocol: string, hash: string) =>
    pgCode(
      sql(
        `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id) VALUES ($1, $2, 'EMPLOYEE', $3)`,
        [protocol, hash, categoryId],
      ),
    );
  const reportChecks = () =>
    sql<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'reports'::regclass AND contype = 'c' ORDER BY conname`,
    );
  const dueIndex = async () =>
    (
      await sql<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'reports' AND indexdef LIKE '%(due_at, id)%'`,
      )
    ).length;

  beforeAll(async () => {
    loadLocalEnv();
    applyTestEnv();
    db = await createSuiteDatabase();
    ds = await migrationDataSource(db);
    [{ id: categoryId }] = await sql<{ id: string }>(`SELECT id::text AS id FROM categories LIMIT 1`);
  }, 120_000);

  afterAll(async () => {
    await ds?.destroy();
    await db.drop();
  });

  it('protocolo fora do formato DV-XXXXX-XXXXX (Crockford) é violação de CHECK', async () => {
    for (const protocol of ['dv-7k2qm-9xr4t', 'DV-7K2QI-9XR4T', 'DV-7K2QL-9XR4T', 'DV-7K2QO-9XR4T', 'DV-7K2QU-9XR4T']) {
      expect(await insert(protocol, TEST_ACCESS_KEY_HASH), protocol).toBe('23514');
    }
    for (const protocol of ['DV7K2QM9XR4T', 'DV-7K2QM9XR4T', 'DV-7K2QM-9XR4', 'XQZ', 'DV-7K2QM-9XR4TT']) {
      expect(await insert(protocol, TEST_ACCESS_KEY_HASH), protocol).not.toBe('ok');
    }
    expect(await insert(testProtocol(), TEST_ACCESS_KEY_HASH)).toBe('ok');
  });

  it('access_key_hash que não seja argon2id é violação de CHECK (nunca a chave em claro)', async () => {
    for (const hash of ['K7Q2-M9XR-4TPA-W3ZN-8HJC-5VDE-2FGB', '$test$sem-acesso', '$scrypt$ln=14$abc', 'x', '']) {
      expect(await insert(testProtocol(), hash), hash).toBe('23514');
    }
    expect(await insert(testProtocol(), TEST_ACCESS_KEY_HASH)).toBe('ok');
  });

  it('índice (due_at, id) para a ordem padrão da caixa', async () => {
    expect(await dueIndex()).toBe(1);
  });

  it('down(): remove os CHECKs e o índice; up() reaplica', async () => {
    const before = await reportChecks();
    // Desfaz esta migration e as posteriores (como as outras suítes de migration).
    const [{ count }] = (await ds.query(
      `SELECT count(*)::int AS count FROM typeorm_migrations WHERE "timestamp" >= 1796200000000`,
    )) as Array<{ count: number }>;
    for (let i = 0; i < count; i++) await ds.undoLastMigration({ transaction: 'each' });
    // As migrations posteriores também são desfeitas e removem os CHECKs delas: confere só os desta.
    const names = (await reportChecks()).map((c) => c.conname);
    expect(names).not.toContain('CHK_reports_protocol_format');
    expect(names).not.toContain('CHK_reports_access_key_hash_argon2id');
    expect(await dueIndex()).toBe(0);
    expect(await insert('DV-QUALQUER', 'x')).toBe('ok');
    await sql(`DELETE FROM reports WHERE protocol = 'DV-QUALQUER'`);
    await ds.runMigrations({ transaction: 'each' });
    expect(await reportChecks()).toEqual(before);
    expect(await dueIndex()).toBe(1);
  });
});
