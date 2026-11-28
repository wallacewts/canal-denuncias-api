import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../common/http/domain-error.js';
import { HMAC_KEYS, hmacHex, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { REPORTER_SESSION_TTL, REPORTER_TOKEN_BYTES, REPORTER_TOKEN_FORMAT } from './reporter-session-policy.js';
import { TRACKING_REDIS, type TrackingRedisClient } from './tracking-redis.js';

export interface IssuedReporterSession {
  token: string;
  /** ISO 8601 em UTC: fim da validade. */
  expiresAt: string;
}

export interface ReporterSessionRef {
  reportId: string;
  /** Chave do Redis (HMAC da credencial), para o encerramento. Nunca a credencial. */
  tokenKey: string;
}

/** Erro único de indisponibilidade: sem Redis, nada é liberado (D79). */
export function trackingUnavailable(): DomainError {
  return new DomainError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'SERVICE_UNAVAILABLE',
    'Serviço indisponível. Tente de novo mais tarde.',
  );
}

/**
 * Credenciais do denunciante (PUB-01, PUB-02, PUB-04; D74, D79). A credencial é um valor aleatório opaco; no Redis fica
 * só o HMAC dela (finalidade `reporter-session`) apontando para o id da denúncia, com TTL fixo e sem renovação. A
 * credencial em claro nunca é gravada, registrada nem devolvida de novo, e nada da denúncia vai dentro dela.
 */
@Injectable()
export class ReporterSessions {
  private readonly logger = new Logger(ReporterSessions.name);

  constructor(
    @Inject(TRACKING_REDIS) private readonly redis: TrackingRedisClient,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
    @Inject(REPORTER_SESSION_TTL) private readonly ttlMs: number,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async issue(reportId: string): Promise<IssuedReporterSession> {
    const token = randomBytes(REPORTER_TOKEN_BYTES).toString('base64url');
    const stored = await this.call(() => this.redis.set(this.keyOf(token), reportId, 'PX', this.ttlMs, 'NX'));
    // 256 bits aleatórios não colidem; se o NX recusar, algo está errado no Redis: nada é entregue.
    if (stored !== 'OK') throw trackingUnavailable();
    return { token, expiresAt: new Date(this.clock.now().getTime() + this.ttlMs).toISOString() };
  }

  /** Denúncia da credencial, ou `null` (fora do formato, desconhecida, expirada ou encerrada). Não renova a validade. */
  async resolve(token: string): Promise<ReporterSessionRef | null> {
    if (!REPORTER_TOKEN_FORMAT.test(token)) return null;
    const tokenKey = this.keyOf(token);
    const reportId = await this.call(() => this.redis.get(tokenKey));
    return reportId ? { reportId, tokenKey } : null;
  }

  async revoke(tokenKey: string): Promise<void> {
    await this.call(() => this.redis.del(tokenKey));
  }

  private keyOf(token: string): string {
    return `tracking:session:${hmacHex(this.keys['reporter-session'], token)}`;
  }

  private async call<T>(command: () => Promise<T>): Promise<T> {
    try {
      return await command();
    } catch {
      // O erro do cliente não é registrado: pode carregar a chave do comando.
      this.logger.warn('Redis indisponível no acompanhamento do denunciante');
      throw trackingUnavailable();
    }
  }
}
