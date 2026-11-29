import { Logger } from '@nestjs/common';
import { RetentionScheduler } from './retention.scheduler.js';

function scheduler(patterns: Record<string, string>, fail = false) {
  const queue = {
    upsertJobScheduler: vi.fn(async () => (fail ? Promise.reject(new Error('redis')) : {})),
    removeJobScheduler: vi.fn(async () => true),
  };
  const config = { get: vi.fn((name: string) => patterns[name]) };
  return { s: new RetentionScheduler(queue as never, config as never), queue };
}

const DEFAULTS = { RETENTION_PURGE_CRON: '0 3 * * *', RETENTION_CLEANUP_CRON: '30 3 * * *' };

describe('RetentionScheduler (D30, D114)', () => {
  it('agenda expurgo e limpeza pelo cron, no fuso de São Paulo, com payload vazio', async () => {
    const { s, queue } = scheduler(DEFAULTS);
    await s.register();
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'retention-purge',
      { pattern: '0 3 * * *', tz: 'America/Sao_Paulo' },
      { name: 'retention-purge', data: {} },
    );
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'retention-cleanup',
      { pattern: '30 3 * * *', tz: 'America/Sao_Paulo' },
      { name: 'retention-cleanup', data: {} },
    );
  });

  it('off remove só o agendamento desligado', async () => {
    const { s, queue } = scheduler({ ...DEFAULTS, RETENTION_PURGE_CRON: 'off' });
    await s.register();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith('retention-purge');
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(1);
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith('retention-cleanup', expect.anything(), expect.anything());
  });

  it('Redis fora: não lança, loga só o nome do erro', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { s } = scheduler(DEFAULTS, true);
    await expect(s.register()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    expect(JSON.stringify(error.mock.calls)).not.toContain('redis');
    error.mockRestore();
  });

  it('o bootstrap não espera o Redis', () => {
    const { s } = scheduler(DEFAULTS);
    expect(s.onApplicationBootstrap()).toBeUndefined();
  });
});
