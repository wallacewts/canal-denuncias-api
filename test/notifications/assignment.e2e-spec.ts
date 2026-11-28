import { Role } from '../../src/common/enums/role.enum.js';
import { caseReport, session, type CaseApp } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import {
  assign,
  createNotificationsApp,
  drain,
  expectNoReportData,
  mailsTo,
  unassign,
  waitForMails,
} from './support.js';

/** US2 (NOT-02, FR-008): atribuição avisa a Analista; a própria ação, a repetição e a remoção não avisam. */
describe('aviso de atribuição (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analystA: StaffSession;
  let analystB: StaffSession;

  beforeAll(async () => {
    t = await createNotificationsApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analystA = await session(t, Role.ANALYST);
    analystB = await session(t, Role.ANALYST);
  });

  afterAll(() => t?.close());

  it('a Analista atribuída recebe; reatribuir avisa a nova; repetir e remover não avisam', async () => {
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    await assign(t, manager, id, analystA.id).expect(200);
    const [mail] = await waitForMails(t, analystA);
    expect(mail.subject).toBe('Canal de Denúncias: denúncia atribuída a você');
    expectNoReportData(mail, [id]);

    await assign(t, manager, id, analystA.id).expect(200);
    await assign(t, manager, id, analystB.id).expect(200);
    await waitForMails(t, analystB);
    await unassign(t, manager, id).expect(200);
    await drain(t);
    expect(mailsTo(t, analystA)).toHaveLength(1);
    expect(mailsTo(t, analystB)).toHaveLength(1);
    expect(mailsTo(t, manager)).toHaveLength(0);
  });

  it('quem se atribui não recebe aviso da própria ação', async () => {
    const both = await session(t, Role.COMPLIANCE_MANAGER, Role.ANALYST);
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    await assign(t, both, id, both.id).expect(200);
    await drain(t);
    expect(mailsTo(t, both)).toHaveLength(0);
  });

  it('bloqueada entre o evento e o envio não recebe', async () => {
    const analyst = await session(t, Role.ANALYST);
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    const queue = t.app.get((await import('@nestjs/bullmq')).getQueueToken('notifications'));
    await queue.pause();
    try {
      await assign(t, manager, id, analyst.id).expect(200);
      await new Promise((r) => setTimeout(r, 300));
      await t.ds.query(`UPDATE users SET status = 'BLOCKED' WHERE id = $1`, [analyst.id]);
    } finally {
      await queue.resume();
    }
    await drain(t);
    expect(mailsTo(t, analyst)).toHaveLength(0);
  });
});
