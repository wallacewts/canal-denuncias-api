import request from 'supertest';
import { DataSource } from 'typeorm';
import { Role } from '../../src/common/enums/role.enum.js';
import { REPORTS_CLOCK } from '../../src/modules/reports/reports-clock.js';
import { blockReport, createBareReport, createCategory } from '../support/factories.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';

const URL = '/api/admin/v1/reports';
const SUMMARY_KEYS = [
  'assignedTo',
  'category',
  'dueAt',
  'id',
  'overdue',
  'legalHold',
  'priority',
  'protocol',
  'receivedAt',
  'reporterType',
  'status',
].sort();

/** Relógio das denúncias (vencimento), independente do relógio da sessão. */
const NOW = new Date('2026-11-28T12:00:00.000Z');
const reportsClock = { current: new Date(NOW), now: () => new Date(reportsClock.current) };
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

interface Summary {
  id: string;
  protocol: string;
  category: { id: string; code: string; name: string };
  reporterType: string;
  status: string;
  priority: string | null;
  assignedTo: { id: string; name: string } | null;
  receivedAt: string;
  dueAt: string | null;
  overdue: boolean;
}

/**
 * Caixa de denúncias da equipe (US3, REP-03, contracts/denuncias-api.md): escopo por perfil no `WHERE`, filtros em
 * interseção com o escopo, ordem por prazo (vencidas, a vencer, sem prazo) com cursor composto, só metadados e
 * `REPORT_LIST_VIEWED` com filtros e contagem. Cada teste usa uma categoria própria para isolar as denúncias.
 */
describe('GET /api/admin/v1/reports (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let ds: DataSource;
  let manager: StaffSession;
  let dpo: StaffSession;
  let analystA: StaffSession;
  let analystB: StaffSession;
  let admin: StaffSession;
  let auditor: StaffSession;

  const list = (who: StaffSession, query: Record<string, string | number> = {}) =>
    request(t.app.getHttpServer()).get(URL).query(query).set('Cookie', who.cookie);
  const ids = (body: { items: Summary[] }) => body.items.map((i) => i.id);
  const category = async () => (await createCategory(ds)).id;

  /** Todas as páginas de uma consulta, seguindo o cursor. */
  const all = async (who: StaffSession, query: Record<string, string | number>) => {
    const items: Summary[] = [];
    let after: string | null = null;
    for (let page = 0; page < 50; page++) {
      const res = await list(who, { ...query, ...(after ? { after } : {}) }).expect(200);
      items.push(...(res.body.items as Summary[]));
      after = res.body.nextCursor as string | null;
      if (!after) break;
    }
    return items;
  };

  const lastListAudit = async (actorId: string) => {
    const [row] = (await ds.query(
      `SELECT action, resource_type::text, resource_id, actor_type::text, result::text, metadata FROM audit_logs
        WHERE action = 'REPORT_LIST_VIEWED' AND actor_user_id = $1 ORDER BY id DESC LIMIT 1`,
      [actorId],
    )) as Array<Record<string, unknown>>;
    return row;
  };

  const denials = async (actorId: string) => {
    for (const end = Date.now() + 3_000; ;) {
      const rows = (await ds.query(
        `SELECT metadata FROM audit_logs WHERE action = 'ACCESS_DENIED' AND actor_user_id = $1`,
        [actorId],
      )) as Array<{ metadata: Record<string, unknown> }>;
      if (rows.length > 0 || Date.now() > end) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  beforeAll(async () => {
    t = await createUsersApp(undefined, { overrides: [{ provide: REPORTS_CLOCK, useValue: reportsClock }] });
    ds = t.app.get(DataSource);
    manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
    dpo = await staffWithSession(t, Role.DPO);
    analystA = await staffWithSession(t, Role.ANALYST);
    analystB = await staffWithSession(t, Role.ANALYST);
    admin = await staffWithSession(t, Role.ADMIN);
    auditor = await staffWithSession(t, Role.AUDITOR);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    reportsClock.current = new Date(NOW);
  });

  it('Gestora e DPO veem todas menos as bloqueadas para elas; Analista só as atribuídas a ele', async () => {
    const categoryId = await category();
    const mineA = await createBareReport(ds, { categoryId, assignedToId: analystA.id });
    const free = await createBareReport(ds, { categoryId });
    const mineB = await createBareReport(ds, { categoryId, assignedToId: analystB.id });
    const blocked = await createBareReport(ds, { categoryId, assignedToId: analystA.id });
    for (const who of [manager, dpo, analystA]) await blockReport(ds, blocked.id, who.id);

    for (const who of [manager, dpo]) {
      expect(ids({ items: await all(who, { categoryId }) }).sort()).toEqual([mineA.id, free.id, mineB.id].sort());
    }
    expect(ids({ items: await all(analystA, { categoryId }) })).toEqual([mineA.id]);
    expect(ids({ items: await all(analystB, { categoryId }) })).toEqual([mineB.id]);
  });

  it('Administrador e Auditor: 403, registrado como ACCESS_DENIED com o código reports.list', async () => {
    for (const who of [admin, auditor]) {
      await list(who).expect(403);
      expect((await denials(who.id)).map((r) => r.metadata)).toContainEqual(
        expect.objectContaining({ policy: 'ReportsPolicy', ability: 'list', code: 'reports.list' }),
      );
    }
  });

  it('sem sessão: 401', async () => {
    await request(t.app.getHttpServer()).get(URL).expect(401);
  });

  it('item só com os metadados de ReportSummary, sem nada cifrado nem hash', async () => {
    const categoryId = await category();
    const { id } = await createBareReport(ds, {
      categoryId,
      assignedToId: analystA.id,
      dueAt: at(5),
      status: 'IN_TRIAGE',
      priority: 'HIGH',
    });
    const res = await list(manager, { categoryId }).expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(Object.keys(res.body).sort()).toEqual(['items', 'nextCursor']);
    const [item] = res.body.items as Summary[];
    expect(Object.keys(item).sort()).toEqual(SUMMARY_KEYS);
    const [row] = (await ds.query(
      `SELECT r.protocol, r.received_at, c.code, c.name, u.name AS assignee FROM reports r
         JOIN categories c ON c.id = r.category_id JOIN users u ON u.id = r.assigned_to_id WHERE r.id = $1`,
      [id],
    )) as Array<{ protocol: string; received_at: Date; code: string; name: string; assignee: string }>;
    expect(item).toEqual({
      id,
      protocol: row.protocol,
      category: { id: categoryId, code: row.code, name: row.name },
      reporterType: 'EMPLOYEE',
      status: 'IN_TRIAGE',
      priority: 'HIGH',
      assignedTo: { id: analystA.id, name: row.assignee },
      receivedAt: row.received_at.toISOString(),
      dueAt: at(5).toISOString(),
      overdue: false,
      legalHold: false,
    });
    const text = JSON.stringify(res.body);
    for (const forbidden of ['contentEnc', 'wrappedDek', 'accessKeyHash', 'hasIdentity', '$argon2id$']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('ordem: vencidas, a vencer e sem prazo, desempate por id; o cursor percorre sem repetir nem pular', async () => {
    const categoryId = await category();
    const soon = await createBareReport(ds, { categoryId, dueAt: at(1) });
    const lateA = await createBareReport(ds, { categoryId, dueAt: at(-2) });
    const none1 = await createBareReport(ds, { categoryId, dueAt: null });
    const lateB = await createBareReport(ds, { categoryId, dueAt: at(-2) });
    const later = await createBareReport(ds, { categoryId, dueAt: at(5) });
    const none2 = await createBareReport(ds, { categoryId, dueAt: null });
    const veryLate = await createBareReport(ds, { categoryId, dueAt: at(-48) });
    // Microssegundos: dois prazos no mesmo milissegundo, distintos no banco, não podem se perder entre páginas.
    const micro = await createBareReport(ds, { categoryId });
    await ds.query(`UPDATE reports SET due_at = $2::timestamptz + interval '1 microsecond' WHERE id = $1`, [
      micro.id,
      at(1).toISOString(),
    ]);

    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
    const expected = [
      veryLate.id,
      ...[lateA, lateB].sort(byId).map((r) => r.id),
      soon.id,
      micro.id,
      later.id,
      ...[none1, none2].sort(byId).map((r) => r.id),
    ];

    const single = await list(manager, { categoryId, limit: 100 }).expect(200);
    expect(ids(single.body)).toEqual(expected);
    expect(single.body.nextCursor).toBeNull();

    const paged = await all(manager, { categoryId, limit: 2 });
    expect(paged.map((i) => i.id)).toEqual(expected);
    expect(paged.map((i) => i.overdue)).toEqual([true, true, true, false, false, false, false, false]);
  });

  it('cada filtro e combinações, sempre dentro do escopo', async () => {
    const categoryId = await category();
    // Analista novo: `assignedTo=me` sem as denúncias dos outros testes.
    const analystA = await staffWithSession(t, Role.ANALYST);
    const a = await createBareReport(ds, {
      categoryId,
      assignedToId: analystA.id,
      status: 'IN_TRIAGE',
      priority: 'HIGH',
      dueAt: at(-1),
    });
    const b = await createBareReport(ds, { categoryId, assignedToId: analystB.id, priority: 'LOW', dueAt: at(3) });
    const c = await createBareReport(ds, { categoryId, status: 'IN_TRIAGE', dueAt: null });
    const otherCategory = await createBareReport(ds, { status: 'IN_TRIAGE', assignedToId: analystA.id });

    const q = async (who: StaffSession, query: Record<string, string>) => ids({ items: await all(who, query) }).sort();

    expect(await q(manager, { categoryId, status: 'IN_TRIAGE' })).toEqual([a.id, c.id].sort());
    expect(await q(manager, { categoryId, priority: 'LOW' })).toEqual([b.id]);
    expect(await q(manager, { categoryId, assignedTo: analystB.id })).toEqual([b.id]);
    expect(await q(manager, { categoryId, overdue: 'true' })).toEqual([a.id]);
    expect(await q(manager, { categoryId, overdue: 'false' })).toEqual([b.id, c.id].sort());
    expect(await q(manager, { categoryId, status: 'IN_TRIAGE', overdue: 'false' })).toEqual([c.id]);
    expect(await q(manager, { categoryId, status: 'IN_TRIAGE', priority: 'HIGH', assignedTo: analystA.id })).toEqual([
      a.id,
    ]);
    expect(await q(manager, { categoryId, assignedTo: 'me' })).toEqual([]);
    // assignedTo=me do analista: as atribuídas a ele em qualquer categoria.
    expect(await q(analystA, { assignedTo: 'me', status: 'IN_TRIAGE' })).toEqual([a.id, otherCategory.id].sort());
    // Analista com o id de outra pessoa: interseção com o escopo, lista vazia.
    expect(await q(analystA, { assignedTo: analystB.id })).toEqual([]);
    expect(await q(analystA, { categoryId, priority: 'LOW' })).toEqual([]);
  });

  it('overdue usa o relógio das denúncias', async () => {
    const categoryId = await category();
    const { id } = await createBareReport(ds, { categoryId, dueAt: new Date(NOW.getTime() + 1_000) });
    let [item] = (await list(manager, { categoryId }).expect(200)).body.items as Summary[];
    expect(item).toMatchObject({ id, overdue: false });
    reportsClock.current = new Date(NOW.getTime() + 2_000);
    [item] = (await list(manager, { categoryId }).expect(200)).body.items as Summary[];
    expect(item).toMatchObject({ id, overdue: true });
    expect(ids((await list(manager, { categoryId, overdue: 'true' }).expect(200)).body)).toEqual([id]);
  });

  it('REPORT_LIST_VIEWED com os filtros (me como booleano) e a contagem da página', async () => {
    const categoryId = await category();
    await createBareReport(ds, { categoryId, assignedToId: analystA.id, dueAt: at(-1) });
    await createBareReport(ds, { categoryId, assignedToId: analystA.id, dueAt: at(-2) });

    await list(analystA, { assignedTo: 'me', overdue: 'true', categoryId, status: 'RECEIVED' }).expect(200);
    expect(await lastListAudit(analystA.id)).toEqual({
      action: 'REPORT_LIST_VIEWED',
      resource_type: 'report',
      resource_id: null,
      actor_type: 'STAFF',
      result: 'SUCCESS',
      metadata: { filters: { assignedToMe: true, overdue: true, categoryId, status: 'RECEIVED' }, count: 2 },
    });

    await list(manager, { assignedTo: analystA.id, priority: 'CRITICAL', overdue: 'false' }).expect(200);
    expect((await lastListAudit(manager.id)).metadata).toEqual({
      filters: { assignedToId: analystA.id, priority: 'CRITICAL', overdue: false },
      count: 0,
    });

    await list(dpo).expect(200);
    expect((await lastListAudit(dpo.id)).metadata).toEqual({ filters: {}, count: expect.any(Number) });
  });

  it('responsável desativado ou bloqueado continua aparecendo com id e nome', async () => {
    const categoryId = await category();
    const gone = await staffWithSession(t, Role.ANALYST);
    await ds.query(`UPDATE users SET name = 'Analista Antigo' WHERE id = $1`, [gone.id]);
    const { id } = await createBareReport(ds, { categoryId, assignedToId: gone.id });
    for (const status of ['DISABLED', 'BLOCKED']) {
      await ds.query(`UPDATE users SET status = $2 WHERE id = $1`, [gone.id, status]);
      const [item] = (await list(manager, { categoryId }).expect(200)).body.items as Summary[];
      expect(item).toMatchObject({ id, assignedTo: { id: gone.id, name: 'Analista Antigo' } });
    }
  });

  it.each([
    ['status fora da lista', { status: 'XQZ' }],
    ['categoryId que não é uuid', { categoryId: 'XQZ' }],
    ['priority fora da lista', { priority: 'XQZ' }],
    ['assignedTo que não é me nem uuid', { assignedTo: 'XQZ' }],
    ['overdue que não é booleano', { overdue: 'XQZ' }],
    ['limit zero', { limit: '0' }],
    ['limit acima de 100', { limit: '101' }],
    ['cursor malformado', { after: 'XQZ' }],
    ['cursor de UUID (de outra listagem)', { after: 'AZCm4nwbfT6fABorPE1ebw' }],
    ['parâmetro desconhecido', { XQZ: '1' }],
    ['offset', { offset: '10' }],
  ])('400 sem eco: %s', async (_label, query) => {
    const res = await list(manager, query).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(JSON.stringify(res.body)).not.toContain('AZCm4nwbfT6fABorPE1ebw');
  });

  it('1.000 denúncias: a primeira página sai em até 1 s', async () => {
    const categoryId = await category();
    await ds.query(
      `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, due_at)
       SELECT 'DV-' || lpad(g::text, 5, '0') || '-ZZZZZ', '$argon2id$v=19$m=19456,t=2,p=1$x$y', 'EMPLOYEE', $1,
              CASE WHEN g % 10 = 0 THEN NULL ELSE $2::timestamptz + (g || ' minutes')::interval END
         FROM generate_series(1, 1000) AS g`,
      [categoryId, at(-200).toISOString()],
    );
    await list(manager).expect(200); // aquecimento dos planos
    const start = performance.now();
    const res = await list(manager).expect(200);
    const elapsed = performance.now() - start;
    expect(res.body.items).toHaveLength(20);
    expect(res.body.nextCursor).not.toBeNull();
    expect(elapsed).toBeLessThan(1_000);
  });
});
