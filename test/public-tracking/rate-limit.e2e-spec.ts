import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  TRACKING_RATE_LIMITS,
  type TrackingRateLimits,
} from '../../src/modules/public-tracking/tracking-rate-limits.js';
import { TRACKING_REDIS } from '../../src/modules/public-tracking/tracking-redis.js';
import type { Redis } from 'ioredis';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, openAccess, submitReport } from './support.js';

/**
 * Limite de tentativas sem identificar a pessoa (US4, FR-020 a FR-022, SC-007; D76): por protocolo (HMAC) e global, em
 * janela fixa; 429 com `Retry-After`, sem argon2id e sem trilha; igual para protocolo existente e inexistente; nenhum
 * IP, cabeçalho ou protocolo em claro nas chaves. Números e prefixo próprios desta suíte.
 */
describe('Limite de tentativas do acompanhamento (e2e)', () => {
  const prefix = `tracking-test-${randomBytes(4).toString('hex')}`;
  const limits: TrackingRateLimits = {
    prefix,
    protocol: { limit: 3, ttlMs: 60_000 },
    global: { limit: 8, ttlMs: 60_000 },
  };
  let t: TestApp;
  let ds: DataSource;
  let redis: Redis;
  let report: { protocol: string; accessKey: string };

  const reset = async () => {
    const found = await redis.keys(`throttle:${prefix}:*`);
    if (found.length) await redis.del(...found);
  };
  const auditCount = async () =>
    (
      (await ds.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'REPORTER_ACCESS_%'`)) as Array<{
        n: number;
      }>
    )[0].n;

  beforeAll(async () => {
    t = await createTrackingApp({ overrides: [{ provide: TRACKING_RATE_LIMITS, useValue: limits }] });
    ds = t.app.get(DataSource);
    redis = t.app.get(TRACKING_REDIS);
    report = await submitReport(t);
  }, 120_000);

  afterAll(async () => {
    await reset();
    await t?.close();
  });

  beforeEach(reset);

  it('4ª tentativa do mesmo protocolo: 429 TOO_MANY_ATTEMPTS com Retry-After, mesmo com a chave certa e sem trilha', async () => {
    const wrong = { protocol: report.protocol, accessKey: 'errada' };
    for (let i = 0; i < 3; i++) await openAccess(t, wrong).expect(401);
    const before = await auditCount();
    const res = await openAccess(t, report).expect(429);
    expect(res.body).toMatchObject({ statusCode: 429, code: 'TOO_MANY_ATTEMPTS' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(await auditCount()).toBe(before);
  });

  it('o protocolo como digitado conta junto (minúsculas e sem hífens são o mesmo protocolo)', async () => {
    await openAccess(t, { protocol: report.protocol.toLowerCase(), accessKey: 'x' }).expect(401);
    await openAccess(t, { protocol: report.protocol.replace(/-/g, ''), accessKey: 'x' }).expect(401);
    await openAccess(t, { protocol: report.protocol, accessKey: 'x' }).expect(401);
    await openAccess(t, report).expect(429);
  });

  it('outro protocolo segue normalmente enquanto um está bloqueado', async () => {
    for (let i = 0; i < 4; i++) await openAccess(t, { protocol: 'DV-00000-00000', accessKey: 'x' });
    await openAccess(t, report).expect(200);
  });

  it('protocolo inexistente bloqueia na mesma tentativa e com a mesma resposta que um existente', async () => {
    const statuses = async (protocol: string) => {
      const out: number[] = [];
      for (let i = 0; i < 4; i++) out.push((await openAccess(t, { protocol, accessKey: 'x' })).status);
      return out;
    };
    const existing = await statuses(report.protocol);
    await reset();
    const missing = await statuses('DV-ZZZZZ-ZZZZZ');
    expect(existing).toEqual([401, 401, 401, 429]);
    expect(missing).toEqual(existing);
  });

  it('limite global: a 9ª tentativa (protocolos diferentes) é 429 para qualquer protocolo', async () => {
    for (let i = 0; i < 8; i++) {
      await openAccess(t, { protocol: `DV-0000${i}-00000`, accessKey: 'x' }).expect(401);
    }
    await openAccess(t, report).expect(429);
  });

  it('X-Forwarded-For e User-Agent variados não mudam a contagem; chaves sem protocolo nem IP', async () => {
    for (let i = 0; i < 3; i++) {
      await openAccess(t, { protocol: report.protocol, accessKey: 'x' })
        .set('X-Forwarded-For', `198.51.100.${i}`)
        .set('User-Agent', `XQZ/${i}`)
        .expect(401);
    }
    await openAccess(t, report).set('X-Forwarded-For', '198.51.100.99').expect(429);
    const found = (await redis.keys(`throttle:${prefix}:*`)).sort();
    expect(found).toHaveLength(2);
    expect(found[0]).toBe(`throttle:${prefix}:global`);
    expect(found[1]).toMatch(new RegExp(`^throttle:${prefix}:protocol:[0-9a-f]{64}$`));
    const joined = found.join(' ');
    expect(joined).not.toContain(report.protocol.slice(3, 8));
    expect(joined).not.toMatch(/198\.51|XQZ/);
  });

  it('fim da janela: o acesso volta a ser concedido', async () => {
    for (let i = 0; i < 3; i++) await openAccess(t, { protocol: report.protocol, accessKey: 'x' }).expect(401);
    await openAccess(t, report).expect(429);
    // A janela é do Redis: expira as chaves do prefixo como o tempo faria.
    for (const key of await redis.keys(`throttle:${prefix}:*`)) await redis.pexpire(key, 1);
    await new Promise((r) => setTimeout(r, 20));
    await openAccess(t, report).expect(200);
  });
});
