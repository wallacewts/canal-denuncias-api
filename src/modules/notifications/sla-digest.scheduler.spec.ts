import { Logger } from '@nestjs/common';
import { SLA_DIGEST_SCHEDULER_ID, SlaDigestScheduler } from './sla-digest.scheduler.js';

function scheduler(pattern: string, fail = false) {
  const queue = {
    upsertJobScheduler: vi.fn(async () => (fail ? Promise.reject(new Error('redis')) : {})),
    removeJobScheduler: vi.fn(async () => true),
  };
  const config = { get: vi.fn(() => pattern) };
  return { s: new SlaDigestScheduler(queue as never, config as never), queue };
}

describe('SlaDigestScheduler (D30, D112)', () => {
  it('agenda pelo cron no fuso de São Paulo, com o job sla-digest', async () => {
    const { s, queue } = scheduler('0 8 * * *');
    await s.register();
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      SLA_DIGEST_SCHEDULER_ID,
      { pattern: '0 8 * * *', tz: 'America/Sao_Paulo' },
      { name: 'sla-digest', data: {} },
    );
  });

  it('off remove o agendamento', async () => {
    const { s, queue } = scheduler('off');
    await s.register();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith(SLA_DIGEST_SCHEDULER_ID);
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
  });

  it('Redis fora: não lança, loga', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { s } = scheduler('0 8 * * *', true);
    await expect(s.register()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('o bootstrap não espera o Redis', () => {
    const { s } = scheduler('0 8 * * *');
    expect(s.onApplicationBootstrap()).toBeUndefined();
  });
});
