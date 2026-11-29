import type { DataSource } from 'typeorm';
import { loadLocalEnv } from '../support/db-urls.js';
import { withRole, type DbRole } from '../support/db-roles.js';
import { TEST_ACCESS_KEY_HASH, testProtocol } from '../support/factories.js';
import { migrationDataSource } from '../support/migrations.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';

const MIGRATION_TS = 1796700000000;

/**
 * Migration RetentionPurge (feature 016, T006, D115, D118): marcador `SHREDDED` só em expurgada, expurgo iniciado só sem
 * legal hold e com data de expurgo, expurgada sem relato e sem DEK, histórico do hold com o perfil da API e `down()` funcional.
 */
describe('Migration RetentionPurge (e2e)', () => {
  let db: SuiteDatabase;
  let ds: DataSource;
  let categoryId: string;
  let userId: string;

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
  /** Denúncia encerrada (CHECKs da 011) com prazo de expurgo vencido. */
  const closedReport = async () =>
    (
      await sql<{ id: string }>(
        `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, status, closed_at, retention_until)
         VALUES ($1, $2, 'EMPLOYEE', $3, 'INVALID', now() - interval '40 days', now() - interval '10 days')
         RETURNING id::text AS id`,
        [testProtocol(), TEST_ACCESS_KEY_HASH, categoryId],
      )
    )[0].id;
  const openReport = async () =>
    (
      await sql<{ id: string }>(
        `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id)
         VALUES ($1, $2, 'EMPLOYEE', $3) RETURNING id::text AS id`,
        [testProtocol(), TEST_ACCESS_KEY_HASH, categoryId],
      )
    )[0].id;
  const update = (id: string, set: string) => pgCode(sql(`UPDATE reports SET ${set} WHERE id = $1`, [id]));

  beforeAll(async () => {
    loadLocalEnv();
    applyTestEnv();
    db = await createSuiteDatabase();
    ds = await migrationDataSource(db);
    [{ id: categoryId }] = await sql<{ id: string }>(`SELECT id::text AS id FROM categories LIMIT 1`);
    [{ id: userId }] = await sql<{ id: string }>(
      `INSERT INTO users (name, email, password_hash) VALUES ('Dora', 'dora.retencao@teste.local', '$test$')
       RETURNING id::text AS id`,
    );
  }, 120_000);

  afterAll(async () => {
    await ds?.destroy();
    await db?.drop();
  });

  it('legal hold começa desligado e o expurgo não começou', async () => {
    const id = await closedReport();
    const [row] = await sql<{ legal_hold: boolean; shredding_started_at: Date | null }>(
      `SELECT legal_hold, shredding_started_at FROM reports WHERE id = $1`,
      [id],
    );
    expect(row).toEqual({ legal_hold: false, shredding_started_at: null });
  });

  it('marcador SHREDDED só em denúncia expurgada; nas demais, só argon2id', async () => {
    const id = await closedReport();
    expect(await update(id, `access_key_hash = 'SHREDDED'`)).toBe('23514');
    expect(await update(id, `access_key_hash = 'qualquer-coisa'`)).toBe('23514');
    expect(
      await update(
        id,
        `shredding_started_at = now(), shredded_at = now(), access_key_hash = 'SHREDDED', content_enc = NULL,
         wrapped_dek = NULL`,
      ),
    ).toBe('ok');
    expect(await update(id, `access_key_hash = 'outro-marcador'`)).toBe('23514');
  });

  it('expurgada sem relato e sem chave de dados (D118)', async () => {
    const id = await closedReport();
    await sql(`UPDATE reports SET content_enc = '\\x01', wrapped_dek = '\\x02' WHERE id = $1`, [id]);
    expect(await update(id, `shredded_at = now()`)).toBe('23514');
    expect(await update(id, `shredded_at = now(), content_enc = NULL`)).toBe('23514');
    expect(await update(id, `shredded_at = now(), wrapped_dek = NULL`)).toBe('23514');
    expect(await update(id, `shredded_at = now(), content_enc = NULL, wrapped_dek = NULL`)).toBe('ok');
    expect(await update(id, `content_enc = '\\x01'`)).toBe('23514');
  });

  it('expurgo iniciado só sem legal hold e com data de expurgo', async () => {
    const held = await closedReport();
    expect(await update(held, `legal_hold = true`)).toBe('ok');
    expect(await update(held, `shredding_started_at = now()`)).toBe('23514');

    const started = await closedReport();
    expect(await update(started, `shredding_started_at = now()`)).toBe('ok');
    expect(await update(started, `legal_hold = true`)).toBe('23514');

    const open = await openReport();
    expect(await update(open, `shredding_started_at = now()`)).toBe('23514');
    expect(await update(open, `legal_hold = true`)).toBe('ok');
  });

  it('histórico do hold: a API grava, lê e apaga; justificativa obrigatória; some com a denúncia', async () => {
    const id = await closedReport();
    const insert = (justification: string | null) =>
      pgCode(
        as(
          'app_runtime',
          `INSERT INTO report_legal_hold_events (report_id, legal_hold, actor_user_id, justification_enc)
           VALUES ($1, true, $2, $3)`,
          [id, userId, justification === null ? null : Buffer.from(justification)],
        ),
      );
    expect(await insert(null)).toBe('23502');
    expect(await insert('cifrado')).toBe('ok');
    expect(await pgCode(as('app_runtime', `SELECT justification_enc FROM report_legal_hold_events`))).toBe('ok');
    expect(await pgCode(as('app_runtime', `DELETE FROM report_legal_hold_events WHERE report_id = $1`, [id]))).toBe(
      'ok',
    );
    expect(await insert('cifrado')).toBe('ok');
    await sql(`DELETE FROM reports WHERE id = $1`, [id]);
    expect(await sql(`SELECT 1 FROM report_legal_hold_events WHERE report_id = $1`, [id])).toHaveLength(0);
  });

  it('down() desfaz e up() refaz', async () => {
    const undo = async () => {
      const [{ count }] = (await ds.query(
        `SELECT count(*)::int AS count FROM typeorm_migrations WHERE "timestamp" >= $1`,
        [MIGRATION_TS],
      )) as Array<{ count: number }>;
      for (let i = 0; i < count; i++) await ds.undoLastMigration({ transaction: 'each' });
    };
    // A volta exige que não haja marcador (o CHECK antigo recusa): o teste anterior deixou uma expurgada.
    await sql(`DELETE FROM reports WHERE access_key_hash = 'SHREDDED'`);
    await undo();
    const columns = await sql(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'reports' AND column_name = 'legal_hold'`,
    );
    expect(columns).toHaveLength(0);
    expect(await sql(`SELECT to_regclass('report_legal_hold_events') AS t`)).toEqual([{ t: null }]);
    await ds.runMigrations({ transaction: 'each' });
    const id = await closedReport();
    expect(await update(id, `legal_hold = true`)).toBe('ok');
  });
});
