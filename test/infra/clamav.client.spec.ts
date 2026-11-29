import { AntivirusUnavailableError, ClamavClient } from '../../src/infra/antivirus/clamav.client.js';
import { EICAR, startFakeClamd, type FakeClamd } from '../support/fake-clamd.js';

describe('Cliente do clamd (feature 013, FR-005, D96)', () => {
  let clamd: FakeClamd;

  beforeEach(async () => {
    clamd = await startFakeClamd();
  });

  afterEach(async () => {
    await clamd.close();
  });

  const client = (timeoutMs = 2000) => new ClamavClient({ host: '127.0.0.1', port: clamd.port, timeoutMs });

  it('arquivo limpo → CLEAN; o servidor recebe exatamente os bytes, em blocos', async () => {
    const payload = Buffer.alloc(200_000, 7);
    expect(await client().scan(payload)).toBe('CLEAN');
    expect(clamd.scans).toBe(1);
    expect(clamd.lastPayload?.equals(payload)).toBe(true);
  });

  it('EICAR → INFECTED, sem expor a assinatura', async () => {
    const result = await client().scan(Buffer.concat([Buffer.from('antes '), EICAR, Buffer.from(' depois')]));
    expect(result).toBe('INFECTED');
  });

  it('sem guardar o arquivo (keepPayload: false, teste de memória da 017): acha a EICAR partida entre blocos', async () => {
    const lean = await startFakeClamd('scan', { keepPayload: false });
    try {
      const at = 64 * 1024 - 10;
      const infected = Buffer.concat([Buffer.alloc(at, 1), EICAR, Buffer.alloc(1000, 2)]);
      const scan = (content: Buffer) =>
        new ClamavClient({ host: '127.0.0.1', port: lean.port, timeoutMs: 2000 }).scan(content);
      expect(await scan(infected)).toBe('INFECTED');
      expect(await scan(Buffer.alloc(200_000, 7))).toBe('CLEAN');
      expect(lean.scans).toBe(2);
      expect(lean.lastPayload).toBeNull();
    } finally {
      await lean.close();
    }
  });

  it.each(['silent', 'close', 'error', 'garbage'] as const)('modo %s → AntivirusUnavailableError', async (mode) => {
    clamd.mode = mode;
    await expect(client(300).scan(Buffer.from('conteúdo XQZ'))).rejects.toBeInstanceOf(AntivirusUnavailableError);
  });

  it('conexão recusada → AntivirusUnavailableError, com mensagem fixa', async () => {
    const port = clamd.port;
    await clamd.close();
    clamd = await startFakeClamd();
    const error = await new ClamavClient({ host: '127.0.0.1', port, timeoutMs: 500 })
      .scan(Buffer.from('XQZ'))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AntivirusUnavailableError);
    expect(String((error as Error).message)).not.toContain('XQZ');
  });
});
