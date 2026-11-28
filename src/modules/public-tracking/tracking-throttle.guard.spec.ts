import type { ExecutionContext } from '@nestjs/common';
import { DomainError } from '../../common/http/domain-error.js';
import { deriveHmacKeys } from '../../infra/auth/hmac-keys.js';
import { protocolCounterKey, TrackingThrottleGuard } from './tracking-throttle.guard.js';
import type { TrackingRateLimits } from './tracking-rate-limits.js';

const keys = deriveHmacKeys({
  AUTH_HMAC_SECRET: 'segredo-do-hmac-da-autenticacao-32-bytes',
  SESSION_SECRET: 'x'.repeat(40),
});
const limits: TrackingRateLimits = {
  prefix: 'tracking-unit',
  protocol: { limit: 2, ttlMs: 60_000 },
  global: { limit: 5, ttlMs: 60_000 },
};

/** Redis com o script de incremento do storage simulado: conta por chave. */
function fakeRedis() {
  const hits = new Map<string, number>();
  return {
    hits,
    eval: async (_script: string, _n: number, key: string, ttl: number) => {
      hits.set(key, (hits.get(key) ?? 0) + 1);
      return [hits.get(key), ttl];
    },
  };
}

/** Requisição que explode se o guard tentar ler IP ou cabeçalhos. */
function contextFor(body: unknown, headers: Record<string, string> = {}) {
  const res = {
    headers: {} as Record<string, string>,
    setHeader(n: string, v: string) {
      this.headers[n] = v;
    },
  };
  const req = new Proxy(
    { body, headers },
    {
      get(target, prop) {
        if (prop === 'ip' || prop === 'ips' || prop === 'headers' || prop === 'socket' || prop === 'get') {
          throw new Error(`o guard leu ${String(prop)}`);
        }
        return target[prop as keyof typeof target];
      },
    },
  );
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  return { ctx, res };
}

describe('TrackingThrottleGuard (feature 010, D76)', () => {
  it('chave por protocolo = HMAC da forma normalizada; nunca o protocolo em claro', () => {
    const a = protocolCounterKey(keys, { protocol: 'dv7k2qm9xr4t' });
    expect(a).toBe(protocolCounterKey(keys, { protocol: ' DV-7K2QM-9XR4T ' }));
    expect(a).toMatch(/^protocol:[0-9a-f]{64}$/);
    expect(a).not.toContain('7K2QM');
    expect(protocolCounterKey(keys, { protocol: 'DV-00000-00000' })).not.toBe(a);
  });

  it('corpo sem protocolo em texto conta numa chave fixa', () => {
    expect(protocolCounterKey(keys, undefined)).toBe('protocol:none');
    expect(protocolCounterKey(keys, { protocol: 123 })).toBe('protocol:none');
    expect(protocolCounterKey(keys, ['x'])).toBe('protocol:none');
  });

  it('bloqueia na tentativa N+1 do mesmo protocolo com 429 e Retry-After; não lê IP nem cabeçalhos', async () => {
    const redis = fakeRedis();
    const guard = new TrackingThrottleGuard(limits, redis as never, keys);
    const body = { protocol: 'DV-7K2QM-9XR4T', accessKey: 'x' };
    expect(await guard.canActivate(contextFor(body).ctx)).toBe(true);
    expect(await guard.canActivate(contextFor(body).ctx)).toBe(true);
    const { ctx, res } = contextFor(body);
    const error = await guard.canActivate(ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).getStatus()).toBe(429);
    expect((error as DomainError).code).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(res.headers['Retry-After'])).toBeGreaterThan(0);
    expect([...redis.hits.keys()].join()).not.toContain('7K2QM');
  });

  it('Redis indisponível → 503', async () => {
    const guard = new TrackingThrottleGuard(limits, { eval: () => Promise.reject(new Error('XQZ')) } as never, keys);
    const error = await guard.canActivate(contextFor({ protocol: 'x' }).ctx).catch((e: unknown) => e);
    expect((error as DomainError).getStatus()).toBe(503);
  });
});
