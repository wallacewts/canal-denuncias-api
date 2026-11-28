import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Role } from '../../src/common/enums/role.enum.js';
import { QUEUES } from '../../src/infra/queue/queue.module.js';
import { caseReport, session, type CaseApp } from '../case-management/support.js';
import { reporterToken, sendAsReporter } from '../messages/support.js';
import { assign, createNotificationsApp, mailbox, submitReport } from './support.js';

/** Fila fora do ar: envio, atribuição e mensagem respondem igual; a falha fica no log sem dados (FR-006). */
describe('notificações com a fila fora do ar (e2e)', () => {
  let t: CaseApp;

  beforeAll(async () => {
    t = await createNotificationsApp();
    // Fila que recusa todo enfileiramento, como o Redis fora do ar (SC-004, D110). O worker segue com a conexão real.
    const queue = t.app.get<Queue>(getQueueToken(QUEUES.notifications));
    vi.spyOn(queue, 'add').mockRejectedValue(new Error('Connection is closed. XQZ'));
  });

  afterAll(() => t?.close());

  const failures = () => t.logs.lines().filter((l) => l.msg === 'Falha ao enfileirar aviso por e-mail');
  const waitFailures = async (n: number) => {
    const start = Date.now();
    while (failures().length < n) {
      if (Date.now() - start > 5_000) throw new Error('falha não registrada');
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  it('as três operações respondem com sucesso e cada falha vai para o log sem dados', async () => {
    const manager = await session(t, Role.COMPLIANCE_MANAGER);
    const analyst = await session(t, Role.ANALYST);

    const res = await submitReport(t).expect(201);
    expect(res.body).toHaveProperty('protocol');
    await waitFailures(1);

    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    await assign(t, manager, id, analyst.id).expect(200);
    await waitFailures(2);

    await sendAsReporter(t, await reporterToken(t, id), { body: 'Mensagem com marcador XQZ' }).expect(201);
    await waitFailures(3);

    expect(failures().map((l) => l.event)).toEqual(['report.created', 'report.assigned', 'message.reporter-sent']);
    // Só os campos do ouvinte: o `req` é o contexto da requisição que já vai em todo log (o caminho administrativo tem o id).
    const logged = JSON.stringify(failures().map(({ req: _req, ...line }) => line));
    expect(logged).not.toContain('XQZ');
    expect(logged).not.toContain(id);
    expect(logged).not.toContain(res.body.protocol as string);
    expect(mailbox(t).sent).toHaveLength(0);
  });
});
