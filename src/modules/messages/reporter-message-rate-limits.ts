import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';

/** Números do limite de envio de mensagens do denunciante (feature 012, D90), vindos do ambiente. */
export interface ReporterMessageRateLimits {
  /** Prefixo das chaves no Redis (isola instalações e suítes de teste). */
  prefix: string;
  report: { limit: number; ttlMs: number };
  global: { limit: number; ttlMs: number };
}

export const REPORTER_MESSAGE_RATE_LIMITS = Symbol('REPORTER_MESSAGE_RATE_LIMITS');

export function reporterMessageRateLimitsFromEnv(
  config: Pick<ConfigService<Env, true>, 'get'>,
): ReporterMessageRateLimits {
  return {
    prefix: 'reporter-messages',
    report: {
      limit: config.get('REPORTER_MESSAGE_RATE_LIMIT_REPORT_LIMIT', { infer: true }),
      ttlMs: config.get('REPORTER_MESSAGE_RATE_LIMIT_REPORT_WINDOW_SECONDS', { infer: true }) * 1000,
    },
    global: {
      limit: config.get('REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_LIMIT', { infer: true }),
      ttlMs: config.get('REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_WINDOW_SECONDS', { infer: true }) * 1000,
    },
  };
}
