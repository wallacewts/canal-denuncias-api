import { Role } from '../../src/common/enums/role.enum.js';
import { SlaDigestService } from '../../src/modules/notifications/sla-digest.service.js';
import { blockReport, createBareReport } from '../support/factories.js';
import { HOUR, type CaseApp } from '../case-management/support.js';
import type { Staff } from '../contract/auth/example/auth-helpers.js';
import { createNotificationsApp, drain, mailsTo, person, waitForMails } from './support.js';

const NOW = new Date('2026-12-01T11:00:00.000Z'); // 08:00 em São Paulo

/** US4 (NOT-03, FR-010, SC-005): resumo diário por alcance, só números, uma vez por pessoa e dia. */
describe('resumo diário de prazos (e2e)', () => {
  let t: CaseApp;
  let analystA: Staff;
  let analystB: Staff;
  let manager: Staff;
  let managerAnalyst: Staff;
  let dpo: Staff;
  let idle: Staff;

  const report = (assignedToId: string | null, dueAt: Date | null, status = 'UNDER_INVESTIGATION') =>
    createBareReport(t.ds, { assignedToId, dueAt, status });

  beforeAll(async () => {
    t = await createNotificationsApp();
    // Banco só desta suíte: as contagens da Gestora são exatas.
    analystA = await person(t, [Role.ANALYST]);
    analystB = await person(t, [Role.ANALYST]);
    manager = await person(t, [Role.COMPLIANCE_MANAGER]);
    managerAnalyst = await person(t, [Role.COMPLIANCE_MANAGER, Role.ANALYST]);
    dpo = await person(t, [Role.DPO]);
    idle = await person(t, [Role.ANALYST]);

    await report(analystA.id, new Date(NOW.getTime() - 2 * HOUR)); // vencida
    await report(analystA.id, new Date(NOW.getTime() - 30 * HOUR)); // vencida
    await report(analystA.id, new Date(NOW.getTime() + 5 * HOUR)); // vence em 24 h
    await report(analystA.id, new Date(NOW.getTime() + 30 * HOUR)); // depois
    await report(analystA.id, null, 'AWAITING_REPORTER'); // prazo suspenso
    const blocked = await report(analystB.id, new Date(NOW.getTime() - HOUR)); // vencida, Gestora bloqueada
    await blockReport(t.ds, blocked.id, manager.id);
    await report(null, new Date(NOW.getTime() + 23 * HOUR)); // sem responsável, vence em 24 h
  });

  afterAll(() => t?.close());

  it('cada pessoa recebe só as contagens do seu alcance; zero e zero e DPO não recebem', async () => {
    expect(await t.app.get(SlaDigestService).run(NOW)).toEqual({ enqueued: 4 });
    const text = async (who: Staff) => (await waitForMails(t, who))[0].text;
    expect(await text(analystA)).toMatch(/vencidas: 2\n.*24 horas: 1/);
    expect(await text(analystB)).toMatch(/vencidas: 1\n.*24 horas: 0/);
    // Gestora: todas menos a bloqueada (2 vencidas da A; a da A em 5 h e a sem responsável em 23 h).
    expect(await text(manager)).toMatch(/vencidas: 2\n.*24 horas: 2/);
    // Gestora que também é Analista: um só e-mail, com o alcance maior.
    expect(await text(managerAnalyst)).toMatch(/vencidas: 3\n.*24 horas: 2/);
    await drain(t);
    expect(mailsTo(t, managerAnalyst)).toHaveLength(1);
    expect(mailsTo(t, idle)).toHaveLength(0);
    expect(mailsTo(t, dpo)).toHaveLength(0);
  });

  it('rodar de novo no mesmo dia não duplica', async () => {
    await t.app.get(SlaDigestService).run(new Date(NOW.getTime() + HOUR));
    await drain(t);
    for (const who of [analystA, analystB, manager, managerAnalyst]) expect(mailsTo(t, who)).toHaveLength(1);
  });

  it('pessoa bloqueada não entra no resumo', async () => {
    await t.ds.query(`UPDATE users SET status = 'BLOCKED' WHERE id = $1`, [analystB.id]);
    const next = new Date(NOW.getTime() + 24 * HOUR);
    const { enqueued } = await t.app.get(SlaDigestService).run(next);
    await drain(t);
    expect(enqueued).toBe(3);
    expect(mailsTo(t, analystB)).toHaveLength(1);
  });
});
