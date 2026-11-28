import type { DataSource } from 'typeorm';
import { loadLocalEnv } from '../support/db-urls.js';
import { withRole } from '../support/db-roles.js';
import { TEST_ACCESS_KEY_HASH, testProtocol } from '../support/factories.js';
import { migrationDataSource } from '../support/migrations.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';

const MIGRATION_TS = 1796400000000;
const REPORT_CHECKS = [
  'CHK_reports_closed_at_when_closed',
  'CHK_reports_due_at_open',
  'CHK_reports_retention_when_closed',
];

/**
 * Migration CaseManagement (feature 011, T003, research R9, D83 a D85): uma atribuição aberta por denúncia, um
 * bloqueio ativo por pessoa e denúncia (com encerramento lógico), coerência de encerramento, expurgo e prazo.
 */
describe('Migration CaseManagement (e2e)', () => {
  let db: SuiteDatabase;
  let ds: DataSource;
  let categoryId: string;
  let userA: string;
  let userB: string;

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
  const report = async (
    status = 'RECEIVED',
    extra: { closedAt?: string | null; retentionUntil?: string | null; dueAt?: string | null; outcome?: string } = {},
  ) =>
    pgCode(
      sql(
        `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, status, outcome, closed_at,
                              retention_until, due_at, reply_due_at)
         VALUES ($1, $2, 'EMPLOYEE', $3, $4::report_status, $5::report_outcome, $6, $7, $8,
                 CASE WHEN $4 = 'AWAITING_REPORTER' THEN now() + interval '10 days' END)`,
        [
          testProtocol(),
          TEST_ACCESS_KEY_HASH,
          categoryId,
          status,
          extra.outcome ?? (status === 'CONCLUDED' ? 'SUBSTANTIATED' : null),
          extra.closedAt ?? null,
          extra.retentionUntil ?? null,
          extra.dueAt ?? null,
        ],
      ),
    );
  const newReport = async () =>
    (
      await sql<{ id: string }>(
        `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id)
         VALUES ($1, $2, 'EMPLOYEE', $3) RETURNING id::text AS id`,
        [testProtocol(), TEST_ACCESS_KEY_HASH, categoryId],
      )
    )[0].id;
  const newUser = async (name: string) =>
    (
      await sql<{ id: string }>(
        `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, '$test$') RETURNING id::text AS id`,
        [name, `${name}.${Math.random().toString(36).slice(2)}@teste.local`],
      )
    )[0].id;
  const checkNames = async (table: string) =>
    (
      await sql<{ conname: string }>(
        `SELECT conname FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'c' ORDER BY conname`,
        [table],
      )
    ).map((r) => r.conname);
  const pkColumns = async (table: string) =>
    (
      await sql<{ attname: string }>(
        `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
          WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY a.attname`,
        [table],
      )
    ).map((r) => r.attname);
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
    userA = await newUser('Ana');
    userB = await newUser('Bia');
  }, 120_000);

  afterAll(async () => {
    await ds?.destroy();
    await db.drop();
  });

  it('closed_at só e sempre em denúncia encerrada; retention_until em toda encerrada', async () => {
    const closed = { closedAt: '2026-11-20T10:00:00Z', retentionUntil: '2031-11-20T10:00:00Z' };
    for (const status of ['RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION', 'AWAITING_REPORTER']) {
      expect(await report(status), status).toBe('ok');
      expect(await report(status, { closedAt: closed.closedAt }), status).toBe('23514');
    }
    for (const status of ['CONCLUDED', 'INVALID', 'ARCHIVED']) {
      expect(await report(status), status).toBe('23514');
      expect(await report(status, { closedAt: closed.closedAt }), status).toBe('23514');
      expect(await report(status, closed), status).toBe('ok');
    }
  });

  it('due_at só em status com prazo correndo', async () => {
    const due = '2026-12-01T10:00:00Z';
    for (const status of ['RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION']) {
      expect(await report(status, { dueAt: due }), status).toBe('ok');
    }
    expect(await report('AWAITING_REPORTER', { dueAt: due })).toBe('23514');
    const closed = { closedAt: '2026-11-20T10:00:00Z', retentionUntil: '2031-11-20T10:00:00Z', dueAt: due };
    for (const status of ['CONCLUDED', 'INVALID', 'ARCHIVED']) {
      expect(await report(status, closed), status).toBe('23514');
    }
  });

  it('uma atribuição aberta por denúncia; encerramento com data e autor juntos', async () => {
    const id = await newReport();
    const assign = (user: string, releasedAt: string | null = null, releasedBy: string | null = null) =>
      pgCode(
        sql(
          `INSERT INTO report_assignments (report_id, user_id, assigned_by_id, released_at, released_by_id)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, user, userB, releasedAt, releasedBy],
        ),
      );
    expect(await assign(userA)).toBe('ok');
    expect(await assign(userB)).toBe('23505');
    expect(await assign(userB, '2026-11-20T10:00:00Z', userB)).toBe('ok');
    expect(await assign(userB, '2026-11-20T10:00:00Z', null)).toBe('23514');
    expect(await assign(userB, null, userB)).toBe('23514');
  });

  it('um bloqueio ativo por pessoa e denúncia; rebloqueio depois de encerrar cria outro período', async () => {
    const id = await newReport();
    const block = (releasedAt: string | null = null, releasedBy: string | null = null) =>
      pgCode(
        sql(
          `INSERT INTO report_access_blocks (report_id, user_id, created_by_id, released_at, released_by_id)
           VALUES ($1, $2, $3, $4, $5)`,
          [id, userA, userB, releasedAt, releasedBy],
        ),
      );
    expect(await block()).toBe('ok');
    expect(await block()).toBe('23505');
    await sql(
      `UPDATE report_access_blocks SET released_at = now(), released_by_id = $3
        WHERE report_id = $1 AND user_id = $2 AND released_at IS NULL`,
      [id, userA, userB],
    );
    expect(await block()).toBe('ok');
    expect(await block('2026-11-20T10:00:00Z', null)).toBe('23514');
    const [{ count }] = await sql<{ count: number }>(
      `SELECT count(*)::int AS count FROM report_access_blocks WHERE report_id = $1`,
      [id],
    );
    expect(count).toBe(2);
    expect(await pkColumns('report_access_blocks')).toEqual(['id']);
  });

  it('down() desfaz tudo; up() preenche encerradas, prazos e atribuições antigas e reaplica', async () => {
    expect(await checkNames('reports')).toEqual(expect.arrayContaining(REPORT_CHECKS));
    await undoThrough(MIGRATION_TS);
    expect(await checkNames('reports')).not.toEqual(expect.arrayContaining([REPORT_CHECKS[0]]));
    expect(await pkColumns('report_access_blocks')).toEqual(['report_id', 'user_id']);

    // Dados de antes da migration: encerrada sem closed_at nem retention_until, aguardando com due_at e atribuição
    // encerrada sem autor.
    const [{ id: invalid }] = await sql<{ id: string }>(
      `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, status, updated_at, due_at)
       VALUES ($1, $2, 'EMPLOYEE', $3, 'INVALID', '2026-11-10T12:00:00Z', '2026-11-11T12:00:00Z')
       RETURNING id::text AS id`,
      [testProtocol(), TEST_ACCESS_KEY_HASH, categoryId],
    );
    await sql(
      `INSERT INTO report_status_history (report_id, from_status, to_status, actor_type, created_at)
       VALUES ($1, 'IN_TRIAGE', 'INVALID', 'SYSTEM', '2026-11-09T12:00:00Z')`,
      [invalid],
    );
    await sql(
      `INSERT INTO report_assignments (report_id, user_id, assigned_by_id, released_at)
       VALUES ($1, $2, $3, '2026-11-09T12:00:00Z')`,
      [invalid, userA, userB],
    );
    const [{ days }] = await sql<{ days: number }>(
      `SELECT (value #>> '{}')::int AS days FROM settings WHERE key = 'retention.invalidDays'`,
    );

    await ds.runMigrations({ transaction: 'each' });
    expect(await checkNames('reports')).toEqual(expect.arrayContaining(REPORT_CHECKS));
    expect(await pkColumns('report_access_blocks')).toEqual(['id']);
    const [row] = await sql<{ closed: Date; retention: Date; due: Date | null }>(
      `SELECT closed_at AS closed, retention_until AS retention, due_at AS due FROM reports WHERE id = $1`,
      [invalid],
    );
    expect(row.closed.toISOString()).toBe('2026-11-09T12:00:00.000Z');
    expect(row.retention.toISOString()).toBe(
      new Date(Date.parse('2026-11-09T12:00:00Z') + days * 86_400_000).toISOString(),
    );
    expect(row.due).toBeNull();
    const [assignment] = await sql<{ by: string }>(
      `SELECT released_by_id::text AS by FROM report_assignments WHERE report_id = $1`,
      [invalid],
    );
    expect(assignment.by).toBe(userB);
  });
});
