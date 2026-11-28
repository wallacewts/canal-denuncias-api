import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Role } from '../../src/common/enums/role.enum.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, insertReport, staffWithSession, type StaffSession } from '../users/support.js';

const BASE = '/api/admin/v1/categories';

interface AuditRow {
  actor_user_id: string | null;
  resource_id: string | null;
  metadata: Record<string, unknown> | null;
}

/**
 * Gestão das categorias pelo ADMIN (US2, CAT-02, FR-003 a FR-007, SC-003, SC-004): lista todas, cria, edita e
 * ativa/desativa; código imutável; nunca exclui; trilha só com nomes de campo.
 */
describe('Gestão das categorias (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let ds: DataSource;
  let admin: StaffSession;
  const call = (method: 'get' | 'post' | 'patch' | 'delete', url: string, who: StaffSession, body?: object) => {
    const req = request(t.app.getHttpServer())[method](url).set('Cookie', who.cookie);
    return body ? req.send(body) : req;
  };
  const audit = async (action: string) =>
    (await ds.query(`SELECT actor_user_id::text, resource_id, metadata FROM audit_logs WHERE action = $1 ORDER BY id`, [
      action,
    ])) as AuditRow[];
  const code = () => `CAT_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;

  beforeAll(async () => {
    t = await createUsersApp();
    ds = t.app.get(DataSource);
    admin = await staffWithSession(t, Role.ADMIN);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('lista todas (ativas e inativas), na ordem, com id, código, nome, descrição, ativa e ordem', async () => {
    await ds.query(
      `INSERT INTO categories (code, name, active, sort_order) VALUES ('INATIVA_LISTA', 'Inativa', false, 50)`,
    );
    const res = await call('get', BASE, admin).expect(200);
    const codes = (res.body as Array<{ code: string }>).map((c) => c.code);
    expect(codes.slice(0, 3)).toEqual(['DATA_LEAK', 'BAD_SECURITY_PRACTICE', 'SUSPICIOUS_ACTIVITY']);
    expect(codes).toContain('INATIVA_LISTA');
    expect(Object.keys(res.body[0]).sort()).toEqual(['active', 'code', 'description', 'id', 'name', 'sortOrder']);
  });

  it('cria ativa, com CATEGORY_CREATED (só o id) e aparece na lista pública', async () => {
    const c = code();
    const res = await call('post', BASE, admin, {
      code: c,
      name: 'Nova categoria',
      description: 'Texto',
      sortOrder: 7,
    }).expect(201);
    expect(res.body).toMatchObject({
      code: c,
      name: 'Nova categoria',
      description: 'Texto',
      active: true,
      sortOrder: 7,
    });
    expect((await audit('CATEGORY_CREATED')).at(-1)).toEqual({
      actor_user_id: admin.id,
      resource_id: res.body.id,
      metadata: null,
    });
    const pub = await request(t.app.getHttpServer()).get('/api/public/v1/categories').expect(200);
    expect((pub.body as Array<{ code: string }>).map((p) => p.code)).toContain(c);
  });

  it('código repetido: 409 CATEGORY_CODE_TAKEN, também em duas criações simultâneas', async () => {
    await call('post', BASE, admin, { code: 'DATA_LEAK', name: 'X', sortOrder: 1 })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('CATEGORY_CODE_TAKEN'));
    const c = code();
    const both = await Promise.all([
      call('post', BASE, admin, { code: c, name: 'A', sortOrder: 1 }),
      call('post', BASE, admin, { code: c, name: 'B', sortOrder: 1 }),
    ]);
    expect(both.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
    const [{ count }] = (await ds.query(`SELECT count(*)::int AS count FROM categories WHERE code = $1`, [
      c,
    ])) as Array<{
      count: number;
    }>;
    expect(count).toBe(1);
  });

  it.each([
    ['código fora do formato', { code: 'xqz-1', name: 'N', sortOrder: 1 }],
    ['nome longo', { code: 'NOME_LONGO', name: 'n'.repeat(81), sortOrder: 1 }],
    ['campo extra', { code: 'EXTRA_X', name: 'N', sortOrder: 1, active: 'XQZ' }],
  ])('criação com %s: 400 sem eco', async (_label, body) => {
    const res = await call('post', BASE, admin, body).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(JSON.stringify(res.body)).not.toContain('xqz');
  });

  it('edita nome, descrição (inclusive null), ordem e ativo: CATEGORY_UPDATED só com nomes de campo', async () => {
    const c = code();
    const { body: created } = await call('post', BASE, admin, {
      code: c,
      name: 'Original',
      description: 'XQZ',
      sortOrder: 3,
    });
    const res = await call('patch', `${BASE}/${created.id}`, admin, {
      name: 'Renomeada',
      description: null,
      sortOrder: 4,
      active: false,
    }).expect(200);
    expect(res.body).toMatchObject({
      id: created.id,
      code: c,
      name: 'Renomeada',
      description: null,
      sortOrder: 4,
      active: false,
    });
    const row = (await audit('CATEGORY_UPDATED')).at(-1)!;
    expect(row.resource_id).toBe(created.id);
    expect(row.metadata).toEqual({ fields: ['name', 'description', 'sortOrder', 'active'], active: false });
    expect(JSON.stringify(row.metadata)).not.toContain('Renomeada');
  });

  it('edição sem mudança real: 200 sem trilha', async () => {
    const c = code();
    const { body: created } = await call('post', BASE, admin, { code: c, name: 'Igual', sortOrder: 2 });
    const before = (await audit('CATEGORY_UPDATED')).length;
    await call('patch', `${BASE}/${created.id}`, admin, { name: 'Igual', sortOrder: 2 }).expect(200);
    expect((await audit('CATEGORY_UPDATED')).length).toBe(before);
  });

  it('código no PATCH: 400 e nada muda; id inexistente 404; id malformado 400', async () => {
    const c = code();
    const { body: created } = await call('post', BASE, admin, { code: c, name: 'Fixo', sortOrder: 1 });
    await call('patch', `${BASE}/${created.id}`, admin, { code: 'OUTRO' }).expect(400);
    const [{ code: stored }] = (await ds.query(`SELECT code FROM categories WHERE id = $1`, [created.id])) as Array<{
      code: string;
    }>;
    expect(stored).toBe(c);
    await call('patch', `${BASE}/${randomUUID()}`, admin, { name: 'X' }).expect(404);
    await call('patch', `${BASE}/XQZ`, admin, { name: 'X' }).expect(400);
  });

  it('desativar uma categoria em uso: some da lista pública e a denúncia continua ligada; não há exclusão', async () => {
    const c = code();
    const { body: created } = await call('post', BASE, admin, { code: c, name: 'Em uso', sortOrder: 1 });
    const reportId = await insertReport(ds, null);
    await ds.query(`UPDATE reports SET category_id = $2 WHERE id = $1`, [reportId, created.id]);
    await call('patch', `${BASE}/${created.id}`, admin, { active: false }).expect(200);
    const pub = await request(t.app.getHttpServer()).get('/api/public/v1/categories').expect(200);
    expect((pub.body as Array<{ code: string }>).map((p) => p.code)).not.toContain(c);
    const [{ category }] = (await ds.query(`SELECT category_id::text AS category FROM reports WHERE id = $1`, [
      reportId,
    ])) as Array<{ category: string }>;
    expect(category).toBe(created.id);
    const del = await call('delete', `${BASE}/${created.id}`, admin);
    expect([403, 404]).toContain(del.status);
  });

  it.each([Role.COMPLIANCE_MANAGER, Role.ANALYST, Role.DPO, Role.AUDITOR])(
    '%s: 403 nas três rotas, com ACCESS_DENIED (CatalogPolicy, categories.manage)',
    async (role) => {
      const who = await staffWithSession(t, role);
      await call('get', BASE, who).expect(403);
      await call('post', BASE, who, { code: code(), name: 'X', sortOrder: 1 }).expect(403);
      await call('patch', `${BASE}/${randomUUID()}`, who, { name: 'X' }).expect(403);
      let rows: AuditRow[] = [];
      for (const end = Date.now() + 3_000; rows.length < 3 && Date.now() < end;) {
        rows = (await ds.query(
          `SELECT actor_user_id::text, resource_id, metadata FROM audit_logs WHERE action = 'ACCESS_DENIED' AND actor_user_id = $1`,
          [who.id],
        )) as AuditRow[];
        if (rows.length < 3) await new Promise((r) => setTimeout(r, 50));
      }
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row.metadata).toEqual({
          policy: 'CatalogPolicy',
          ability: 'manageCategories',
          code: 'categories.manage',
        });
      }
    },
  );
});
