import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../src/config/env.schema.js';
import {
  IdentityServiceUnavailable,
  IdentityWorkerClient,
} from '../../src/modules/identity-vault/worker-client/identity-worker.client.js';
import { loadLocalEnv } from '../support/db-urls.js';
import { withRole } from '../support/db-roles.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';
import { startTestWorker, type TestWorker } from './support.js';

interface Reply {
  status: number;
  body: string;
}

/**
 * Canal API ↔ identity-worker (feature 014, T010/T012, D101): só cliente com certificado da CA do canal e com o nome
 * da API; rotas, tamanho e corpo fechados; erros só com código; o cliente da API falha fechado.
 */
describe('Canal com o identity-worker (e2e)', () => {
  let db: SuiteDatabase;
  let w: TestWorker;

  const call = async (
    path: string,
    body: unknown,
    options: { cert?: string; key?: string; method?: string; raw?: string } = {},
  ): Promise<Reply> => {
    const [ca, cert, key] = await Promise.all([
      readFile(w.tls.ca),
      options.cert ? readFile(options.cert) : undefined,
      options.key ? readFile(options.key) : undefined,
    ]);
    const data = options.raw ?? JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = httpsRequest(
        new URL(path, w.url),
        {
          method: options.method ?? 'POST',
          ca,
          cert,
          key,
          headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  };
  const asApi = (path: string, body: unknown, extra: { method?: string; raw?: string } = {}) =>
    call(path, body, { cert: w.tls.clientCert, key: w.tls.clientKey, ...extra });

  const clientFor = (env: Partial<Env>) =>
    new IdentityWorkerClient({
      get: (name: keyof Env) =>
        (({ IDENTITY_WORKER_TIMEOUT_MS: 3000, ...env }) as Record<string, unknown>)[name as string],
    } as unknown as ConfigService<Env, true>);

  beforeAll(async () => {
    loadLocalEnv();
    applyTestEnv();
    db = await createSuiteDatabase();
    w = await startTestWorker(db);
  }, 120_000);

  afterAll(async () => {
    await w?.worker.close();
    await db?.drop();
  });

  it('recusa a conexão sem certificado de cliente', async () => {
    await expect(call('/v1/seal', {})).rejects.toThrow();
  });

  it('recusa certificado válido da CA com outro nome, sem processar', async () => {
    const res = await call(
      '/v1/seal',
      { reportId: randomUUID(), identity: { name: 'XQZ' } },
      { cert: w.tls.otherClientCert, key: w.tls.otherClientKey },
    );
    expect(res.status).toBe(403);
    expect(JSON.parse(res.body)).toEqual({ code: 'CLIENT_NOT_ALLOWED' });
  });

  it('só POST nas duas rotas; corpo inválido ou grande demais é recusado sem eco', async () => {
    expect((await asApi('/v1/seal', {}, { method: 'GET' })).status).toBe(404);
    expect((await asApi('/v1/outra', {})).status).toBe(404);
    const invalid = await asApi('/v1/seal', { reportId: randomUUID(), identity: { name: 'XQZ', cpf: 'XQZ' } });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toBe('{"code":"INVALID_REQUEST"}');
    expect((await asApi('/v1/seal', null, { raw: '{"XQZ' })).body).not.toContain('XQZ');
    const big = await asApi('/v1/seal', { reportId: randomUUID(), identity: { name: 'X'.repeat(20_000) } });
    expect(big.status).toBe(413);
  });

  it('lacra, devolve só o lacre e registra IDENTITY_SEALED como sistema, sem gravar a identificação', async () => {
    const reportId = randomUUID();
    const res = await asApi('/v1/seal', { reportId, identity: { name: 'Ana XQZ', contact: 'ramal XQZ' } });
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body) as { wrappedDek: string; payloadEnc: string };
    expect(Object.keys(body).sort()).toEqual(['payloadEnc', 'wrappedDek']);
    expect(body.wrappedDek).toMatch(/^vault:v\d+:/);
    expect(res.body).not.toContain('XQZ');
    const rows = await withRole(
      db,
      'superuser',
      async (c) =>
        (
          await c.query(
            `SELECT actor_type::text, actor_user_id, resource_type, result::text, metadata FROM audit_logs
            WHERE action = 'IDENTITY_SEALED' AND resource_id = $1`,
            [reportId],
          )
        ).rows,
    );
    expect(rows).toEqual([
      { actor_type: 'SYSTEM', actor_user_id: null, resource_type: 'identity', result: 'SUCCESS', metadata: null },
    ]);
    const stored = await withRole(
      db,
      'superuser',
      async (c) =>
        (await c.query(`SELECT count(*)::int AS n FROM reporter_identities WHERE report_id = $1`, [reportId])).rows,
    );
    expect(stored).toEqual([{ n: 0 }]);
    expect(w.logs.text()).not.toContain('XQZ');
  });

  it('o cliente da API lacra pelo canal e falha fechado (503) sem configuração, sem worker ou com CA errada', async () => {
    const ok = clientFor({
      IDENTITY_WORKER_URL: w.url,
      IDENTITY_WORKER_CA_FILE: w.tls.ca,
      IDENTITY_WORKER_CERT_FILE: w.tls.clientCert,
      IDENTITY_WORKER_KEY_FILE: w.tls.clientKey,
    });
    const sealed = await ok.seal(randomUUID(), { name: 'Ana' });
    expect(sealed.payloadEnc.length).toBeGreaterThan(29);

    const failures = [
      clientFor({}),
      clientFor({
        IDENTITY_WORKER_URL: 'https://localhost:1',
        IDENTITY_WORKER_CA_FILE: w.tls.ca,
        IDENTITY_WORKER_CERT_FILE: w.tls.clientCert,
        IDENTITY_WORKER_KEY_FILE: w.tls.clientKey,
      }),
      clientFor({
        IDENTITY_WORKER_URL: w.url,
        IDENTITY_WORKER_CA_FILE: w.tls.clientCert,
        IDENTITY_WORKER_CERT_FILE: w.tls.clientCert,
        IDENTITY_WORKER_KEY_FILE: w.tls.clientKey,
      }),
      clientFor({
        IDENTITY_WORKER_URL: w.url,
        IDENTITY_WORKER_CA_FILE: w.tls.ca,
        IDENTITY_WORKER_CERT_FILE: w.tls.otherClientCert,
        IDENTITY_WORKER_KEY_FILE: w.tls.otherClientKey,
      }),
    ];
    for (const client of failures) {
      const error = (await client.seal(randomUUID(), { name: 'XQZ' }).catch((e: unknown) => e)) as Error;
      expect(error).toBeInstanceOf(IdentityServiceUnavailable);
      expect(JSON.stringify(error)).not.toContain('XQZ');
    }
  });
});
