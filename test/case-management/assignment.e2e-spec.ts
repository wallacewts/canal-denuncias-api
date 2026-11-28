import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { blockReport } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import { ADMIN_REPORTS, auditFor, caseReport, createCaseApp, reportRow, session, type CaseApp } from './support.js';

/**
 * Atribuição (US2, CASE-03, research R5, D84): só analista ativa, com o perfil e sem conflito; troca fecha a anterior;
 * trava da denúncia e da pessoa contra a desativação simultânea (R4 da feature 005); trilha só com ids.
 */
describe('Atribuição da denúncia (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analystA: StaffSession;
  let analystB: StaffSession;
  let dpo: StaffSession;
  let admin: StaffSession;

  const assign = (who: StaffSession, id: string, userId: string) =>
    request(t.app.getHttpServer()).put(`${ADMIN_REPORTS}/${id}/assignee`).set('Cookie', who.cookie).send({ userId });
  const unassign = (who: StaffSession, id: string) =>
    request(t.app.getHttpServer()).delete(`${ADMIN_REPORTS}/${id}/assignee`).set('Cookie', who.cookie);
  const eligible = (who: StaffSession, id: string) =>
    request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${id}/assignable-users`).set('Cookie', who.cookie);
  const assignments = async (id: string) =>
    (await t.ds.query(
      `SELECT user_id::text, assigned_by_id::text, released_at, released_by_id::text
         FROM report_assignments WHERE report_id = $1 ORDER BY assigned_at, id`,
      [id],
    )) as Array<{ user_id: string; assigned_by_id: string; released_at: Date | null; released_by_id: string | null }>;
  const setStatus = (userId: string, status: string) =>
    request(t.app.getHttpServer())
      .put(`/api/admin/v1/users/${userId}/status`)
      .set('Cookie', admin.cookie)
      .send({ status });

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analystA = await session(t, Role.ANALYST);
    analystB = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
    admin = await session(t, Role.ADMIN);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('elegíveis: só ativas, com o perfil de Analista e sem bloqueio ativo, por nome', async () => {
    const id = await caseReport(t);
    const blocked = await session(t, Role.ANALYST);
    await blockReport(t.ds, id, blocked.id, manager.id);
    const released = await session(t, Role.ANALYST);
    await blockReport(t.ds, id, released.id, manager.id, { releasedAt: new Date(), releasedById: manager.id });
    const disabled = await session(t, Role.ANALYST);
    await t.ds.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [disabled.id]);

    await t.ds.query(`UPDATE users SET name = 'Bruna' WHERE id = $1`, [analystA.id]);
    await t.ds.query(`UPDATE users SET name = 'alice' WHERE id = $1`, [analystB.id]);
    await t.ds.query(`UPDATE users SET name = 'Carla' WHERE id = $1`, [released.id]);
    const res = await eligible(manager, id).expect(200);
    const ids = (res.body.items as Array<{ id: string; name: string }>).map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining([analystA.id, analystB.id, released.id]));
    expect(ids).not.toContain(blocked.id);
    expect(ids).not.toContain(disabled.id);
    expect(ids).not.toContain(manager.id);
    expect(ids).not.toContain(dpo.id);
    // Ordem por nome sem diferenciar maiúsculas (desempate por id).
    expect(ids.filter((i) => [analystA.id, analystB.id, released.id].includes(i))).toEqual([
      analystB.id,
      analystA.id,
      released.id,
    ]);
    expect(Object.keys(res.body)).toEqual(['items']);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(['id', 'name']);
  });

  it('atribuir, repetir sem gravar, trocar e retirar: histórico com autor e trilha só com ids', async () => {
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    const first = await assign(manager, id, analystA.id).expect(200);
    expect(first.body.assignedTo).toEqual({ id: analystA.id, name: expect.any(String) });
    expect(first.body.allowedTransitions[0]).toEqual({ to: 'UNDER_INVESTIGATION', requires: [], unmet: [] });

    await assign(manager, id, analystA.id).expect(200);
    expect(await assignments(id)).toHaveLength(1);

    await assign(manager, id, analystB.id).expect(200);
    const afterSwap = await assignments(id);
    expect(afterSwap).toHaveLength(2);
    expect(afterSwap[0]).toMatchObject({ user_id: analystA.id, released_by_id: manager.id });
    expect(afterSwap[0].released_at).not.toBeNull();
    expect(afterSwap[1]).toMatchObject({ user_id: analystB.id, assigned_by_id: manager.id, released_at: null });
    expect((await reportRow(t, id)).assigned_to_id).toBe(analystB.id);

    // A analista retirada perde o acesso de Analista na requisição seguinte.
    await request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${id}`).set('Cookie', analystA.cookie).expect(404);

    const removed = await unassign(manager, id).expect(200);
    expect(removed.body.assignedTo).toBeNull();
    expect((await assignments(id)).every((a) => a.released_at !== null)).toBe(true);
    await unassign(manager, id).expect(200);
    expect(await assignments(id)).toHaveLength(2);

    const audits = await auditFor(t, id, ['REPORT_ASSIGNED', 'REPORT_UNASSIGNED']);
    expect(audits.map((a) => [a.action, a.metadata])).toEqual([
      ['REPORT_ASSIGNED', { userId: analystA.id }],
      ['REPORT_UNASSIGNED', { userId: analystA.id }],
      ['REPORT_ASSIGNED', { userId: analystB.id }],
      ['REPORT_UNASSIGNED', { userId: analystB.id }],
    ]);
  });

  it('não elegível: 409 ASSIGNEE_NOT_ELIGIBLE ou ASSIGNEE_BLOCKED, nada muda', async () => {
    const id = await caseReport(t);
    const blockedUser = await session(t, Role.ANALYST);
    await t.ds.query(`UPDATE users SET status = 'BLOCKED' WHERE id = $1`, [blockedUser.id]);
    const disabledUser = await session(t, Role.ANALYST);
    await t.ds.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [disabledUser.id]);
    const conflict = await session(t, Role.ANALYST);
    await blockReport(t.ds, id, conflict.id, manager.id);

    for (const userId of [randomUUID(), blockedUser.id, disabledUser.id, manager.id, dpo.id]) {
      expect((await assign(manager, id, userId).expect(409)).body.code).toBe('ASSIGNEE_NOT_ELIGIBLE');
    }
    expect((await assign(manager, id, conflict.id).expect(409)).body.code).toBe('ASSIGNEE_BLOCKED');
    expect((await reportRow(t, id)).assigned_to_id).toBeNull();
    expect(await assignments(id)).toEqual([]);
  });

  it('denúncia encerrada: 409 REPORT_CLOSED ao atribuir ou retirar', async () => {
    for (const status of ['CONCLUDED', 'INVALID', 'ARCHIVED']) {
      const id = await caseReport(t, { status, assignedToId: analystA.id });
      expect((await assign(manager, id, analystB.id).expect(409)).body.code, status).toBe('REPORT_CLOSED');
      expect((await unassign(manager, id).expect(409)).body.code, status).toBe('REPORT_CLOSED');
      expect((await reportRow(t, id)).assigned_to_id).toBe(analystA.id);
    }
  });

  it('Analista e DPO: 403 em atribuir, retirar e listar elegíveis; validação sem eco', async () => {
    const id = await caseReport(t, { assignedToId: analystA.id });
    for (const who of [analystA, dpo]) {
      await assign(who, id, analystB.id).expect(403);
      await unassign(who, id).expect(403);
      await eligible(who, id).expect(403);
    }
    for (const body of [{ userId: 'XQZ' }, { userId: analystB.id, extra: 'XQZ' }, {}]) {
      const res = await request(t.app.getHttpServer())
        .put(`${ADMIN_REPORTS}/${id}/assignee`)
        .set('Cookie', manager.cookie)
        .send(body)
        .expect(400);
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
  });

  it('atribuição × desativação ao mesmo tempo: nunca inativa com denúncia aberta (20 vezes)', async () => {
    for (let round = 0; round < 20; round++) {
      const analyst = await session(t, Role.ANALYST);
      const id = await caseReport(t, { status: 'IN_TRIAGE' });
      const [assigned, disabled] = await Promise.all([
        assign(manager, id, analyst.id),
        setStatus(analyst.id, 'DISABLED'),
      ]);
      const [{ status }] = (await t.ds.query(`SELECT status::text FROM users WHERE id = $1`, [analyst.id])) as Array<{
        status: string;
      }>;
      const holder = (await reportRow(t, id)).assigned_to_id;
      expect(status === 'DISABLED' && holder === analyst.id, `rodada ${round}`).toBe(false);
      expect(
        [assigned.status, disabled.status].sort((a, b) => a - b),
        `rodada ${round}`,
      ).toEqual([200, 409]);
      if (assigned.status === 409) expect(assigned.body.code).toBe('ASSIGNEE_NOT_ELIGIBLE');
      if (disabled.status === 409) expect(disabled.body.code).toBe('USER_HAS_ASSIGNED_REPORTS');
    }
  });

  it('atribuição × retirada do perfil de Analista: nunca sem perfil com denúncia aberta (10 vezes)', async () => {
    for (let round = 0; round < 10; round++) {
      const analyst = await session(t, Role.ANALYST);
      const id = await caseReport(t);
      await Promise.all([
        assign(manager, id, analyst.id),
        request(t.app.getHttpServer())
          .put(`/api/admin/v1/users/${analyst.id}/roles`)
          .set('Cookie', admin.cookie)
          .send({ roles: ['DPO'] }),
      ]);
      const roles = (
        (await t.ds.query(`SELECT role::text FROM user_roles WHERE user_id = $1`, [analyst.id])) as Array<{
          role: string;
        }>
      ).map((r) => r.role);
      const holder = (await reportRow(t, id)).assigned_to_id;
      expect(holder === analyst.id && !roles.includes('ANALYST'), `rodada ${round}`).toBe(false);
    }
  });
});
