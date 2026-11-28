import request from 'supertest';
import { DataSource } from 'typeorm';
import type { Redis } from 'ioredis';
import { vi } from 'vitest';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { TRACKING_REDIS } from '../../src/modules/public-tracking/tracking-redis.js';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, openAccess, REPORT_URL, submitReport } from './support.js';

const IP = '203.0.113.201';

/**
 * Prova de não vazamento do acompanhamento (FR-026, SC-004): protocolo, chave (inteiros e em trechos de 3 caracteres),
 * credencial e IP de `X-Forwarded-For` não aparecem nos logs, na trilha, nos corpos de erro nem nas chaves do Redis.
 */
describe('Acompanhamento sem vazamento (e2e)', () => {
  let t: TestApp;
  let ds: DataSource;
  let redis: Redis;
  let report: { protocol: string; accessKey: string };
  let token: string;
  const bodies: string[] = [];

  const spoof = <T extends { set(name: string, value: string): T }>(req: T) =>
    req.set('X-Forwarded-For', IP).set('User-Agent', 'Navegador-XQZ').set('Cookie', 'sid=XQZ');

  beforeAll(async () => {
    t = await createTrackingApp();
    ds = t.app.get(DataSource);
    redis = t.app.get(TRACKING_REDIS);
    report = await submitReport(t);
    t.logs.clear();

    const wrongKey = report.accessKey.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
    const server = () => request(t.app.getHttpServer());
    token = (await spoof(openAccess(t, report)).expect(200)).body.token;
    await spoof(server().get(REPORT_URL).set('Authorization', `Bearer ${token}`)).expect(200);
    const errors = [
      await spoof(openAccess(t, { protocol: report.protocol, accessKey: wrongKey })).expect(401),
      await spoof(openAccess(t, { protocol: report.protocol, accessKey: report.accessKey, extra: 'x' })).expect(400),
      await spoof(
        openAccess(t, { protocol: report.protocol, accessKey: `${report.accessKey}${'K'.repeat(60)}` }),
      ).expect(400),
      await spoof(
        server()
          .get(REPORT_URL)
          .set('Authorization', `Bearer ${token.slice(0, 42)}`),
      ).expect(401),
    ];
    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada da trilha'));
    errors.push(await spoof(openAccess(t, report)).expect(500));
    vi.spyOn(redis, 'get').mockRejectedValueOnce(new Error(`falha ${token}`));
    errors.push(await spoof(server().get(REPORT_URL).set('Authorization', `Bearer ${token}`)).expect(503));
    vi.restoreAllMocks();
    bodies.push(...errors.map((r) => r.text));
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  const secrets = () => {
    const key = report.accessKey.replace(/-/g, '');
    const protocolCore = report.protocol.replace(/-/g, '').slice(2);
    return [
      report.protocol,
      report.accessKey,
      key,
      token,
      IP,
      // Trechos curtos: bibliotecas truncam mensagens e escondem vazamento parcial.
      protocolCore.slice(0, 5),
      protocolCore.slice(5),
      key.slice(0, 8),
      key.slice(-8),
      token.slice(0, 10),
    ];
  };

  it('logs sem protocolo, chave, credencial nem IP', () => {
    const logs = t.logs.text();
    expect(logs.length).toBeGreaterThan(0);
    for (const s of secrets()) expect(logs, s).not.toContain(s);
  });

  it('trilha (todas as colunas em texto) sem protocolo, chave, credencial nem IP', async () => {
    const rows = await ds.query(`SELECT row_to_json(a)::text AS j FROM audit_logs a`);
    const all = (rows as Array<{ j: string }>).map((r) => r.j).join('\n');
    for (const s of secrets()) expect(all, s).not.toContain(s);
  });

  it('corpos de erro (400, 401, 500, 503) sem protocolo, chave nem credencial', () => {
    for (const body of bodies) for (const s of secrets()) expect(body, s).not.toContain(s);
  });

  it('chaves e valores do Redis sem protocolo, chave nem credencial', async () => {
    const keys = [...(await redis.keys('tracking:*')), ...(await redis.keys('throttle:tracking*'))];
    const values = await Promise.all(keys.filter((k) => k.startsWith('tracking:session:')).map((k) => redis.get(k)));
    const all = [...keys, ...values].join('\n');
    for (const s of secrets()) expect(all, s).not.toContain(s);
  });
});
