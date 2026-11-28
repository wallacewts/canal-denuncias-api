import type { DataSource } from 'typeorm';
import { loadLocalEnv } from '../support/db-urls.js';
import { withRole } from '../support/db-roles.js';
import { TEST_ACCESS_KEY_HASH, testProtocol } from '../support/factories.js';
import { migrationDataSource } from '../support/migrations.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';

const MIGRATION_TS = 1796300000000;
const CHECKS = ['CHK_reports_concluded_has_outcome', 'CHK_reports_reply_due_at_awaiting'];

/**
 * Migration ReporterTracking (feature 010, T003, research R5, D78): prazo de resposta do denunciante gravado só em
 * `AWAITING_REPORTER` (equivalência no banco) e desfecho obrigatório em `CONCLUDED`.
 */
describe('Migration ReporterTracking (e2e)', () => {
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
  const insert = (status: string, replyDueAt: string | null, outcome: string | null = null) =>
    pgCode(
      sql(
        // Encerradas com `closed_at` e `retention_until` (CHECKs da feature 011, D83).
        `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, status, reply_due_at, outcome,
                              closed_at, retention_until)
         VALUES ($1, $2, 'EMPLOYEE', $3, $4::report_status, $5, $6::report_outcome,
                 CASE WHEN $4 IN ('CONCLUDED', 'INVALID', 'ARCHIVED') THEN now() END,
                 CASE WHEN $4 IN ('CONCLUDED', 'INVALID', 'ARCHIVED') THEN now() + interval '365 days' END)`,
        [testProtocol(), TEST_ACCESS_KEY_HASH, categoryId, status, replyDueAt, outcome],
      ),
    );
  const checkNames = async () =>
    (
      await sql<{ conname: string }>(
        `SELECT conname FROM pg_constraint WHERE conrelid = 'reports'::regclass AND contype = 'c' ORDER BY conname`,
      )
    ).map((r) => r.conname);
  const hasColumn = async () =>
    (
      await sql(
        `SELECT 1 FROM information_schema.columns WHERE table_name = 'reports' AND column_name = 'reply_due_at'`,
      )
    ).length === 1;
  const undoThrough = async (timestamp: number) => {
    const [{ count }] = (await ds.query(
      `SELECT count(*)::int AS count FROM typeorm_migrations WHERE "timestamp" >= $1`,
      [timestamp],
    )) as Array<{ count: number }>;
    for (let i = 0; i < count; i++) await ds.undoLastMigration({ transaction: 'each' });
  };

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

  it('AWAITING_REPORTER exige reply_due_at; qualquer outro status o recusa', async () => {
    expect(await insert('AWAITING_REPORTER', null)).toBe('23514');
    expect(await insert('AWAITING_REPORTER', '2026-12-05T12:00:00Z')).toBe('ok');
    for (const status of ['RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION', 'INVALID']) {
      expect(await insert(status, '2026-12-05T12:00:00Z'), status).toBe('23514');
      expect(await insert(status, null), status).toBe('ok');
    }
    expect(await insert('CONCLUDED', '2026-12-05T12:00:00Z', 'SUBSTANTIATED')).toBe('23514');
  });

  it('CONCLUDED exige desfecho; ARCHIVED pode não ter (arquivada a partir de INVALID)', async () => {
    expect(await insert('CONCLUDED', null)).toBe('23514');
    expect(await insert('CONCLUDED', null, 'UNSUBSTANTIATED')).toBe('ok');
    expect(await insert('ARCHIVED', null)).toBe('ok');
    expect(await insert('ARCHIVED', null, 'SUBSTANTIATED')).toBe('ok');
  });

  it('down() remove a coluna e os CHECKs; up() preenche o prazo de quem já aguarda e reaplica', async () => {
    expect(await checkNames()).toEqual(expect.arrayContaining(CHECKS));
    await undoThrough(MIGRATION_TS);
    expect(await hasColumn()).toBe(false);
    expect(await checkNames()).not.toEqual(expect.arrayContaining([CHECKS[0]]));
    expect(await checkNames()).not.toEqual(expect.arrayContaining([CHECKS[1]]));

    // Denúncia que já aguardava o denunciante antes da migration: o prazo vem do histórico + parâmetro vigente.
    const [{ id }] = await sql<{ id: string }>(
      `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, status, received_at)
       VALUES ($1, $2, 'EMPLOYEE', $3, 'AWAITING_REPORTER', '2026-11-01T12:00:00Z') RETURNING id::text AS id`,
      [testProtocol(), TEST_ACCESS_KEY_HASH, categoryId],
    );
    await sql(
      `INSERT INTO report_status_history (report_id, from_status, to_status, actor_type, created_at)
       VALUES ($1, 'UNDER_INVESTIGATION', 'AWAITING_REPORTER', 'SYSTEM', '2026-11-10T12:00:00Z')`,
      [id],
    );
    const [{ days }] = await sql<{ days: number }>(
      `SELECT (value #>> '{}')::int AS days FROM settings WHERE key = 'reporter.replyDeadlineDays'`,
    );

    await ds.runMigrations({ transaction: 'each' });
    expect(await hasColumn()).toBe(true);
    expect(await checkNames()).toEqual(expect.arrayContaining(CHECKS));
    const [{ due }] = await sql<{ due: Date }>(`SELECT reply_due_at AS due FROM reports WHERE id = $1`, [id]);
    expect(due.toISOString()).toBe(new Date(Date.parse('2026-11-10T12:00:00Z') + days * 86_400_000).toISOString());
  });
});
