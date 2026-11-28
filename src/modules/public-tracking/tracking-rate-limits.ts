import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';

/** Números do limite de tentativas da abertura do acompanhamento (feature 010, D76), vindos do ambiente. */
export interface TrackingRateLimits {
  /** Prefixo das chaves no Redis (isola instalações e suítes de teste). */
  prefix: string;
  protocol: { limit: number; ttlMs: number };
  global: { limit: number; ttlMs: number };
}

export const TRACKING_RATE_LIMITS = Symbol('TRACKING_RATE_LIMITS');

export function trackingRateLimitsFromEnv(config: Pick<ConfigService<Env, true>, 'get'>): TrackingRateLimits {
  return {
    prefix: 'tracking',
    protocol: {
      limit: config.get('TRACKING_RATE_LIMIT_PROTOCOL_LIMIT', { infer: true }),
      ttlMs: config.get('TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS', { infer: true }) * 1000,
    },
    global: {
      limit: config.get('TRACKING_RATE_LIMIT_GLOBAL_LIMIT', { infer: true }),
      ttlMs: config.get('TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS', { infer: true }) * 1000,
    },
  };
}
