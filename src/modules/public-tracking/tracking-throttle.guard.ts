import { type CanActivate, type ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DomainError } from '../../common/http/domain-error.js';
import { HMAC_KEYS, hmacHex, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { RedisThrottlerStorage } from '../../infra/throttle/redis-throttler.storage.js';
import { canonicalProtocol } from '../reports/protocol.js';
import { trackingUnavailable } from './reporter-sessions.js';
import { TRACKING_RATE_LIMITS, type TrackingRateLimits } from './tracking-rate-limits.js';
import { TRACKING_REDIS, type TrackingRedisClient } from './tracking-redis.js';

/**
 * Chave do contador por protocolo: HMAC (finalidade `throttle-protocol`) do protocolo normalizado, igual para
 * protocolo existente ou não. Corpo sem protocolo em texto conta numa chave fixa. Nunca o protocolo em claro.
 */
export function protocolCounterKey(keys: HmacKeys, body: unknown): string {
  const protocol =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as { protocol?: unknown }).protocol
      : null;
  if (typeof protocol !== 'string') return 'protocol:none';
  return `protocol:${hmacHex(keys['throttle-protocol'], canonicalProtocol(protocol))}`;
}

/**
 * Limite de tentativas da abertura do acompanhamento (D76). Exceção registrada ao `AuthThrottleGuard`: este nunca
 * conta por IP, user-agent, cookie ou cabeçalho (princípio I) — só por protocolo derivado e no total, em janela fixa e
 * sem bloqueio progressivo. Roda antes da validação e do serviço: estourado, nem argon2id nem trilha. Sem Redis, 503.
 */
@Injectable()
export class TrackingThrottleGuard implements CanActivate {
  private readonly storage: RedisThrottlerStorage;

  constructor(
    @Inject(TRACKING_RATE_LIMITS) private readonly limits: TrackingRateLimits,
    @Inject(TRACKING_REDIS) redis: TrackingRedisClient,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
  ) {
    this.storage = new RedisThrottlerStorage(redis as Redis, limits.prefix);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const { body } = http.getRequest<{ body?: unknown }>();
    const counters: Array<[string, { limit: number; ttlMs: number }]> = [
      [protocolCounterKey(this.keys, body), this.limits.protocol],
      ['global', this.limits.global],
    ];
    let results;
    try {
      results = await Promise.all(counters.map(([key, { limit, ttlMs }]) => this.storage.increment(key, ttlMs, limit)));
    } catch {
      throw trackingUnavailable();
    }
    const blocked = results.filter((r) => r.isBlocked);
    if (blocked.length === 0) return true;
    http
      .getResponse<{ setHeader(name: string, value: string): void }>()
      .setHeader('Retry-After', String(Math.max(...blocked.map((r) => r.timeToBlockExpire))));
    throw new DomainError(
      HttpStatus.TOO_MANY_REQUESTS,
      'TOO_MANY_ATTEMPTS',
      'Muitas tentativas. Tente de novo mais tarde.',
    );
  }
}
