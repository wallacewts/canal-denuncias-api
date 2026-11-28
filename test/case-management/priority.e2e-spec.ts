import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import type { StaffSession } from '../users/support.js';
import { ADMIN_REPORTS, auditFor, caseReport, createCaseApp, reportRow, session, type CaseApp } from './support.js';

/** Prioridade (US4, CASE-04, research R2): só a Gestora, só em aberta, trilha com de/para, mesmo valor sem gravar. */
describe('PUT /api/admin/v1/reports/:id/priority (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let dpo: StaffSession;

  const put = (who: StaffSession, id: string, body: object) =>
    request(t.app.getHttpServer()).put(`${ADMIN_REPORTS}/${id}/priority`).set('Cookie', who.cookie).send(body);

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('definir, trocar e repetir: trilha só quando muda, com o valor anterior', async () => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    expect((await put(manager, id, { priority: 'HIGH' }).expect(200)).body).toMatchObject({ id, priority: 'HIGH' });
    await put(manager, id, { priority: 'HIGH' }).expect(200);
    expect((await put(manager, id, { priority: 'CRITICAL' }).expect(200)).body.priority).toBe('CRITICAL');
    expect((await reportRow(t, id)).priority).toBe('CRITICAL');
    const audits = await auditFor(t, id, ['REPORT_PRIORITY_CHANGED']);
    expect(audits.map((a) => a.metadata)).toEqual([{ to: 'HIGH' }, { from: 'HIGH', to: 'CRITICAL' }]);

    const filtered = await request(t.app.getHttpServer())
      .get(`${ADMIN_REPORTS}?priority=CRITICAL&limit=100`)
      .set('Cookie', manager.cookie)
      .expect(200);
    expect((filtered.body.items as Array<{ id: string }>).map((r) => r.id)).toContain(id);
  });

  it('400 fora do enum (sem eco), 409 REPORT_CLOSED em encerrada, 403 para Analista e DPO', async () => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    for (const body of [{ priority: 'XQZ' }, { priority: null }, {}, { priority: 'LOW', extra: 'XQZ' }]) {
      expect(JSON.stringify((await put(manager, id, body).expect(400)).body)).not.toContain('XQZ');
    }
    await put(analyst, id, { priority: 'LOW' }).expect(403);
    await put(dpo, id, { priority: 'LOW' }).expect(403);
    for (const status of ['CONCLUDED', 'INVALID', 'ARCHIVED']) {
      const closed = await caseReport(t, { status, priority: 'LOW' });
      expect((await put(manager, closed, { priority: 'HIGH' }).expect(409)).body.code, status).toBe('REPORT_CLOSED');
      expect((await reportRow(t, closed)).priority).toBe('LOW');
    }
    expect(await auditFor(t, id, ['REPORT_PRIORITY_CHANGED'])).toEqual([]);
  });
});
