import { DataSource } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner.js';
import { vi } from 'vitest';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { TRACKING_REDIS, type TrackingRedisClient } from '../../src/modules/public-tracking/tracking-redis.js';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, openAccess, reportIdOf, submitReport, testClock } from './support.js';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Abrir o acesso com protocolo e chave (US1, PUB-01, FR-001 a FR-007, SC-002, SC-004; D75): credencial opaca de 15
 * minutos; recusa única (corpo, cabeçalhos e trabalho iguais) para protocolo inexistente, malformado, chave errada e
 * denúncia expurgada; trilha sem IP.
 */
describe('POST /api/public/v1/tracking/sessions (e2e)', () => {
  const clock = testClock();
  let t: TestApp;
  let ds: DataSource;
  let redis: TrackingRedisClient;
  let report: { protocol: string; accessKey: string; id: string };
  let shredded: { protocol: string; accessKey: string };

  const auditRows = (action: string) =>
    ds.query(
      `SELECT actor_type, resource_type, resource_id, ip, user_agent, metadata, result FROM audit_logs
        WHERE action = $1 ORDER BY id`,
      [action],
    ) as Promise<Array<Record<string, unknown>>>;
  const comparable = (res: { status: number; body: Record<string, unknown>; headers: Record<string, unknown> }) => {
    const { requestId: _id, ...body } = res.body;
    const { date: _date, etag: _etag, ...headers } = res.headers;
    return { status: res.status, body, headers };
  };

  beforeAll(async () => {
    t = await createTrackingApp({ clock });
    ds = t.app.get(DataSource);
    redis = t.app.get(TRACKING_REDIS);
    const sent = await submitReport(t);
    report = { ...sent, id: await reportIdOf(t, sent.protocol) };
    shredded = await submitReport(t);
    await ds.query(
      `UPDATE reports SET shredded_at = now(), wrapped_dek = NULL, content_enc = NULL WHERE protocol = $1`,
      [shredded.protocol],
    );
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('200 só com token e expiresAt (agora + 15 min), sem cache e sem cookie; a credencial vale no Redis', async () => {
    const res = await openAccess(t, { protocol: report.protocol, accessKey: report.accessKey }).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['expiresAt', 'token']);
    expect(res.body.token).toMatch(TOKEN);
    expect(res.body.expiresAt).toBe(new Date(clock.current.getTime() + 15 * 60_000).toISOString());
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('aceita protocolo e chave como digitados (minúsculas, sem hífens, com espaços)', async () => {
    const compactKey = report.accessKey.replace(/-/g, '');
    const variants = [
      { protocol: report.protocol.toLowerCase(), accessKey: report.accessKey.toLowerCase() },
      { protocol: report.protocol.replace(/-/g, ''), accessKey: compactKey },
      { protocol: ` ${report.protocol.replace(/-/g, ' ')} `, accessKey: report.accessKey.replace(/-/g, ' ') },
      { protocol: report.protocol, accessKey: `${compactKey.slice(0, 5)}-${compactKey.slice(5)}` },
    ];
    for (const body of variants) await openAccess(t, body).expect(200);
  });

  it('dois pedidos simultâneos com a chave certa: duas credenciais independentes', async () => {
    const body = { protocol: report.protocol, accessKey: report.accessKey };
    const [a, b] = await Promise.all([openAccess(t, body).expect(200), openAccess(t, body).expect(200)]);
    expect(a.body.token).not.toBe(b.body.token);
  });

  it('inexistente, malformado, chave errada e expurgada: o mesmo 401 (corpo e cabeçalhos)', async () => {
    const wrongKey = report.accessKey.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
    const cases = [
      { protocol: 'DV-00000-00000', accessKey: report.accessKey },
      { protocol: 'XQZ', accessKey: report.accessKey },
      { protocol: 'DV-123', accessKey: 'qualquer' },
      { protocol: report.protocol, accessKey: wrongKey },
      { protocol: shredded.protocol, accessKey: shredded.accessKey },
    ];
    const responses = [];
    for (const body of cases) responses.push(comparable(await openAccess(t, body)));
    expect(responses[0].status).toBe(401);
    expect(responses[0].body).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      code: 'INVALID_CREDENTIALS',
      message: 'Protocolo ou chave inválidos.',
    });
    for (const r of responses) expect(r).toEqual(responses[0]);
  });

  it('trilha: GRANTED com o id e DENIED sem recurso nem metadata, ator denunciante, sem IP nem user-agent', async () => {
    const before = {
      granted: (await auditRows('REPORTER_ACCESS_GRANTED')).length,
      denied: (await auditRows('REPORTER_ACCESS_DENIED')).length,
    };
    const spoof = (r: ReturnType<typeof openAccess>) =>
      r.set('X-Forwarded-For', '203.0.113.77').set('User-Agent', 'Navegador XQZ/1.0').set('Cookie', 'sid=XQZ');
    await spoof(openAccess(t, { protocol: report.protocol, accessKey: report.accessKey })).expect(200);
    await spoof(openAccess(t, { protocol: 'DV-00000-00000', accessKey: report.accessKey })).expect(401);

    const granted = (await auditRows('REPORTER_ACCESS_GRANTED')).slice(before.granted);
    const denied = (await auditRows('REPORTER_ACCESS_DENIED')).slice(before.denied);
    expect(granted).toEqual([
      {
        actor_type: 'REPORTER',
        resource_type: 'report',
        resource_id: report.id,
        ip: null,
        user_agent: null,
        metadata: null,
        result: 'SUCCESS',
      },
    ]);
    expect(denied).toEqual([
      {
        actor_type: 'REPORTER',
        resource_type: 'report',
        resource_id: null,
        ip: null,
        user_agent: null,
        metadata: null,
        result: 'DENIED',
      },
    ]);
  });

  it('as recusas fazem o mesmo trabalho no banco (mesmas consultas, na mesma ordem)', async () => {
    const run = async (body: object) => {
      const spy = vi.spyOn(PostgresQueryRunner.prototype, 'query');
      await openAccess(t, body).expect(401);
      const queries = spy.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' ').trim());
      spy.mockRestore();
      return queries;
    };
    const wrongKey = report.accessKey.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
    const notFound = await run({ protocol: 'DV-00000-00000', accessKey: report.accessKey });
    expect(notFound.length).toBeGreaterThan(0);
    expect(await run({ protocol: 'XQZ', accessKey: report.accessKey })).toEqual(notFound);
    expect(await run({ protocol: report.protocol, accessKey: wrongKey })).toEqual(notFound);
    expect(await run({ protocol: shredded.protocol, accessKey: shredded.accessKey })).toEqual(notFound);
  });

  it.each([
    ['corpo que não é objeto', ['DV-00000-00000']],
    ['campo a mais', { protocol: 'DV-00000-00000', accessKey: 'X', email: 'xqz@teste.local' }],
    ['sem a chave', { protocol: 'DV-00000-00000' }],
    ['tipo errado', { protocol: 123, accessKey: 'X' }],
    ['protocolo vazio', { protocol: '', accessKey: 'X' }],
    ['chave só com espaços', { protocol: 'DV-00000-00000', accessKey: '    ' }],
    ['protocolo longo demais', { protocol: 'D'.repeat(41), accessKey: 'X' }],
    ['chave longa demais', { protocol: 'DV-00000-00000', accessKey: 'K'.repeat(81) }],
  ])('400 sem eco e sem trilha: %s', async (_case, body) => {
    const before = await ds.query(`SELECT count(*)::int AS n FROM audit_logs`);
    const res = await openAccess(t, body).expect(400);
    expect(JSON.stringify(res.body)).not.toMatch(/xqz|DV-00000|KKKK|DDDD/i);
    expect(await ds.query(`SELECT count(*)::int AS n FROM audit_logs`)).toEqual(before);
  });

  it('falha ao gravar a trilha: 500 genérico e nenhuma credencial gravada', async () => {
    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada da trilha'));
    const set = vi.spyOn(redis, 'set');
    const res = await openAccess(t, { protocol: report.protocol, accessKey: report.accessKey }).expect(500);
    expect(res.body.token).toBeUndefined();
    expect(set).not.toHaveBeenCalled();
  });

  it('Redis indisponível ao gravar a credencial: 503, nenhuma credencial entregue', async () => {
    vi.spyOn(redis, 'set').mockRejectedValueOnce(new Error('XQZ conexão recusada'));
    const res = await openAccess(t, { protocol: report.protocol, accessKey: report.accessKey }).expect(503);
    expect(res.body.code).toBeUndefined(); // 5xx sai sempre genérico, sem código (filtro global)
    expect(res.body.token).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
  });
});
