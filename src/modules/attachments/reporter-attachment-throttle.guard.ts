import { type CanActivate, type ExecutionContext, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { DomainError } from '../../common/http/domain-error.js';
import { HMAC_KEYS, hmacHex, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { RedisThrottlerStorage } from '../../infra/throttle/redis-throttler.storage.js';
import type { ReporterContext } from '../public-tracking/reporter-session.guard.js';
import { trackingUnavailable } from '../public-tracking/reporter-sessions.js';
import { TRACKING_REDIS, type TrackingRedisClient } from '../public-tracking/tracking-redis.js';
import {
  REPORTER_ATTACHMENT_RATE_LIMITS,
  type ReporterAttachmentRateLimits,
} from './reporter-attachment-rate-limits.js';

/**
 * Limite de envio de anexos do denunciante (D97), no molde da D90. Roda depois da guarda da credencial e antes de ler o
 * corpo: estourado, nem antivírus, nem cofre, nem storage, nem trilha. Conta por denúncia (HMAC da finalidade
 * `throttle-report-attachment`, nunca o id em claro) e no total, em janela fixa; nunca por IP, user-agent, cookie ou
 * cabeçalho (princípio I). Sem Redis, 503 (nunca libera).
 */
@Injectable()
export class ReporterAttachmentThrottleGuard implements CanActivate {
  private readonly storage: RedisThrottlerStorage;

  constructor(
    @Inject(REPORTER_ATTACHMENT_RATE_LIMITS) private readonly limits: ReporterAttachmentRateLimits,
    @Inject(TRACKING_REDIS) redis: TrackingRedisClient,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
  ) {
    this.storage = new RedisThrottlerStorage(redis as Redis, limits.prefix);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const { reporter } = http.getRequest<{ reporter?: ReporterContext }>();
    if (!reporter) throw trackingUnavailable();
    const counters: Array<[string, { limit: number; ttlMs: number }]> = [
      [`report:${hmacHex(this.keys['throttle-report-attachment'], reporter.reportId)}`, this.limits.report],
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
      'TOO_MANY_ATTACHMENTS',
      'Muitos anexos em pouco tempo. Tente de novo mais tarde.',
    );
  }
}
