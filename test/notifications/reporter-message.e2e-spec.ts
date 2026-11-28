import { Role } from '../../src/common/enums/role.enum.js';
import { blockReport } from '../support/factories.js';
import { caseReport, session, type CaseApp } from '../case-management/support.js';
import { reporterToken, sendAsReporter, sendAsStaff } from '../messages/support.js';
import type { Staff } from '../contract/auth/example/auth-helpers.js';
import type { StaffSession } from '../users/support.js';
import { createNotificationsApp, drain, expectNoReportData, mailsTo, person, waitForMails } from './support.js';

const BODY = 'Mensagem do denunciante com detalhe sigiloso XQZ';

/** US3 (MSG-05, FR-009): mensagem do denunciante avisa a responsável ou, sem ela, as Gestoras sem bloqueio. */
describe('aviso de mensagem do denunciante (e2e)', () => {
  let t: CaseApp;
  let analyst: StaffSession;
  let managerFree: Staff;
  let managerBlocked: Staff;

  beforeAll(async () => {
    t = await createNotificationsApp();
    analyst = await session(t, Role.ANALYST);
    managerFree = await person(t, [Role.COMPLIANCE_MANAGER]);
    managerBlocked = await person(t, [Role.COMPLIANCE_MANAGER]);
  });

  afterAll(() => t?.close());

  it('a responsável recebe, sem o texto; as Gestoras não', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await sendAsReporter(t, await reporterToken(t, id), { body: BODY }).expect(201);
    const [mail] = await waitForMails(t, analyst);
    expect(mail.subject).toBe('Canal de Denúncias: nova mensagem do denunciante');
    expectNoReportData(mail, [id, 'sigiloso']);
    await drain(t);
    expect(mailsTo(t, analyst)).toHaveLength(1);
    expect(mailsTo(t, managerFree)).toHaveLength(0);
  });

  it('sem responsável, as Gestoras ativas sem bloqueio na denúncia recebem', async () => {
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    await blockReport(t.ds, id, managerBlocked.id);
    const before = mailsTo(t, managerFree).length;
    await sendAsReporter(t, await reporterToken(t, id), { body: BODY }).expect(201);
    await waitForMails(t, managerFree, before + 1);
    await drain(t);
    expect(mailsTo(t, managerBlocked)).toHaveLength(0);
  });

  it('mensagem da equipe não avisa ninguém', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const before = mailbox(t);
    await sendAsStaff(t, analyst, id, { body: 'Resposta da equipe' }).expect(201);
    await drain(t);
    expect(mailbox(t)).toBe(before);
  });

  const mailbox = (app: CaseApp) => mailsTo(app, analyst).length + mailsTo(app, managerFree).length;
});
