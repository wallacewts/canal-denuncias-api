import { type CanActivate, type ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DomainError } from '../../common/http/domain-error.js';
import { HMAC_KEYS, hmacHex, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { RedisThrottlerStorage } from '../../infra/throttle/redis-throttler.storage.js';
import type { ReporterContext } from '../public-tracking/reporter-session.guard.js';
import { trackingUnavailable } from '../public-tracking/reporter-sessions.js';
import { TRACKING_REDIS, type TrackingRedisClient } from '../public-tracking/tracking-redis.js';
import { REPORTER_MESSAGE_RATE_LIMITS, type ReporterMessageRateLimits } from './reporter-message-rate-limits.js';

/**
 * Limite de envio de mensagens do denunciante (D90). Roda depois da guarda da credencial (que deixa o id da denúncia na
 * requisição) e antes da validação, da cifragem e do serviço: estourado, nem cofre nem trilha. Conta por denúncia (HMAC
 * da finalidade `throttle-report`, nunca o id em claro) e no total, em janela fixa e sem progressão; nunca por IP,
 * user-agent, cookie ou cabeçalho (princípio I). Sem Redis, 503 (nunca libera).
 */
@Injectable()
export class ReporterMessageThrottleGuard implements CanActivate {
  private readonly storage: RedisThrottlerStorage;

  constructor(
    @Inject(REPORTER_MESSAGE_RATE_LIMITS) private readonly limits: ReporterMessageRateLimits,
    @Inject(TRACKING_REDIS) redis: TrackingRedisClient,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
  ) {
    this.storage = new RedisThrottlerStorage(redis as Redis, limits.prefix);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const { reporter } = http.getRequest<{ reporter?: ReporterContext }>();
    // Sem a guarda da credencial antes, esta rota está mal declarada: nunca libera.
    if (!reporter) throw trackingUnavailable();
    const counters: Array<[string, { limit: number; ttlMs: number }]> = [
      [`report:${hmacHex(this.keys['throttle-report'], reporter.reportId)}`, this.limits.report],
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
      'TOO_MANY_MESSAGES',
      'Muitas mensagens em pouco tempo. Tente de novo mais tarde.',
    );
  }
}
