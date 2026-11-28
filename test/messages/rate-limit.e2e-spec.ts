import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import {
  REPORTER_MESSAGE_RATE_LIMITS,
  type ReporterMessageRateLimits,
} from '../../src/modules/messages/reporter-message-rate-limits.js';
import { TRACKING_REDIS } from '../../src/modules/public-tracking/tracking-redis.js';
import { caseReport, createCaseApp, session, type CaseApp } from '../case-management/support.js';
import { ME_MESSAGES, messageRows, reporterToken, sendAsReporter, sendAsStaff } from './support.js';

/**
 * Limite de envio do denunciante sem identificá-lo (US5, D90): por denúncia (HMAC) e global, em janela fixa, contado
 * antes da validação e da cifragem; 429 com `Retry-After`, sem trilha; teto de mensagens por denúncia. Prefixo e números
 * próprios desta suíte, para não tocar nos contadores da API de dev nem das outras suítes.
 */
describe('Limite de envio do denunciante (e2e)', () => {
  const prefix = `reporter-messages-test-${randomBytes(4).toString('hex')}`;
  const limits: ReporterMessageRateLimits = {
    prefix,
    report: { limit: 3, ttlMs: 60_000 },
    global: { limit: 8, ttlMs: 60_000 },
  };
  let t: CaseApp;
  let redis: Redis;

  const reset = async () => {
    const found = await redis.keys(`throttle:${prefix}:*`);
    if (found.length) await redis.del(...found);
  };
  const sentCount = async () =>
    (
      (await t.ds.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'MESSAGE_SENT'`)) as Array<{
        n: number;
      }>
    )[0].n;

  beforeAll(async () => {
    t = await createCaseApp({ overrides: [{ provide: REPORTER_MESSAGE_RATE_LIMITS, useValue: limits }] });
    redis = t.app.get(TRACKING_REDIS);
  }, 120_000);

  afterAll(async () => {
    if (redis) await reset();
    await t?.close();
  });

  beforeEach(reset);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('4º envio da mesma denúncia: 429 TOO_MANY_MESSAGES com Retry-After, sem cofre, sem gravar, sem trilha', async () => {
    const id = await caseReport(t);
    const token = await reporterToken(t, id);
    for (let i = 0; i < 3; i++) await sendAsReporter(t, token, { body: `Mensagem ${i}` }).expect(201);
    const keys = vi.spyOn(t.app.get<KeyService>(KEY_SERVICE), 'decryptDataKey');
    const before = await sentCount();
    const res = await sendAsReporter(t, token, { body: 'Quarta XQZ' }).expect(429);
    expect(res.body.code).toBe('TOO_MANY_MESSAGES');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(keys).not.toHaveBeenCalled();
    expect(await sentCount()).toBe(before);
    expect(await messageRows(t, id)).toHaveLength(3);
    // Corpo inválido também conta (o limite vem antes da validação).
    await sendAsReporter(t, token, { body: '' }).expect(429);

    // Outra denúncia segue.
    const other = await caseReport(t);
    await sendAsReporter(t, await reporterToken(t, other), { body: 'Outra denúncia' }).expect(201);
  });

  it('limite global: o 9º envio (denúncias diferentes) é 429 para qualquer denúncia', async () => {
    for (let i = 0; i < 8; i++) {
      const id = await caseReport(t);
      await sendAsReporter(t, await reporterToken(t, id), { body: `Global ${i}` }).expect(201);
    }
    const id = await caseReport(t);
    const res = await sendAsReporter(t, await reporterToken(t, id), { body: 'Nona' }).expect(429);
    expect(res.body.code).toBe('TOO_MANY_MESSAGES');
  });

  it('chaves no Redis: só a derivação da denúncia e o global, sem id, protocolo, IP ou texto', async () => {
    const id = await caseReport(t);
    await sendAsReporter(t, await reporterToken(t, id), { body: 'Texto XQZ' })
      .set('X-Forwarded-For', '203.0.113.9')
      .set('User-Agent', 'Navegador-XQZ')
      .expect(201);
    const found = (await redis.keys(`throttle:${prefix}:*`)).sort();
    expect(found).toHaveLength(2);
    expect(found).toContain(`throttle:${prefix}:global`);
    expect(found.some((k) => /^throttle:[^:]+:report:[0-9a-f]{64}$/.test(k))).toBe(true);
    const [{ protocol }] = (await t.ds.query(`SELECT protocol FROM reports WHERE id = $1`, [id])) as Array<{
      protocol: string;
    }>;
    for (const key of found) {
      for (const leak of [id, protocol, '203.0.113.9', 'XQZ']) expect(key).not.toContain(leak);
    }
  });

  it('sem credencial: 401 sem contar; Redis indisponível no contador: 503 sem gravar', async () => {
    await request(t.app.getHttpServer()).post(ME_MESSAGES).send({ body: 'x' }).expect(401);
    expect(await redis.keys(`throttle:${prefix}:*`)).toEqual([]);

    const id = await caseReport(t);
    const token = await reporterToken(t, id);
    vi.spyOn(redis, 'eval').mockRejectedValueOnce(new Error('XQZ conexão recusada'));
    const res = await sendAsReporter(t, token, { body: 'Sem Redis' }).expect(503);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(await messageRows(t, id)).toHaveLength(0);
  });

  it('teto de 500 mensagens do denunciante: 409 MESSAGE_LIMIT_REACHED; a equipe continua escrevendo', async () => {
    const manager = await session(t, Role.COMPLIANCE_MANAGER);
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    await t.ds.query(
      `INSERT INTO messages (report_id, author_type, body_enc, created_at)
       SELECT $1, 'REPORTER', '\\x00'::bytea, now() FROM generate_series(1, 500)`,
      [id],
    );
    const res = await sendAsReporter(t, await reporterToken(t, id), { body: 'Quinhentas e uma' }).expect(409);
    expect(res.body.code).toBe('MESSAGE_LIMIT_REACHED');
    expect(await messageRows(t, id)).toHaveLength(500);
    await sendAsStaff(t, manager, id, { body: 'A equipe ainda escreve' }).expect(201);
  });
});
