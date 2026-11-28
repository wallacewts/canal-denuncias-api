import { Logger } from '@nestjs/common';
import { InMemoryMailTransport } from './in-memory-mail.transport.js';
import { MailDeliveryError } from './mail-transport.js';
import { NotificationKind } from './notification-kind.js';
import { DEFAULT_BACKOFFICE_URL, NotificationsProcessor } from './notifications.processor.js';

const USER = '0190a6e2-7c1b-7d3e-9f00-1a2b3c4d5e6f';
const EMAIL = 'gestora.XQZ@exemplo.com.br';

function processor(row: { email: string; status: string } | undefined, transport = new InMemoryMailTransport()) {
  const ds = { query: vi.fn(async () => (row ? [row] : [])) };
  const digest = { run: vi.fn(async () => ({ enqueued: 0 })) };
  const config = { get: vi.fn(() => undefined) };
  const p = new NotificationsProcessor(ds as never, transport, digest as never, config as never);
  return { p, ds, transport, digest };
}

describe('NotificationsProcessor (D108, D111)', () => {
  it('envia à pessoa ativa, com o endereço lido do banco e o link padrão fora de produção', async () => {
    const { p, transport } = processor({ email: EMAIL, status: 'ACTIVE' });
    expect(await p.deliver({ kind: NotificationKind.NEW_REPORT, userId: USER })).toEqual({ sent: true });
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].to).toBe(EMAIL);
    expect(transport.sent[0].text).toContain(DEFAULT_BACKOFFICE_URL);
  });

  it.each([['BLOCKED'], ['DISABLED']])('pessoa %s não recebe', async (status) => {
    const { p, transport } = processor({ email: EMAIL, status });
    expect(await p.deliver({ kind: NotificationKind.NEW_REPORT, userId: USER })).toEqual({ sent: false });
    expect(transport.sent).toHaveLength(0);
  });

  it('pessoa inexistente não recebe e não é erro', async () => {
    const { p } = processor(undefined);
    expect(await p.deliver({ kind: NotificationKind.REPORT_ASSIGNED, userId: USER })).toEqual({ sent: false });
  });

  it('resumo leva as contagens do payload', async () => {
    const { p, transport } = processor({ email: EMAIL, status: 'ACTIVE' });
    await p.deliver({ kind: NotificationKind.SLA_DIGEST, userId: USER, overdue: 4, dueSoon: 1 });
    expect(transport.sent[0].text).toContain('Denúncias vencidas: 4');
  });

  it('falha de entrega é relançada só com o código, e o log não tem endereço', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const transport = new InMemoryMailTransport();
    transport.failNext(1, 'ECONNECTION');
    const { p } = processor({ email: EMAIL, status: 'ACTIVE' }, transport);
    const error = await p.deliver({ kind: NotificationKind.NEW_REPORT, userId: USER }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as Error).message).not.toContain('XQZ');
    expect(JSON.stringify(warn.mock.calls)).toContain('ECONNECTION');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('XQZ');
    warn.mockRestore();
  });

  it('erro desconhecido do transporte vira MailDeliveryError UNKNOWN', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const transport = { send: vi.fn(async () => Promise.reject(new Error(`recusado ${EMAIL}`))) };
    const { p } = processor({ email: EMAIL, status: 'ACTIVE' }, transport as never);
    const error = await p.deliver({ kind: NotificationKind.NEW_REPORT, userId: USER }).catch((e: unknown) => e);
    expect((error as MailDeliveryError).code).toBe('UNKNOWN');
    expect((error as Error).message).not.toContain('XQZ');
    vi.restoreAllMocks();
  });

  it('process despacha send, sla-digest e recusa job desconhecido', async () => {
    const { p, digest } = processor({ email: EMAIL, status: 'ACTIVE' });
    await expect(p.process({ name: 'send', data: { kind: 'NEW_REPORT', userId: USER } } as never)).resolves.toEqual({
      sent: true,
    });
    await p.process({ name: 'sla-digest', data: {} } as never);
    expect(digest.run).toHaveBeenCalled();
    await expect(p.process({ name: 'outro', data: {} } as never)).rejects.toThrow();
    await expect(p.process({ name: 'send', data: { kind: 'NEW_REPORT', userId: EMAIL } } as never)).rejects.toThrow();
  });
});
