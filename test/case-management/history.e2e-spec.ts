import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import type { StaffSession } from '../users/support.js';
import {
  ADMIN_REPORTS,
  auditFor,
  caseReport,
  createCaseApp,
  HOUR,
  session,
  teamMessage,
  transition,
  type CaseApp,
} from './support.js';
import { markShredded } from '../support/factories.js';

interface Event {
  type: string;
  at: string;
  actor: { type: string; user?: { id: string; name: string } };
  [key: string]: unknown;
}

/**
 * Linha do tempo do caso (US6, CASE-07, research R8, D86): status com justificativa decifrada, atribuições e retiradas,
 * bloqueios e desbloqueios, em ordem, com autor e instante exato; sem o motivo do bloqueio; REPORT_VIEWED antes da
 * resposta.
 */
describe('GET /api/admin/v1/reports/:id/history (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analystA: StaffSession;
  let analystB: StaffSession;
  let dpo: StaffSession;

  const http = () => request(t.app.getHttpServer());
  const history = (who: StaffSession, id: string) =>
    http().get(`${ADMIN_REPORTS}/${id}/history`).set('Cookie', who.cookie);
  const step = () => t.reportsClock.advance(HOUR);

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analystA = await session(t, Role.ANALYST);
    analystB = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('caso completo: todos os eventos em ordem, com autores, instantes e justificativas', async () => {
    const id = await caseReport(t);
    const assign = (userId: string) =>
      http().put(`${ADMIN_REPORTS}/${id}/assignee`).set('Cookie', manager.cookie).send({ userId }).expect(200);

    step();
    await transition(t, manager, id, { to: 'IN_TRIAGE', justification: 'Triagem iniciada' }).expect(200);
    step();
    await assign(analystA.id);
    step();
    await assign(analystB.id);
    step();
    await http()
      .post(`${ADMIN_REPORTS}/${id}/access-blocks`)
      .set('Cookie', manager.cookie)
      .send({ userId: analystB.id, reason: 'Motivo que não aparece XQZ' })
      .expect(201);
    step();
    await http()
      .delete(`${ADMIN_REPORTS}/${id}/access-blocks/${analystB.id}`)
      .set('Cookie', manager.cookie)
      .expect(200);
    step();
    await assign(analystA.id);
    step();
    await transition(t, manager, id, { to: 'UNDER_INVESTIGATION' }).expect(200);
    step();
    await teamMessage(t, id, analystA.id);
    await transition(t, analystA, id, { to: 'AWAITING_REPORTER' }).expect(200);
    step();
    await transition(t, analystA, id, { to: 'UNDER_INVESTIGATION' }).expect(200);
    step();
    await transition(t, analystA, id, {
      to: 'CONCLUDED',
      outcome: 'SUBSTANTIATED',
      justification: 'Vazamento confirmado',
    }).expect(200);
    step();
    await transition(t, manager, id, { to: 'ARCHIVED' }).expect(200);
    step();
    await http().post(`${ADMIN_REPORTS}/${id}/access-blocks/me`).set('Cookie', dpo.cookie).send({}).expect(204);

    const res = await history(manager, id).expect(200);
    expect(Object.keys(res.body)).toEqual(['items']);
    const items = res.body.items as Event[];
    const summary = items.map((e) => {
      const who = e.actor.user?.id;
      const actor = who === manager.id ? 'M' : who === analystA.id ? 'A' : who === dpo.id ? 'D' : e.actor.type;
      const target = (e.user as { id: string } | undefined)?.id;
      const user = target === analystA.id ? 'A' : target === analystB.id ? 'B' : target === dpo.id ? 'D' : undefined;
      return e.type === 'STATUS_CHANGED' ? [e.type, actor, e.from, e.to] : [e.type, actor, user];
    });
    expect(summary).toEqual([
      ['STATUS_CHANGED', 'M', 'RECEIVED', 'IN_TRIAGE'],
      ['ASSIGNED', 'M', 'A'],
      ['UNASSIGNED', 'M', 'A'],
      ['ASSIGNED', 'M', 'B'],
      ['UNASSIGNED', 'M', 'B'],
      ['ACCESS_BLOCKED', 'M', 'B'],
      ['ACCESS_UNBLOCKED', 'M', 'B'],
      ['ASSIGNED', 'M', 'A'],
      ['STATUS_CHANGED', 'M', 'IN_TRIAGE', 'UNDER_INVESTIGATION'],
      ['STATUS_CHANGED', 'A', 'UNDER_INVESTIGATION', 'AWAITING_REPORTER'],
      ['STATUS_CHANGED', 'A', 'AWAITING_REPORTER', 'UNDER_INVESTIGATION'],
      ['STATUS_CHANGED', 'A', 'UNDER_INVESTIGATION', 'CONCLUDED'],
      ['STATUS_CHANGED', 'M', 'CONCLUDED', 'ARCHIVED'],
      ['ACCESS_BLOCKED', 'D', 'D'],
    ]);
    const at = items.map((e) => Date.parse(e.at));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(items[0]).toMatchObject({ justification: 'Triagem iniciada', outcome: null });
    expect(items[8]).toMatchObject({ justification: null });
    expect(items[11]).toMatchObject({ outcome: 'SUBSTANTIATED', justification: 'Vazamento confirmado' });
    expect(items[5]).toMatchObject({ self: false });
    expect(items[13]).toMatchObject({ self: true });
    expect(items[0].actor).toEqual({ type: 'STAFF', user: { id: manager.id, name: expect.any(String) } });
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(JSON.stringify(res.body)).not.toContain('reason');

    const viewed = await auditFor(t, id, ['REPORT_VIEWED']);
    expect(viewed).toHaveLength(1);
    expect(viewed[0]).toMatchObject({ actor_user_id: manager.id, metadata: null });
  });

  it('ator denunciante e sistema aparecem sem dado de pessoa', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analystA.id });
    await t.ds.query(
      `INSERT INTO report_status_history (report_id, from_status, to_status, actor_type, created_at)
       VALUES ($1, NULL, 'RECEIVED', 'REPORTER', now() - interval '2 days'),
              ($1, 'RECEIVED', 'IN_TRIAGE', 'SYSTEM', now() - interval '1 day')`,
      [id],
    );
    const items = (await history(analystA, id).expect(200)).body.items as Event[];
    expect(items.filter((e) => e.type === 'STATUS_CHANGED').map((e) => [e.actor, e.from, e.to])).toEqual([
      [{ type: 'REPORTER' }, null, 'RECEIVED'],
      [{ type: 'SYSTEM' }, 'RECEIVED', 'IN_TRIAGE'],
    ]);
  });

  it('DPO lê; fora do escopo e inexistente: 404; expurgada: 410', async () => {
    const id = await caseReport(t, { assignedToId: analystA.id });
    await history(dpo, id).expect(200);
    await history(analystB, id).expect(404);
    await history(manager, randomUUID()).expect(404);
    await markShredded(t.ds, id);
    expect((await history(manager, id).expect(410)).body.code).toBe('REPORT_SHREDDED');
  });
});
