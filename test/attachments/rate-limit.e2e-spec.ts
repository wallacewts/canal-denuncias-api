import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { KEY_SERVICE } from '../../src/infra/vault/key-service.js';
import { TRACKING_REDIS } from '../../src/modules/public-tracking/tracking-redis.js';
import { caseReport } from '../case-management/support.js';
import {
  attachmentRows,
  auditRows,
  createAttachmentsApp,
  reporterToken,
  uploadAsReporter,
  type AttachmentsApp,
} from './support.js';

const prefix = `reporter-attachments-limit-${randomBytes(4).toString('hex')}`;

describe('Anexos: limite de envio do denunciante (feature 013, US5, D97)', () => {
  let t: AttachmentsApp;

  beforeAll(async () => {
    t = await createAttachmentsApp({
      limits: { prefix, report: { limit: 2, ttlMs: 60_000 }, global: { limit: 5, ttlMs: 60_000 } },
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    const keys = await redis.keys(`throttle:${prefix}:*`);
    if (keys.length > 0) await redis.del(...keys);
    await redis.quit();
    await t?.close();
  });

  it('acima do limite por denúncia → 429 sem antivírus, cofre, storage nem trilha; outra denúncia segue; global vale para todas', async () => {
    const reportId = await caseReport(t);
    const token = await reporterToken(t, reportId);
    const keys = t.app.get(KEY_SERVICE) as { decryptDataKey: (...a: unknown[]) => unknown };
    expect((await uploadAsReporter(t, token, Buffer.from('um'))).status).toBe(201);
    expect((await uploadAsReporter(t, token, Buffer.from('dois'))).status).toBe(201);
    const scans = t.clamd.scans;
    const vault = vi.spyOn(keys, 'decryptDataKey');
    const put = vi.spyOn(t.storage, 'put');
    const rejectedBefore = (await auditRows(t, 'ATTACHMENT_REJECTED')).length;
    const blocked = await uploadAsReporter(t, token, Buffer.from('três'));
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('TOO_MANY_ATTACHMENTS');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.headers['cache-control']).toBe('no-store');
    expect(t.clamd.scans).toBe(scans);
    expect(vault).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect((await auditRows(t, 'ATTACHMENT_REJECTED')).length).toBe(rejectedBefore);
    expect(await attachmentRows(t, reportId)).toHaveLength(2);
    vault.mockRestore();
    put.mockRestore();

    const other = await reporterToken(t, await caseReport(t));
    expect((await uploadAsReporter(t, other, Buffer.from('outra'))).status).toBe(201);
    expect((await uploadAsReporter(t, other, Buffer.from('outra 2'))).status).toBe(201);
    // 5 contados no global (2 + 1 bloqueado + 2): a próxima de qualquer denúncia é barrada.
    const third = await reporterToken(t, await caseReport(t));
    expect((await uploadAsReporter(t, third, Buffer.from('global'))).status).toBe(429);
  });

  it('chaves do Redis só com derivação secreta e o global; sem credencial não conta', async () => {
    const redis = t.app.get<Redis>(TRACKING_REDIS);
    const keys = await redis.keys(`throttle:${prefix}:*`);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key.slice(`throttle:${prefix}:`.length)).toMatch(/^(report:[0-9a-f]{64}|global)$/);
    }
    const before = (await redis.keys(`throttle:${prefix}:*`)).length;
    expect((await uploadAsReporter(t, 'credencial-invalida', Buffer.from('x'))).status).toBe(401);
    expect((await redis.keys(`throttle:${prefix}:*`)).length).toBe(before);
  });
});
