import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { REPORTER_MESSAGE_RATE_LIMITS } from '../../src/modules/messages/reporter-message-rate-limits.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import { ADMIN_REPORTS, createCaseApp, type CaseApp } from '../case-management/support.js';
import { cryptoDeps } from '../support/factories.js';
import type { CreateTestAppOptions } from '../support/test-app.js';
import type { StaffSession } from '../users/support.js';

export const ME_MESSAGES = '/api/public/v1/me/messages';
export const ME_REPORT = '/api/public/v1/me/report';

/** Números folgados e prefixo aleatório: o Redis é compartilhado com a API de dev e com as outras suítes. */
export function looseMessageLimits() {
  return {
    prefix: `reporter-messages-test-${randomBytes(4).toString('hex')}`,
    report: { limit: 1_000_000, ttlMs: 60_000 },
    global: { limit: 1_000_000, ttlMs: 60_000 },
  };
}

/** App das mensagens: o da gestão do caso (sessões reais, relógio das denúncias) com o limite de envio folgado. */
export function createMessagesApp(extra: Pick<CreateTestAppOptions, 'imports' | 'overrides'> = {}): Promise<CaseApp> {
  return createCaseApp({
    imports: extra.imports,
    overrides: [{ provide: REPORTER_MESSAGE_RATE_LIMITS, useValue: looseMessageLimits() }, ...(extra.overrides ?? [])],
  });
}

/** Credencial real do denunciante para a denúncia (mesmo serviço da abertura do acesso, sem gastar um argon2id). */
export async function reporterToken(t: CaseApp, reportId: string): Promise<string> {
  return (await t.app.get(ReporterSessions).issue(reportId)).token;
}

export const sendAsReporter = (t: CaseApp, token: string, body: unknown) =>
  request(t.app.getHttpServer())
    .post(ME_MESSAGES)
    .set('Authorization', `Bearer ${token}`)
    .send(body as object);

export const readAsReporter = (t: CaseApp, token: string) =>
  request(t.app.getHttpServer()).get(ME_MESSAGES).set('Authorization', `Bearer ${token}`);

export const sendAsStaff = (t: CaseApp, who: StaffSession, reportId: string, body: unknown) =>
  request(t.app.getHttpServer())
    .post(`${ADMIN_REPORTS}/${reportId}/messages`)
    .set('Cookie', who.cookie)
    .send(body as object);

export const readAsStaff = (t: CaseApp, who: StaffSession, reportId: string, query = '') =>
  request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${reportId}/messages${query}`).set('Cookie', who.cookie);

export interface MessageRow {
  id: string;
  author_type: string;
  author_user_id: string | null;
  body_enc: Buffer;
  read_at: Date | null;
  created_at: Date;
}

export async function messageRows(t: CaseApp, reportId: string): Promise<MessageRow[]> {
  return (await t.ds.query(
    `SELECT id::text, author_type::text, author_user_id::text, body_enc, read_at, created_at
       FROM messages WHERE report_id = $1 ORDER BY created_at, id`,
    [reportId],
  )) as MessageRow[];
}

/** Abre o texto gravado com a DEK da denúncia e a AAD da mensagem (prova da cifragem por mensagem). */
export async function openBody(t: CaseApp, reportId: string, messageId: string, sealed: Buffer): Promise<string> {
  const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
    reportId,
  ])) as Array<{ wrapped: Buffer }>;
  const deps = cryptoDeps(t.app);
  return deps.dataKeys.withReportKey(wrapped.toString('utf8'), (dek) =>
    deps.records.openText(dek, encryptionContext('messages.body_enc', messageId), sealed),
  );
}

/** Cifra um texto como a API cifra, para preparar mensagens com corpo real. */
export async function sealBody(t: CaseApp, reportId: string, messageId: string, text: string): Promise<Buffer> {
  const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
    reportId,
  ])) as Array<{ wrapped: Buffer }>;
  const deps = cryptoDeps(t.app);
  return deps.dataKeys.withReportKey(wrapped.toString('utf8'), (dek) =>
    deps.records.sealText(dek, encryptionContext('messages.body_enc', messageId), text),
  );
}
