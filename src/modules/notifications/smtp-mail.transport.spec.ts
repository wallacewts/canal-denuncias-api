import { MailDeliveryError } from './mail-transport.js';
import { SmtpMailTransport, type SmtpSettings } from './smtp-mail.transport.js';
import { InMemoryMailTransport } from './in-memory-mail.transport.js';

const SETTINGS: SmtpSettings = {
  host: 'smtp.exemplo.com.br',
  port: 587,
  secure: false,
  requireTLS: true,
  user: 'canal',
  password: 'segredo-XQZ',
  from: 'canal-denuncias@exemplo.com.br',
};
const MAIL = { to: 'analista.XQZ@exemplo.com.br', subject: 'Canal de Denúncias: teste', text: 'corpo' };

function fakeFactory(sendMail: (msg: unknown) => Promise<unknown>) {
  const close = vi.fn();
  const factory = vi.fn(() => ({ sendMail: vi.fn(sendMail), close }));
  return { factory, close };
}

describe('SmtpMailTransport (D108)', () => {
  it('cria o transporte com opções fixas de segurança e tempos limitados', () => {
    const { factory } = fakeFactory(async () => ({}));
    new SmtpMailTransport(SETTINGS, factory as never);
    expect(factory).toHaveBeenCalledWith(
      expect.objectContaining({
        host: SETTINGS.host,
        port: 587,
        secure: false,
        requireTLS: true,
        auth: { user: 'canal', pass: 'segredo-XQZ' },
        disableFileAccess: true,
        disableUrlAccess: true,
        logger: false,
        debug: false,
        connectionTimeout: expect.any(Number),
        greetingTimeout: expect.any(Number),
        socketTimeout: expect.any(Number),
      }),
    );
  });

  it('sem usuário, não autentica', () => {
    const { factory } = fakeFactory(async () => ({}));
    new SmtpMailTransport({ ...SETTINGS, user: undefined, password: undefined }, factory as never);
    expect((factory.mock.calls[0] as unknown[])[0]).not.toHaveProperty('auth');
  });

  it('envia texto puro com o remetente configurado', async () => {
    const sent: unknown[] = [];
    const { factory } = fakeFactory(async (msg) => sent.push(msg));
    await new SmtpMailTransport(SETTINGS, factory as never).send(MAIL);
    expect(sent).toEqual([{ from: SETTINGS.from, ...MAIL }]);
  });

  it('erro do servidor vira MailDeliveryError só com o código, sem endereço nem resposta', async () => {
    const { factory } = fakeFactory(async () => {
      throw Object.assign(new Error(`550 5.1.1 <${MAIL.to}>: Recipient address rejected`), {
        code: 'EENVELOPE',
        response: `550 5.1.1 <${MAIL.to}>`,
      });
    });
    const error = await new SmtpMailTransport(SETTINGS, factory as never).send(MAIL).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as MailDeliveryError).code).toBe('EENVELOPE');
    const dump = JSON.stringify({ ...(error as object), message: (error as Error).message, stack: undefined });
    expect(dump).not.toContain('XQZ');
    expect(dump).not.toContain('exemplo');
  });

  it('código fora do formato vira UNKNOWN', async () => {
    const { factory } = fakeFactory(async () => {
      throw Object.assign(new Error('x'), { code: 'analista@XQZ' });
    });
    const error = await new SmtpMailTransport(SETTINGS, factory as never).send(MAIL).catch((e: unknown) => e);
    expect((error as MailDeliveryError).code).toBe('UNKNOWN');
  });

  it('fecha o transporte no desligamento', () => {
    const { factory, close } = fakeFactory(async () => ({}));
    new SmtpMailTransport(SETTINGS, factory as never).onApplicationShutdown();
    expect(close).toHaveBeenCalled();
  });
});

describe('InMemoryMailTransport', () => {
  it('guarda as mensagens e limpa', async () => {
    const box = new InMemoryMailTransport();
    await box.send(MAIL);
    expect(box.sent).toEqual([MAIL]);
    box.clear();
    expect(box.sent).toEqual([]);
  });

  it('simula falha nas próximas N entregas', async () => {
    const box = new InMemoryMailTransport();
    box.failNext(1, 'ECONNECTION');
    await expect(box.send(MAIL)).rejects.toMatchObject({ code: 'ECONNECTION' });
    await box.send(MAIL);
    expect(box.sent).toHaveLength(1);
  });
});
