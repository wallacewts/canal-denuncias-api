import type { DataSource } from 'typeorm';
import { loadLocalEnv } from '../support/db-urls.js';
import { withRole, type DbRole } from '../support/db-roles.js';
import { TEST_ACCESS_KEY_HASH, testProtocol } from '../support/factories.js';
import { migrationDataSource } from '../support/migrations.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';

const MIGRATION_TS = 1796600000000;

/**
 * Migration IdentityVault (feature 014, T004, research R6, D102, D104): um pedido pendente por denúncia, consistência
 * da decisão, quatro olhos, `app_runtime` sem leitura do lacre e o perfil do identity-worker com acesso mínimo.
 */
describe('Migration IdentityVault (e2e)', () => {
  let db: SuiteDatabase;
  let ds: DataSource;
  let categoryId: string;
  let ana: string;
  let bia: string;

  const as = <T = unknown>(role: DbRole, text: string, params: unknown[] = []) =>
    withRole(db, role, async (c) => (await c.query(text, params)).rows as T[]);
  const sql = <T = unknown>(text: string, params: unknown[] = []) => as<T>('superuser', text, params);
  const pgCode = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 'ok';
    } catch (error) {
      return (error as { code?: string }).code ?? 'sem código';
    }
  };
  const newReport = async () =>
    (
      await sql<{ id: string }>(
        `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, has_identity)
         VALUES ($1, $2, 'EMPLOYEE', $3, true) RETURNING id::text AS id`,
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
  const request = (
    reportId: string,
    fields: { status?: string; decidedBy?: string | null; decidedAt?: string | null; expiresAt?: string | null } = {},
    requestedBy = ana,
  ) =>
    pgCode(
      sql(
        `INSERT INTO identity_reveal_requests (report_id, requested_by_id, justification_enc, status, decided_by_id,
                                               decided_at, expires_at)
         VALUES ($1, $2, '\\x00', $3::reveal_status, $4, $5, $6)`,
        [
          reportId,
          requestedBy,
          fields.status ?? 'PENDING',
          fields.decidedBy ?? null,
          fields.decidedAt ?? null,
          fields.expiresAt ?? null,
        ],
      ),
    );

  beforeAll(async () => {
    loadLocalEnv();
    applyTestEnv();
    db = await createSuiteDatabase();
    ds = await migrationDataSource(db);
    [{ id: categoryId }] = await sql<{ id: string }>(`SELECT id::text AS id FROM categories LIMIT 1`);
    ana = await newUser('Ana');
    bia = await newUser('Bia');
  }, 120_000);

  afterAll(async () => {
    await ds?.destroy();
    await db.drop();
  });

  it('no máximo um pedido pendente por denúncia; decididos não contam', async () => {
    const id = await newReport();
    expect(await request(id)).toBe('ok');
    expect(await request(id, {}, bia)).toBe('23505');
    const decided = { decidedBy: bia, decidedAt: '2026-11-28T10:00:00Z' };
    expect(await request(id, { status: 'REJECTED', ...decided })).toBe('ok');
    expect(await request(id, { status: 'APPROVED', ...decided, expiresAt: '2026-11-28T10:30:00Z' })).toBe('ok');
  });

  it('consistência da decisão: pendente sem decisão, rejeitado sem janela, aprovado com janela depois da decisão', async () => {
    const decided = { decidedBy: bia, decidedAt: '2026-11-28T10:00:00Z' };
    const window = { expiresAt: '2026-11-28T10:30:00Z' };
    expect(await request(await newReport(), { decidedBy: bia })).toBe('23514');
    expect(await request(await newReport(), { ...window })).toBe('23514');
    expect(await request(await newReport(), { status: 'REJECTED' })).toBe('23514');
    expect(await request(await newReport(), { status: 'REJECTED', ...decided, ...window })).toBe('23514');
    expect(await request(await newReport(), { status: 'APPROVED', ...decided })).toBe('23514');
    expect(
      await request(await newReport(), { status: 'APPROVED', ...decided, expiresAt: '2026-11-28T09:00:00Z' }),
    ).toBe('23514');
    expect(await request(await newReport(), { status: 'EXPIRED', ...decided, ...window })).toBe('ok');
    expect(await request(await newReport(), { status: 'APPROVED', decidedAt: decided.decidedAt, ...window })).toBe(
      '23514',
    );
  });

  it('quatro olhos no banco: quem pediu não decide, nem por UPDATE direto', async () => {
    const id = await newReport();
    expect(await request(id, { status: 'REJECTED', decidedBy: ana, decidedAt: '2026-11-28T10:00:00Z' })).toBe('23514');
    expect(await request(id)).toBe('ok');
    expect(
      await pgCode(
        as(
          'app_runtime',
          `UPDATE identity_reveal_requests SET status = 'REJECTED', decided_by_id = requested_by_id, decided_at = now()
            WHERE report_id = $1`,
          [id],
        ),
      ),
    ).toBe('23514');
  });

  it('app_runtime grava e apaga a identificação, mas não lê o lacre nem a chave', async () => {
    const id = await newReport();
    expect(
      await pgCode(
        as(
          'app_runtime',
          `INSERT INTO reporter_identities (report_id, wrapped_dek, payload_enc) VALUES ($1, 'a', 'b')`,
          [id],
        ),
      ),
    ).toBe('ok');
    expect(await pgCode(as('app_runtime', `SELECT payload_enc FROM reporter_identities`))).toBe('42501');
    expect(await pgCode(as('app_runtime', `SELECT wrapped_dek FROM reporter_identities`))).toBe('42501');
    expect(await pgCode(as('app_runtime', `SELECT * FROM reporter_identities`))).toBe('42501');
    expect(await pgCode(as('app_runtime', `SELECT report_id, created_at FROM reporter_identities`))).toBe('ok');
    expect(await pgCode(as('app_runtime', `DELETE FROM reporter_identities WHERE report_id = $1`, [id]))).toBe('ok');
  });

  it('app_identity_worker só lê identificações e pedidos e insere na trilha', async () => {
    const id = await newReport();
    await sql(`INSERT INTO reporter_identities (report_id, wrapped_dek, payload_enc) VALUES ($1, 'a', 'b')`, [id]);
    expect(await request(id)).toBe('ok');
    const w = (text: string, params: unknown[] = []) => pgCode(as('app_identity_worker', text, params));
    expect(await w(`SELECT wrapped_dek, payload_enc FROM reporter_identities WHERE report_id = $1`, [id])).toBe('ok');
    expect(await w(`SELECT status, expires_at FROM identity_reveal_requests WHERE report_id = $1`, [id])).toBe('ok');
    expect(await w(`SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1`)).toBe('ok');
    expect(await w(`SELECT content_enc FROM reports`)).toBe('42501');
    expect(await w(`SELECT name FROM users`)).toBe('42501');
    expect(await w(`UPDATE identity_reveal_requests SET status = 'EXPIRED' WHERE report_id = $1`, [id])).toBe('42501');
    expect(
      await w(`INSERT INTO reporter_identities (report_id, wrapped_dek, payload_enc) VALUES ($1, 'a', 'b')`, [id]),
    ).toBe('42501');
    expect(await w(`DELETE FROM reporter_identities WHERE report_id = $1`, [id])).toBe('42501');
    expect(await w(`DELETE FROM audit_logs`)).toBe('42501');
  });

  it('down() desfaz e up() refaz', async () => {
    const undo = async () => {
      const [{ count }] = (await ds.query(
        `SELECT count(*)::int AS count FROM typeorm_migrations WHERE "timestamp" >= $1`,
        [MIGRATION_TS],
      )) as Array<{ count: number }>;
      for (let i = 0; i < count; i++) await ds.undoLastMigration({ transaction: 'each' });
    };
    await undo();
    const id = await newReport();
    expect(await request(id)).toBe('ok');
    expect(await request(id, {}, bia)).toBe('ok');
    expect(await pgCode(as('app_runtime', `SELECT payload_enc FROM reporter_identities`))).toBe('ok');
    await sql(`DELETE FROM identity_reveal_requests WHERE report_id = $1`, [id]);
    await ds.runMigrations({ transaction: 'each' });
    expect(await pgCode(as('app_runtime', `SELECT payload_enc FROM reporter_identities`))).toBe('42501');
  });
});
