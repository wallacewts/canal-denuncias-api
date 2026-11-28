import { reporterMessageRateLimitsFromEnv } from './reporter-message-rate-limits.js';

describe('Limite de envio do denunciante pelo ambiente (feature 012, T005, D90)', () => {
  it('converte janelas em milissegundos e usa o prefixo próprio', () => {
    const values: Record<string, number> = {
      REPORTER_MESSAGE_RATE_LIMIT_REPORT_LIMIT: 10,
      REPORTER_MESSAGE_RATE_LIMIT_REPORT_WINDOW_SECONDS: 900,
      REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_LIMIT: 120,
      REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: 60,
    };
    const limits = reporterMessageRateLimitsFromEnv({ get: ((k: string) => values[k]) as never });
    expect(limits).toEqual({
      prefix: 'reporter-messages',
      report: { limit: 10, ttlMs: 900_000 },
      global: { limit: 120, ttlMs: 60_000 },
    });
  });
});
