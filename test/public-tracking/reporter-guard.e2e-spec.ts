import request from 'supertest';
import { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { REPORTER_SESSION_TTL } from '../../src/modules/public-tracking/reporter-session-policy.js';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import { TRACKING_REDIS, type TrackingRedisClient } from '../../src/modules/public-tracking/tracking-redis.js';
import type { TestClock } from '../support/auth-clock.js';
import { createBareReport } from '../support/factories.js';
import { ReporterFixtureModule } from '../support/fixtures/reporter-fixture.module.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession } from '../users/support.js';

const FIXTURE = '/api/public/v1/me/fixture';
const TTL_MS = 2_000;

/**
 * Guarda do denunciante (US2, PUB-02, FR-008 a FR-010, SC-006; D74): a credencial opaca só alcança a própria denúncia;
 * qualquer recusa é o mesmo 401; a sessão da equipe não abre esta área e a credencial não abre a administrativa. As
 * credenciais são emitidas direto pelo `ReporterSessions`, sem depender da abertura (US1).
 */
describe('Guarda do denunciante (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let ds: DataSource;
  let sessions: ReporterSessions;
  let redis: TrackingRedisClient;
  let reportA: string;
  let reportB: string;

  const get = (auth?: string) => {
    const req = request(t.app.getHttpServer()).get(FIXTURE);
    return auth === undefined ? req : req.set('Authorization', auth);
  };
  const comparable = (res: { status: number; body: Record<string, unknown>; headers: Record<string, unknown> }) => {
    const { requestId: _id, ...body } = res.body;
    const { date: _date, etag: _etag, ...headers } = res.headers;
    return { status: res.status, body, headers };
  };

  beforeAll(async () => {
    t = await createUsersApp(undefined, {
      imports: [ReporterFixtureModule],
      overrides: [{ provide: REPORTER_SESSION_TTL, useValue: TTL_MS }],
    });
    ds = t.app.get(DataSource);
    sessions = t.app.get(ReporterSessions);
    redis = t.app.get(TRACKING_REDIS);
    reportA = (await createBareReport(ds)).id;
    reportB = (await createBareReport(ds)).id;
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a credencial da denúncia A só alcança A (e a de B, só B)', async () => {
    const a = await sessions.issue(reportA);
    const b = await sessions.issue(reportB);
    expect((await get(`Bearer ${a.token}`).expect(200)).body).toEqual({ reportId: reportA });
    expect((await get(`Bearer ${b.token}`).expect(200)).body).toEqual({ reportId: reportB });
  });

  it('toda recusa é o mesmo 401: sem cabeçalho, outro esquema, fora do formato, inventada, alterada, encerrada', async () => {
    const { token } = await sessions.issue(reportA);
    const revoked = await sessions.issue(reportA);
    await sessions.revoke((await sessions.resolve(revoked.token))!.tokenKey);
    const altered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    const cases = [
      undefined,
      '',
      `Basic ${token}`,
      `bearer${token}`,
      'Bearer XQZ',
      `Bearer ${token}=`,
      `Bearer ${'A'.repeat(43)}`,
      `Bearer ${altered}`,
      `Bearer ${revoked.token}`,
    ];
    const responses = [];
    for (const auth of cases) responses.push(comparable(await get(auth)));
    expect(responses[0]).toMatchObject({
      status: 401,
      body: { statusCode: 401, code: 'REPORTER_UNAUTHORIZED', message: 'Acesso não autorizado.' },
    });
    for (const r of responses) expect(r).toEqual(responses[0]);
  });

  it('denúncia expurgada ou inexistente depois da emissão: 401 igual', async () => {
    const shredded = (await createBareReport(ds)).id;
    const { token } = await sessions.issue(shredded);
    await get(`Bearer ${token}`).expect(200);
    await ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [shredded]);
    const a = comparable(await get(`Bearer ${token}`));
    const ghost = await sessions.issue('019a0000-0000-7000-8000-00000000dead');
    const b = comparable(await get(`Bearer ${ghost.token}`));
    expect(a.status).toBe(401);
    expect(b).toEqual(a);
  });

  it('a credencial expira sozinha no prazo, sem renovação pelo uso', async () => {
    const { token } = await sessions.issue(reportA);
    await get(`Bearer ${token}`).expect(200);
    await new Promise((r) => setTimeout(r, TTL_MS / 2));
    await get(`Bearer ${token}`).expect(200);
    await new Promise((r) => setTimeout(r, TTL_MS / 2 + 300));
    await get(`Bearer ${token}`).expect(401);
  });

  it('cookie de sessão da equipe não abre a rota do denunciante', async () => {
    const manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
    await request(t.app.getHttpServer()).get(FIXTURE).set('Cookie', manager.cookie).expect(401);
  });

  it('a credencial do denunciante não abre rotas administrativas (401 como sem identidade)', async () => {
    const { token } = await sessions.issue(reportA);
    for (const path of ['/api/admin/v1/reports', '/api/admin/v1/me']) {
      await request(t.app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`).expect(401);
    }
  });

  it('Redis indisponível: 503 genérico, nunca acesso', async () => {
    const { token } = await sessions.issue(reportA);
    vi.spyOn(redis, 'get').mockRejectedValueOnce(new Error('XQZ conexão recusada'));
    const res = await get(`Bearer ${token}`).expect(503);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(res.body.reportId).toBeUndefined();
  });

  it('a credencial nunca aparece nos logs', async () => {
    const { token } = await sessions.issue(reportA);
    await get(`Bearer ${token}`).expect(200);
    await get(`Bearer ${token.slice(0, 42)}`).expect(401);
    expect(t.logs.text()).not.toContain(token);
    expect(t.logs.text()).not.toContain(token.slice(0, 12));
  });
});
