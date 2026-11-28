import { readFile } from 'node:fs/promises';
import type { LoggerService } from '@nestjs/common';
import request from 'supertest';
import { startIdentityWorker, type RunningWorker } from '../../src/identity-worker/bootstrap.js';
import type { IdentityKeys } from '../../src/identity-worker/identity-key.client.js';
import { parseWorkerEnv } from '../../src/identity-worker/worker-env.schema.js';
import { createCaseApp, DESCRIPTION, type CaseApp } from '../case-management/support.js';
import { loadLocalEnv } from '../support/db-urls.js';
import { identityWorkerDatabaseUrl, issueIdentityTls, type IdentityTlsFiles } from '../support/identity-tls.js';
import { createSuiteDatabase, type SuiteDatabase } from '../support/test-database.js';
import { applyTestEnv } from '../support/test-env.js';
import { vaultAdmin } from '../support/vault-admin.js';
import type { CreateTestAppOptions } from '../support/test-app.js';

export const PUBLIC_REPORTS = '/api/public/v1/reports';
export const REVEAL_REQUESTS = '/api/admin/v1/identity-reveal-requests';
export const JUSTIFICATION =
  'Preciso ouvir a pessoa que denunciou para confirmar datas e sistemas citados no relato. XQZ '.repeat(1);

/** Log do worker em memória (para os testes de não vazamento). */
export class WorkerLogs implements LoggerService {
  readonly lines: string[] = [];
  private push(level: string, message: unknown, rest: unknown[]) {
    this.lines.push(JSON.stringify({ level, message, rest }));
  }
  log(message: unknown, ...rest: unknown[]) {
    this.push('log', message, rest);
  }
  error(message: unknown, ...rest: unknown[]) {
    this.push('error', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]) {
    this.push('warn', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]) {
    this.push('debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]) {
    this.push('verbose', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]) {
    this.push('fatal', message, rest);
  }
  text(): string {
    return this.lines.join('\n');
  }
}

/** Token do Vault com a política de dev do identity-worker (a mesma do AppRole, conferida com a de produção). */
async function workerVaultToken(): Promise<string> {
  const policy = await readFile(new URL('../../docker/vault/identity-worker-dev-policy.hcl', import.meta.url), 'utf8');
  const put = await vaultAdmin('PUT', 'sys/policies/acl/test-identity-worker-dev', { policy });
  if (put.status !== 204) throw new Error(`Vault de teste: política do worker (${put.status})`);
  const { data } = await vaultAdmin<{ auth: { client_token: string } }>('POST', 'auth/token/create', {
    policies: ['test-identity-worker-dev'],
    no_default_policy: true,
    ttl: '30m',
  });
  return data.auth.client_token;
}

export interface TestWorker {
  worker: RunningWorker;
  logs: WorkerLogs;
  tls: IdentityTlsFiles;
  url: string;
}

/** identity-worker real, em processo: certificados do PKI de teste, perfil `app_identity_worker` e token próprio. */
export async function startTestWorker(
  database: SuiteDatabase,
  options: { tls?: IdentityTlsFiles; keys?: IdentityKeys } = {},
): Promise<TestWorker> {
  const tls = options.tls ?? (await issueIdentityTls());
  const logs = new WorkerLogs();
  const env = parseWorkerEnv({
    NODE_ENV: 'test',
    IDENTITY_WORKER_HOST: '127.0.0.1',
    IDENTITY_WORKER_PORT: '0',
    IDENTITY_WORKER_DATABASE_URL: identityWorkerDatabaseUrl(database.name),
    VAULT_ADDR: process.env.VAULT_ADDR ?? 'http://localhost:8200',
    VAULT_TOKEN: await workerVaultToken(),
    IDENTITY_WORKER_TLS_CA_FILE: tls.ca,
    IDENTITY_WORKER_TLS_CERT_FILE: tls.serverCert,
    IDENTITY_WORKER_TLS_KEY_FILE: tls.serverKey,
  });
  const worker = await startIdentityWorker(env, logs, { keys: options.keys });
  return { worker, logs, tls, url: `https://localhost:${worker.port}` };
}

/** Aponta a API da suíte para o worker (antes de criar o app: o ambiente é lido na inicialização). */
export function pointApiToWorker(tls: IdentityTlsFiles, url: string): void {
  process.env.IDENTITY_WORKER_URL = url;
  process.env.IDENTITY_WORKER_CA_FILE = tls.ca;
  process.env.IDENTITY_WORKER_CERT_FILE = tls.clientCert;
  process.env.IDENTITY_WORKER_KEY_FILE = tls.clientKey;
}

export type IdentityApp = CaseApp & { worker: TestWorker; stopWorker(): Promise<void> };

/**
 * App do cofre de identidade: banco da suíte, worker real apontado para ele e o app da gestão do caso (sessões reais,
 * AppRole da API, `REPORTS_CLOCK` controlado).
 */
export async function createIdentityApp(
  extra: Pick<CreateTestAppOptions, 'imports' | 'overrides'> = {},
): Promise<IdentityApp> {
  loadLocalEnv();
  applyTestEnv();
  const database = await createSuiteDatabase();
  const worker = await startTestWorker(database);
  pointApiToWorker(worker.tls, worker.url);
  const t = await createCaseApp({ ...extra, database });
  let stopped = false;
  const stopWorker = async () => {
    if (stopped) return;
    stopped = true;
    await worker.worker.close();
  };
  const close = t.close.bind(t);
  return Object.assign(t, {
    worker,
    stopWorker,
    close: async () => {
      await stopWorker();
      await close();
      await database.drop();
    },
  });
}

export interface IdentityBody {
  name?: string;
  jobTitle?: string;
  contact?: string;
  [extra: string]: unknown;
}

/** Corpo mínimo válido do envio (feature 009), com ou sem identificação. */
export function submission(identity?: IdentityBody): Record<string, unknown> {
  return {
    reporterType: 'EMPLOYEE',
    categoryCode: 'DATA_LEAK',
    description: DESCRIPTION,
    ...(identity ? { identity } : {}),
  };
}

export const submit = (t: CaseApp, body: Record<string, unknown>) =>
  request(t.app.getHttpServer()).post(PUBLIC_REPORTS).send(body);

/** Envia pelo caminho real e devolve o id da denúncia. */
export async function identifiedReport(t: CaseApp, identity: IdentityBody = { name: 'Ana Souza' }): Promise<string> {
  const res = await submit(t, submission(identity)).expect(201);
  const [{ id }] = (await t.ds.query(`SELECT id::text AS id FROM reports WHERE protocol = $1`, [
    (res.body as { protocol: string }).protocol,
  ])) as Array<{ id: string }>;
  return id;
}

export interface AuditRow {
  action: string;
  actor_type: string;
  actor_user_id: string | null;
  resource_type: string;
  resource_id: string | null;
  result: string;
  metadata: Record<string, unknown> | null;
}

export async function auditRows(t: CaseApp, actions: string[]): Promise<AuditRow[]> {
  return (await t.ds.query(
    `SELECT action, actor_type::text, actor_user_id::text, resource_type, resource_id, result::text, metadata
       FROM audit_logs WHERE action = ANY($1) ORDER BY id`,
    [actions],
  )) as AuditRow[];
}

type Who = { cookie: string };

export const requestReveal = (
  t: CaseApp,
  who: Who,
  reportId: string,
  body: unknown = { justification: JUSTIFICATION },
) =>
  request(t.app.getHttpServer())
    .post(`/api/admin/v1/reports/${reportId}/identity-reveal-requests`)
    .set('Cookie', who.cookie)
    .send(body as object);

export const reportRequests = (t: CaseApp, who: Who, reportId: string) =>
  request(t.app.getHttpServer())
    .get(`/api/admin/v1/reports/${reportId}/identity-reveal-requests`)
    .set('Cookie', who.cookie);

export const dpoQueue = (t: CaseApp, who: Who, query = '') =>
  request(t.app.getHttpServer()).get(`${REVEAL_REQUESTS}${query}`).set('Cookie', who.cookie);

export const decide = (t: CaseApp, who: Who, requestId: string, decision: 'approval' | 'rejection') =>
  request(t.app.getHttpServer()).post(`${REVEAL_REQUESTS}/${requestId}/${decision}`).set('Cookie', who.cookie);

export const revealIdentity = (t: CaseApp, who: Who, requestId: string) =>
  request(t.app.getHttpServer()).get(`${REVEAL_REQUESTS}/${requestId}/identity`).set('Cookie', who.cookie);

export interface RequestRow {
  id: string;
  report_id: string;
  requested_by_id: string;
  status: string;
  decided_by_id: string | null;
  decided_at: Date | null;
  expires_at: Date | null;
  justification_enc: Buffer;
}

export async function requestRow(t: CaseApp, id: string): Promise<RequestRow> {
  const [row] = (await t.ds.query(
    `SELECT id::text, report_id::text, requested_by_id::text, status::text, decided_by_id::text, decided_at,
            expires_at, justification_enc
       FROM identity_reveal_requests WHERE id = $1`,
    [id],
  )) as RequestRow[];
  return row;
}
