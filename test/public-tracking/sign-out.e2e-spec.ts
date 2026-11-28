import request from 'supertest';
import { DataSource } from 'typeorm';
import type { Redis } from 'ioredis';
import { vi } from 'vitest';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import { TRACKING_REDIS } from '../../src/modules/public-tracking/tracking-redis.js';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, openAccess, REPORT_URL, submitReport } from './support.js';

const SIGN_OUT = '/api/public/v1/tracking/sessions/current';

/**
 * Encerrar o acesso (US5, PUB-04, FR-023, FR-024; D79): a credencial usada é apagada do Redis e passa a receber 401;
 * outras credenciais da mesma denúncia seguem até expirar; nada fica guardado; sem trilha.
 */
describe('DELETE /api/public/v1/tracking/sessions/current (e2e)', () => {
  let t: TestApp;
  let ds: DataSource;
  let redis: Redis;
  let report: { protocol: string; accessKey: string };

  const signOut = (token?: string) => {
    const req = request(t.app.getHttpServer()).delete(SIGN_OUT);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const view = (token: string) =>
    request(t.app.getHttpServer()).get(REPORT_URL).set('Authorization', `Bearer ${token}`);
  const newToken = async () => (await openAccess(t, report).expect(200)).body.token as string;

  beforeAll(async () => {
    t = await createTrackingApp();
    ds = t.app.get(DataSource);
    redis = t.app.get(TRACKING_REDIS);
    report = await submitReport(t);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('204 sem corpo; a mesma credencial passa a receber 401; a outra da mesma denúncia continua', async () => {
    const [a, b] = [await newToken(), await newToken()];
    await view(a).expect(200);
    const res = await signOut(a).expect(204);
    expect(res.text).toBe('');
    await view(a).expect(401);
    await view(b).expect(200);
  });

  it('nada da credencial encerrada fica no Redis; encerrar de novo é 401', async () => {
    const token = await newToken();
    const sessions = t.app.get(ReporterSessions);
    const { tokenKey } = (await sessions.resolve(token))!;
    expect(await redis.exists(tokenKey)).toBe(1);
    await signOut(token).expect(204);
    expect(await redis.exists(tokenKey)).toBe(0);
    expect((await redis.keys('tracking:session:*')).join(' ')).not.toContain(token);
    await signOut(token).expect(401);
  });

  it('sem credencial ou com credencial inválida: 401', async () => {
    await signOut().expect(401);
    await signOut('A'.repeat(43)).expect(401);
    await signOut('XQZ').expect(401);
  });

  it('não grava na trilha', async () => {
    const token = await newToken();
    const count = async () =>
      ((await ds.query(`SELECT count(*)::int AS n FROM audit_logs`)) as Array<{ n: number }>)[0].n;
    const before = await count();
    await signOut(token).expect(204);
    expect(await count()).toBe(before);
  });

  it('Redis indisponível ao apagar: 503 genérico', async () => {
    const token = await newToken();
    vi.spyOn(redis, 'del').mockRejectedValueOnce(new Error('XQZ'));
    const res = await signOut(token).expect(503);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
  });
});
