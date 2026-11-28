import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/http/domain-error.js';
import { deriveHmacKeys } from '../../infra/auth/hmac-keys.js';
import { ReporterSessions } from './reporter-sessions.js';
import type { TrackingRedisClient } from './tracking-redis.js';

const REPORT_ID = '019a0000-0000-7000-8000-000000000001';
const NOW = new Date('2026-11-28T14:00:00.000Z');
const TTL = 15 * 60_000;

/** Redis em memória com o mínimo que o serviço usa; registra cada chamada para conferir chave, TTL e NX. */
class FakeRedis {
  readonly data = new Map<string, { value: string; ttl?: number }>();
  readonly calls: unknown[][] = [];

  async set(key: string, value: string, ...args: unknown[]) {
    this.calls.push(['set', key, value, ...args]);
    if (args.includes('NX') && this.data.has(key)) return null;
    this.data.set(key, { value, ttl: Number(args[args.indexOf('PX') + 1]) });
    return 'OK';
  }
  async get(key: string) {
    this.calls.push(['get', key]);
    return this.data.get(key)?.value ?? null;
  }
  async del(key: string) {
    this.calls.push(['del', key]);
    return this.data.delete(key) ? 1 : 0;
  }
}

const failing = {
  set: () => Promise.reject(new Error('XQZ conexão recusada')),
  get: () => Promise.reject(new Error('XQZ conexão recusada')),
  del: () => Promise.reject(new Error('XQZ conexão recusada')),
} as unknown as TrackingRedisClient;

const keys = deriveHmacKeys({
  AUTH_HMAC_SECRET: 'segredo-do-hmac-da-autenticacao-32-bytes',
  SESSION_SECRET: 'x'.repeat(40),
});
const clock = { now: () => NOW };
const make = (redis: unknown) => new ReporterSessions(redis as TrackingRedisClient, keys, TTL, clock);

async function serviceUnavailable(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE);
  expect((error as DomainError).code).toBe('SERVICE_UNAVAILABLE');
  expect((error as Error).message).not.toContain('XQZ');
}

describe('ReporterSessions (feature 010, D74, D79)', () => {
  it('emite credencial opaca de 256 bits em base64url e expiresAt = relógio + 15 min', async () => {
    const redis = new FakeRedis();
    const { token, expiresAt } = await make(redis).issue(REPORT_ID);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(expiresAt).toBe('2026-11-28T14:15:00.000Z');
  });

  it('guarda só o HMAC da credencial → id da denúncia, com TTL e NX; nada contém a credencial', async () => {
    const redis = new FakeRedis();
    const { token } = await make(redis).issue(REPORT_ID);
    const [[op, key, value, ...args]] = redis.calls as [[string, string, string, ...unknown[]]];
    expect(op).toBe('set');
    expect(key).toMatch(/^tracking:session:[0-9a-f]{64}$/);
    expect(key).not.toContain(token);
    expect(value).toBe(REPORT_ID);
    expect(args).toEqual(['PX', TTL, 'NX']);
    expect(JSON.stringify([...redis.data])).not.toContain(token);
  });

  it('duas emissões dão credenciais diferentes', async () => {
    const service = make(new FakeRedis());
    const [a, b] = await Promise.all([service.issue(REPORT_ID), service.issue(REPORT_ID)]);
    expect(a.token).not.toBe(b.token);
  });

  it('resolve devolve a denúncia e a chave; não renova o TTL (só um GET)', async () => {
    const redis = new FakeRedis();
    const service = make(redis);
    const { token } = await service.issue(REPORT_ID);
    redis.calls.length = 0;
    const found = await service.resolve(token);
    expect(found).toEqual({ reportId: REPORT_ID, tokenKey: expect.stringMatching(/^tracking:session:/) });
    expect(redis.calls).toEqual([['get', found!.tokenKey]]);
  });

  it('credencial desconhecida ou alterada → null', async () => {
    const service = make(new FakeRedis());
    const { token } = await service.issue(REPORT_ID);
    const altered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect(await service.resolve(altered)).toBeNull();
    expect(await service.resolve('A'.repeat(43))).toBeNull();
  });

  it('fora do formato → null sem consultar o Redis', async () => {
    const redis = new FakeRedis();
    const service = make(redis);
    for (const bad of ['', 'XQZ', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}=`, `${'A'.repeat(42)}+`]) {
      expect(await service.resolve(bad), bad).toBeNull();
    }
    expect(redis.calls).toEqual([]);
  });

  it('revoke apaga a credencial', async () => {
    const service = make(new FakeRedis());
    const { token } = await service.issue(REPORT_ID);
    const found = await service.resolve(token);
    await service.revoke(found!.tokenKey);
    expect(await service.resolve(token)).toBeNull();
  });

  it('Redis indisponível → 503 SERVICE_UNAVAILABLE, sem detalhe do erro', async () => {
    const service = make(failing);
    await serviceUnavailable(service.issue(REPORT_ID));
    await serviceUnavailable(service.resolve('A'.repeat(43)));
    await serviceUnavailable(service.revoke('tracking:session:00'));
  });
});
