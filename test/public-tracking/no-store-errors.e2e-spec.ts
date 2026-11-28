import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import request, { type Response } from 'supertest';
import { vi } from 'vitest';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import { TRACKING_RATE_LIMITS } from '../../src/modules/public-tracking/tracking-rate-limits.js';
import { TRACKING_REDIS } from '../../src/modules/public-tracking/tracking-redis.js';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, openAccess, REPORT_URL, reportIdOf, SESSIONS_URL, submitReport } from './support.js';

/**
 * Toda resposta é `no-store` (D64), inclusive os erros que nascem num guard, antes do interceptor da rota: 401 da guarda
 * do denunciante, 503 sem Redis e 429 do limite de tentativas (achado do front na integração da feature 010).
 */
describe('Erros do acompanhamento sem cache (e2e)', () => {
  const prefix = `tracking-test-${randomBytes(4).toString('hex')}`;
  let t: TestApp;
  let redis: Redis;

  const expectNoStore = (res: Response) => {
    expect(res.headers['cache-control'], `${res.status}`).toBe('no-store');
    expect(res.headers.pragma, `${res.status}`).toBe('no-cache');
    expect(res.headers['set-cookie']).toBeUndefined();
  };

  beforeAll(async () => {
    t = await createTrackingApp({
      overrides: [
        {
          provide: TRACKING_RATE_LIMITS,
          useValue: { prefix, protocol: { limit: 1, ttlMs: 60_000 }, global: { limit: 1_000, ttlMs: 60_000 } },
        },
      ],
    });
    redis = t.app.get(TRACKING_REDIS);
  }, 120_000);

  afterAll(async () => {
    const found = await redis.keys(`throttle:${prefix}:*`);
    if (found.length) await redis.del(...found);
    await t?.close();
  });

  it('401 da guarda em GET /me/report e DELETE /tracking/sessions/current', async () => {
    const http = request(t.app.getHttpServer());
    for (const res of [
      await http.get(REPORT_URL).expect(401),
      await request(t.app.getHttpServer()).get(REPORT_URL).set('Authorization', 'Bearer XQZ').expect(401),
      await request(t.app.getHttpServer()).delete(`${SESSIONS_URL}/current`).expect(401),
    ]) {
      expect(res.body.code).toBe('REPORTER_UNAUTHORIZED');
      expectNoStore(res);
    }
  });

  it('503 sem Redis na guarda das duas rotas', async () => {
    const report = await submitReport(t);
    const { token } = await t.app.get(ReporterSessions).issue(await reportIdOf(t, report.protocol));
    vi.spyOn(redis, 'get').mockRejectedValueOnce(new Error('fora'));
    expectNoStore(
      await request(t.app.getHttpServer()).get(REPORT_URL).set('Authorization', `Bearer ${token}`).expect(503),
    );
    vi.spyOn(redis, 'get').mockRejectedValueOnce(new Error('fora'));
    expectNoStore(
      await request(t.app.getHttpServer())
        .delete(`${SESSIONS_URL}/current`)
        .set('Authorization', `Bearer ${token}`)
        .expect(503),
    );
  });

  it('429 do limite de tentativas na abertura', async () => {
    const body = { protocol: 'DV-AAAAA-BBBBB', accessKey: 'errada' };
    await openAccess(t, body).expect(401);
    const res = await openAccess(t, body).expect(429);
    expect(res.headers['retry-after']).toEqual(expect.any(String));
    expectNoStore(res);
  });

  it('401 da área administrativa sem sessão também é no-store', async () => {
    const res = await request(t.app.getHttpServer()).get('/api/admin/v1/reports').expect(401);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
