import request from 'supertest';
import { DataSource } from 'typeorm';
import { Role } from '../../src/common/enums/role.enum.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';

const BASE = '/api/admin/v1/report-categories';

interface DenialRow {
  resource_type: string;
  resource_id: string | null;
  metadata: Record<string, unknown> | null;
}

/**
 * Categorias para os filtros da equipe (CAT-05): quem tem `reports.list` (Gestora, Analista, DPO) lê todas as
 * categorias, inclusive as desativadas, só com `{ id, code, name, active }`; Administradora e Auditora levam 403 com
 * `ACCESS_DENIED` (`CatalogPolicy.listForReports`, `reports.list`, tipo `category`).
 */
describe('Categorias para os filtros da equipe (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let ds: DataSource;
  let manager: StaffSession;
  let analyst: StaffSession;
  let dpo: StaffSession;
  let admin: StaffSession;
  let auditor: StaffSession;

  const list = (who?: StaffSession) => {
    const req = request(t.app.getHttpServer()).get(BASE);
    return who ? req.set('Cookie', who.cookie) : req;
  };
  const denials = async (actorId: string) =>
    (await ds.query(
      `SELECT resource_type::text, resource_id, metadata FROM audit_logs
        WHERE action = 'ACCESS_DENIED' AND actor_user_id = $1 ORDER BY id`,
      [actorId],
    )) as DenialRow[];
  /** A negação é gravada pelo assinante, de forma assíncrona: espera ela assentar. */
  const settledDenials = async (actorId: string) => {
    let found = await denials(actorId);
    for (const end = Date.now() + 3_000; found.length === 0 && Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 50));
      found = await denials(actorId);
    }
    return found;
  };

  beforeAll(async () => {
    t = await createUsersApp();
    ds = t.app.get(DataSource);
    manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
    analyst = await staffWithSession(t, Role.ANALYST);
    dpo = await staffWithSession(t, Role.DPO);
    admin = await staffWithSession(t, Role.ADMIN);
    auditor = await staffWithSession(t, Role.AUDITOR);
    await ds.query(
      `INSERT INTO categories (code, name, description, active, sort_order)
       VALUES ('FILTRO_INATIVA', 'Desativada', 'Descrição XQZ', false, 90)`,
    );
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it.each([
    ['Gestora', () => manager],
    ['Analista', () => analyst],
    ['DPO', () => dpo],
  ])('%s: 200 com todas as categorias, inclusive desativadas, só id, code, name e active', async (_label, who) => {
    const res = await list(who()).expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const items = res.body as Array<Record<string, unknown>>;
    expect(items.map((c) => c.code).slice(0, 3)).toEqual(['DATA_LEAK', 'BAD_SECURITY_PRACTICE', 'SUSPICIOUS_ACTIVITY']);
    for (const item of items) expect(Object.keys(item).sort()).toEqual(['active', 'code', 'id', 'name']);
    expect(items.find((c) => c.code === 'FILTRO_INATIVA')).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      code: 'FILTRO_INATIVA',
      name: 'Desativada',
      active: false,
    });
    expect(JSON.stringify(items)).not.toContain('XQZ');
    const [{ count }] = (await ds.query(`SELECT count(*)::int AS count FROM categories`)) as Array<{ count: number }>;
    expect(items).toHaveLength(count);
  });

  it.each([
    ['Administradora', () => admin],
    ['Auditora', () => auditor],
  ])('%s: 403 com ACCESS_DENIED (CatalogPolicy, reports.list, category)', async (_label, who) => {
    await list(who()).expect(403);
    expect(await settledDenials(who().id)).toEqual([
      {
        resource_type: 'category',
        resource_id: null,
        metadata: { policy: 'CatalogPolicy', ability: 'listForReports', code: 'reports.list' },
      },
    ]);
  });

  it('sem sessão: 401', async () => {
    await list().expect(401);
  });

  it('a lista de gestão continua só com categories.manage', async () => {
    await request(t.app.getHttpServer()).get('/api/admin/v1/categories').set('Cookie', manager.cookie).expect(403);
    await request(t.app.getHttpServer()).get('/api/admin/v1/categories').set('Cookie', admin.cookie).expect(200);
  });
});
