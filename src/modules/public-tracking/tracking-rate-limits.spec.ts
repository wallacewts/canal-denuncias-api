import { trackingRateLimitsFromEnv } from './tracking-rate-limits.js';

describe('trackingRateLimitsFromEnv (feature 010, D76)', () => {
  it('converte as janelas de segundos para milissegundos, com o prefixo do acompanhamento', () => {
    const env: Record<string, number> = {
      TRACKING_RATE_LIMIT_PROTOCOL_LIMIT: 10,
      TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS: 900,
      TRACKING_RATE_LIMIT_GLOBAL_LIMIT: 60,
      TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: 60,
    };
    expect(trackingRateLimitsFromEnv({ get: (name: string) => env[name] } as never)).toEqual({
      prefix: 'tracking',
      protocol: { limit: 10, ttlMs: 900_000 },
      global: { limit: 60, ttlMs: 60_000 },
    });
  });
});
