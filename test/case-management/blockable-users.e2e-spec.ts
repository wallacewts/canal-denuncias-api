import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { createUser } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import { ADMIN_REPORTS, auditFor, caseReport, createCaseApp, session, type CaseApp } from './support.js';

interface Item {
  id: string;
  name: string;
  roles: string[];
}

/**
 * Equipe que pode ser bloqueada por conflito (CASE-09, D93): só a Gestora, com o escopo e a trilha da lista de
 * bloqueios (`resolve` com `reports.triage`, 404 fora do escopo, 410 expurgada, `REPORT_ACCESS_BLOCKS_VIEWED`);
 * pessoas ativas que leem denúncias (Analistas, Gestoras, DPO), sem quem já está bloqueado.
 */
describe('Equipe que pode ser bloqueada (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let otherManager: StaffSession;
  let analyst: StaffSession;
  let dpo: StaffSession;
  let admin: StaffSession;
  let auditor: StaffSession;

  const http = () => request(t.app.getHttpServer());
  const blockable = (who: StaffSession, id: string) =>
    http().get(`${ADMIN_REPORTS}/${id}/blockable-users`).set('Cookie', who.cookie);
  const block = (who: StaffSession, id: string, userId: string) =>
    http().post(`${ADMIN_REPORTS}/${id}/access-blocks`).set('Cookie', who.cookie).send({ userId, reason: 'Conflito' });
  const ids = (res: { body: { items: Item[] } }) => res.body.items.map((i) => i.id);
  const denials = async (actorId: string) =>
    (await t.ds.query(
      `SELECT resource_type::text, resource_id, metadata FROM audit_logs
        WHERE action = 'ACCESS_DENIED' AND actor_user_id = $1 ORDER BY id`,
      [actorId],
    )) as Array<{ resource_type: string; resource_id: string | null; metadata: Record<string, unknown> }>;
  /** Negação do guard é gravada pelo assinante, de forma assíncrona: espera chegar `n` registros. */
  const settledDenials = async (actorId: string, n: number) => {
    let found = await denials(actorId);
    for (const end = Date.now() + 3_000; found.length < n && Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 50));
      found = await denials(actorId);
    }
    return found;
  };

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    otherManager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
    admin = await session(t, Role.ADMIN);
    auditor = await session(t, Role.AUDITOR);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('Gestora: ativas que leem denúncias, com { id, name, roles }, por nome, sem as bloqueadas; trilha com count', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const disabled = await createUser(t.ds, { roles: [Role.ANALYST] });
    await t.ds.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [disabled.id]);
    const blocked = await createUser(t.ds, { roles: [Role.ANALYST] });
    const released = await createUser(t.ds, { roles: [Role.DPO] });
    await block(manager, id, blocked.id).expect(201);
    await block(manager, id, released.id).expect(201);
    await http()
      .delete(`${ADMIN_REPORTS}/${id}/access-blocks/${released.id}`)
      .set('Cookie', manager.cookie)
      .expect(200);

    const res = await blockable(manager, id).expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const items = res.body.items as Item[];
    for (const item of items) expect(Object.keys(item).sort()).toEqual(['id', 'name', 'roles']);
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get(analyst.id)).toEqual({ id: analyst.id, name: expect.any(String), roles: ['ANALYST'] });
    expect(byId.get(otherManager.id)?.roles).toEqual(['COMPLIANCE_MANAGER']);
    expect(byId.get(dpo.id)?.roles).toEqual(['DPO']);
    expect(byId.get(released.id)?.roles).toEqual(['DPO']);
    for (const absent of [admin.id, auditor.id, disabled.id, blocked.id]) expect(byId.has(absent), absent).toBe(false);
    const ordered = (await t.ds.query(`SELECT id::text AS id FROM users WHERE id = ANY($1) ORDER BY lower(name), id`, [
      ids(res),
    ])) as Array<{ id: string }>;
    expect(ids(res)).toEqual(ordered.map((r) => r.id));

    const audits = await auditFor(t, id, ['REPORT_ACCESS_BLOCKS_VIEWED']);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ resource_type: 'report', actor_user_id: manager.id, metadata: { count: 1 } });
  });

  it('a Gestora bloqueia outra Gestora e o DPO escolhidos da lista (D85): somem da lista', async () => {
    const id = await caseReport(t);
    const before = ids(await blockable(manager, id).expect(200));
    expect(before).toEqual(expect.arrayContaining([otherManager.id, dpo.id]));
    await block(manager, id, otherManager.id).expect(201);
    await block(manager, id, dpo.id).expect(201);
    const after = ids(await blockable(manager, id).expect(200));
    expect(after).not.toContain(otherManager.id);
    expect(after).not.toContain(dpo.id);
    const audits = await auditFor(t, id, ['REPORT_ACCESS_BLOCKS_VIEWED']);
    expect(audits.map((a) => a.metadata)).toEqual([{ count: 0 }, { count: 2 }]);
  });

  it('perfis só de leitura de denúncias: pessoa com Gestora e Administradora aparece só com COMPLIANCE_MANAGER', async () => {
    const id = await caseReport(t);
    const both = await createUser(t.ds, { roles: [Role.COMPLIANCE_MANAGER, Role.ADMIN] });
    const item = (await blockable(manager, id).expect(200)).body.items.find((i: Item) => i.id === both.id);
    expect(item.roles).toEqual(['COMPLIANCE_MANAGER']);
  });

  it.each([
    ['Analista atribuída', () => analyst],
    ['DPO', () => dpo],
    ['Administradora', () => admin],
    ['Auditora', () => auditor],
  ])('%s: 403 com ACCESS_DENIED (reports.triage), sem trilha de leitura', async (_label, who) => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    const before = (await denials(who().id)).length;
    await blockable(who(), id).expect(403);
    const found = (await settledDenials(who().id, before + 1)).slice(before);
    expect(found).toEqual([
      {
        resource_type: 'report',
        resource_id: null,
        metadata: { policy: 'ReportsPolicy', ability: 'triageAny', code: 'reports.triage' },
      },
    ]);
    expect(await auditFor(t, id, ['REPORT_ACCESS_BLOCKS_VIEWED'])).toEqual([]);
  });

  it('404 igual para inexistente e para a Gestora bloqueada na denúncia (auditados); 400 id inválido; 410 expurgada', async () => {
    const missing = randomUUID();
    await blockable(manager, missing).expect(404);
    const id = await caseReport(t);
    await block(manager, id, otherManager.id).expect(201);
    await blockable(otherManager, id).expect(404);
    const [denied] = await auditFor(t, id, ['ACCESS_DENIED']);
    expect(denied).toMatchObject({
      actor_user_id: otherManager.id,
      metadata: { code: 'reports.triage', reason: 'OUT_OF_SCOPE' },
    });
    const [notFound] = await auditFor(t, missing, ['ACCESS_DENIED']);
    expect(notFound.metadata).toMatchObject({ code: 'reports.triage', reason: 'NOT_FOUND' });

    await blockable(manager, 'XQZ').expect(400);

    const shredded = await caseReport(t);
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [shredded]);
    expect((await blockable(manager, shredded).expect(410)).body.code).toBe('REPORT_SHREDDED');
    expect(await auditFor(t, shredded, ['REPORT_ACCESS_BLOCKS_VIEWED'])).toEqual([]);
  });
});
