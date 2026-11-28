import { reporterAttachmentRateLimitsFromEnv } from './reporter-attachment-rate-limits.js';

describe('Limite de envio de anexos do denunciante (feature 013, D97)', () => {
  it('lê os números do ambiente, com janelas em milissegundos e prefixo próprio', () => {
    const values: Record<string, number> = {
      REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_LIMIT: 10,
      REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_WINDOW_SECONDS: 900,
      REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_LIMIT: 30,
      REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: 60,
    };
    const limits = reporterAttachmentRateLimitsFromEnv({ get: ((key: string) => values[key]) as never });
    expect(limits).toEqual({
      prefix: 'reporter-attachments',
      report: { limit: 10, ttlMs: 900_000 },
      global: { limit: 30, ttlMs: 60_000 },
    });
  });
});
