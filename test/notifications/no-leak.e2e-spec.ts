import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Role } from '../../src/common/enums/role.enum.js';
import { QUEUES } from '../../src/infra/queue/queue.module.js';
import { session, type CaseApp } from '../case-management/support.js';
import { reporterToken, sendAsReporter } from '../messages/support.js';
import {
  assign,
  createNotificationsApp,
  drain,
  expectNoReportData,
  mailbox,
  submitReport,
  SUBMISSION,
  waitForMails,
} from './support.js';

/**
 * Não vazamento (FR-002, FR-004, FR-012, SC-001): relato, mensagem e categoria marcados; nada deles, do protocolo, dos ids
 * ou dos endereços na caixa, nos logs ou nos dados dos jobs guardados no Redis.
 */
describe('notificações não vazam dados (e2e)', () => {
  let t: CaseApp;

  beforeAll(async () => {
    t = await createNotificationsApp();
  });

  afterAll(() => t?.close());

  it('caixa, log e jobs sem conteúdo da denúncia nem endereço', async () => {
    const manager = await session(t, Role.COMPLIANCE_MANAGER);
    const analyst = await session(t, Role.ANALYST);
    const res = await submitReport(t, { ...SUBMISSION, location: 'Filial XQZ Norte', howKnown: 'Soube XQZ' }).expect(
      201,
    );
    const protocol = res.body.protocol as string;
    const [{ id, category }] = (await t.ds.query(
      `SELECT r.id::text AS id, c.name AS category FROM reports r JOIN categories c ON c.id = r.category_id
        WHERE r.protocol = $1`,
      [protocol],
    )) as Array<{ id: string; category: string }>;
    await waitForMails(t, manager);
    await assign(t, manager, id, analyst.id).expect(200);
    await waitForMails(t, analyst);
    await sendAsReporter(t, await reporterToken(t, id), { body: 'Texto da mensagem XQZ' }).expect(201);
    await waitForMails(t, analyst, 2);
    await drain(t);

    for (const mail of mailbox(t).sent)
      expectNoReportData(mail, [protocol, id, category, 'Filial', 'Texto da mensagem']);

    const logs = t.logs.text();
    for (const value of [protocol, 'XQZ', manager.email, analyst.email]) expect(logs).not.toContain(value);

    const queue = t.app.get<Queue>(getQueueToken(QUEUES.notifications));
    const jobs = await queue.getJobs(['completed', 'failed', 'waiting', 'delayed']);
    expect(jobs.length).toBeGreaterThanOrEqual(3);
    for (const job of jobs) {
      const stored = JSON.stringify({ data: job.data, name: job.name, failed: job.failedReason });
      for (const value of [protocol, 'XQZ', category, manager.email, analyst.email])
        expect(stored).not.toContain(value);
      expect(Object.keys(job.data as object).sort()).toEqual(expect.arrayContaining(['kind', 'userId']));
    }
  });
});
