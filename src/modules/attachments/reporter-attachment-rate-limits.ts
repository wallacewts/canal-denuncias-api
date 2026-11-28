import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';

/** Números do limite de envio de anexos do denunciante (feature 013, D97), vindos do ambiente. */
export interface ReporterAttachmentRateLimits {
  /** Prefixo das chaves no Redis (isola instalações e suítes de teste). */
  prefix: string;
  report: { limit: number; ttlMs: number };
  global: { limit: number; ttlMs: number };
}

export const REPORTER_ATTACHMENT_RATE_LIMITS = Symbol('REPORTER_ATTACHMENT_RATE_LIMITS');

export function reporterAttachmentRateLimitsFromEnv(
  config: Pick<ConfigService<Env, true>, 'get'>,
): ReporterAttachmentRateLimits {
  return {
    prefix: 'reporter-attachments',
    report: {
      limit: config.get('REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_LIMIT', { infer: true }),
      ttlMs: config.get('REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_WINDOW_SECONDS', { infer: true }) * 1000,
    },
    global: {
      limit: config.get('REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_LIMIT', { infer: true }),
      ttlMs: config.get('REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS', { infer: true }) * 1000,
    },
  };
}
