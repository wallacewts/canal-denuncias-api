import { Logger } from '@nestjs/common';
import { ENQUEUE_TIMEOUT_MS, NotificationsListener } from './notifications.listener.js';

const REPORT = '0190a6e2-7c1b-7d3e-9f00-000000000001';
const MESSAGE = '0190a6e2-7c1b-7d3e-9f00-000000000002';
const A = '0190a6e2-7c1b-7d3e-9f00-00000000000a';
const B = '0190a6e2-7c1b-7d3e-9f00-00000000000b';

function listener(add: (...args: unknown[]) => Promise<unknown>, users = [A, B]) {
  const queue = { add: vi.fn(add) };
  const recipients = {
    withRole: vi.fn(async () => users),
    activeUser: vi.fn(async (id: string, except?: string) => (id === except ? [] : [id])),
    forReporterMessage: vi.fn(async () => users),
  };
  return { l: new NotificationsListener(queue as never, recipients as never), queue, recipients };
}

describe('NotificationsListener (D109, D110)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('nova denúncia: um job por Gestora, com jobId por evento e pessoa', async () => {
    const { l, queue, recipients } = listener(async () => ({}));
    await l.onReportCreated({ reportId: REPORT });
    expect(recipients.withRole).toHaveBeenCalledWith('COMPLIANCE_MANAGER', REPORT);
    expect(queue.add.mock.calls).toEqual([
      ['send', { kind: 'NEW_REPORT', userId: A }, { jobId: `notify.NEW_REPORT.${REPORT}.${A}` }],
      ['send', { kind: 'NEW_REPORT', userId: B }, { jobId: `notify.NEW_REPORT.${REPORT}.${B}` }],
    ]);
  });

  it('atribuição a si mesma não avisa', async () => {
    const { l, queue } = listener(async () => ({}));
    await l.onReportAssigned({ reportId: REPORT, assignmentId: MESSAGE, assigneeId: A, assignedById: A });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('pedido de revelação exclui quem pediu; decisão vai a quem pediu', async () => {
    const { l, queue, recipients } = listener(async () => ({}));
    await l.onRevealRequested({ reportId: REPORT, requestId: MESSAGE, requestedById: B });
    expect(recipients.withRole).toHaveBeenCalledWith('DPO', REPORT, B);
    queue.add.mockClear();
    await l.onRevealDecided({ reportId: REPORT, requestId: MESSAGE, requestedById: B, decidedById: A });
    expect(queue.add.mock.calls).toEqual([
      [
        'send',
        { kind: 'IDENTITY_REVEAL_DECIDED', userId: B },
        { jobId: `notify.IDENTITY_REVEAL_DECIDED.${MESSAGE}.${B}` },
      ],
    ]);
  });

  it('fila que rejeita: não lança, tenta as outras pessoas e loga sem dados', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    let calls = 0;
    const { l, queue } = listener(async () => {
      calls++;
      if (calls === 1) throw new Error(`redis fora ${REPORT} XQZ`);
      return {};
    });
    await expect(l.onReporterMessage({ reportId: REPORT, messageId: MESSAGE })).resolves.toBeUndefined();
    expect(queue.add).toHaveBeenCalledTimes(2);
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain('message.reporter-sent');
    expect(logged).not.toContain(REPORT);
    expect(logged).not.toContain('XQZ');
  });

  it('fila que não responde: desiste no teto e loga', async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { l } = listener(() => new Promise(() => undefined), [A]);
    const done = l.onReportCreated({ reportId: REPORT });
    await vi.advanceTimersByTimeAsync(ENQUEUE_TIMEOUT_MS + 1);
    await expect(done).resolves.toBeUndefined();
    expect(JSON.stringify(error.mock.calls)).toContain('EnqueueTimeoutError');
  });

  it('erro na consulta dos destinatários também vai para o log', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { l, recipients } = listener(async () => ({}));
    recipients.withRole.mockRejectedValueOnce(new Error('consulta'));
    await l.onReportCreated({ reportId: REPORT });
    expect(error).toHaveBeenCalledTimes(1);
  });
});
