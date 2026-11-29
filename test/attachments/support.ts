import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { ClamavClient } from '../../src/infra/antivirus/clamav.client.js';
import { StorageService } from '../../src/infra/storage/storage.service.js';
import { REPORTER_ATTACHMENT_RATE_LIMITS } from '../../src/modules/attachments/reporter-attachment-rate-limits.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { newRecordId } from '../../src/modules/crypto/record-id.js';
import { createDecryptStream, createEncryptStream } from '../../src/modules/crypto/stream-cipher.js';
import { REPORTER_MESSAGE_RATE_LIMITS } from '../../src/modules/messages/reporter-message-rate-limits.js';
import { ADMIN_REPORTS, createCaseApp, type CaseApp } from '../case-management/support.js';
import { looseMessageLimits } from '../messages/support.js';
import { startFakeClamd, type FakeClamd, type FakeClamdOptions } from '../support/fake-clamd.js';
import { cryptoDeps } from '../support/factories.js';
import type { CreateTestAppOptions } from '../support/test-app.js';
import type { StaffSession } from '../users/support.js';

export { reporterToken } from '../messages/support.js';

export const ME_ATTACHMENTS = '/api/public/v1/me/attachments';

export type AttachmentsApp = CaseApp & { clamd: FakeClamd; storage: StorageService; bucket: string };

/** Limite folgado com prefixo aleatório (o Redis é compartilhado com a API de dev e com as outras suítes). */
export function looseAttachmentLimits() {
  return {
    prefix: `reporter-attachments-test-${randomBytes(4).toString('hex')}`,
    report: { limit: 1_000_000, ttlMs: 60_000 },
    global: { limit: 1_000_000, ttlMs: 60_000 },
  };
}

/**
 * App dos anexos: o da gestão do caso (sessões reais, Vault com o AppRole da API, relógio das denúncias), um `clamd`
 * falso em porta própria, bucket só desta suíte e limites folgados. `limits` substitui o limite de envio (teste dele);
 * `clamd` repassa as opções do antivírus falso (o teste de memória não guarda o arquivo, feature 017).
 */
export async function createAttachmentsApp(
  options: Pick<CreateTestAppOptions, 'overrides'> & { limits?: unknown; clamd?: FakeClamdOptions } = {},
): Promise<AttachmentsApp> {
  const clamd = await startFakeClamd('scan', options.clamd);
  const bucket = `anexos-${randomUUID().slice(0, 8)}`;
  process.env.S3_BUCKET = bucket;
  const t = await createCaseApp({
    overrides: [
      { provide: ClamavClient, useValue: new ClamavClient({ host: '127.0.0.1', port: clamd.port, timeoutMs: 1500 }) },
      { provide: REPORTER_ATTACHMENT_RATE_LIMITS, useValue: options.limits ?? looseAttachmentLimits() },
      { provide: REPORTER_MESSAGE_RATE_LIMITS, useValue: looseMessageLimits() },
      ...(options.overrides ?? []),
    ],
  });
  const storage = t.app.get(StorageService);
  await storage.ensureBucket();
  const close = t.close.bind(t);
  return Object.assign(t, {
    clamd,
    storage,
    bucket,
    close: async () => {
      await storage.dropBucketForTests().catch(() => undefined);
      await close();
      await clamd.close();
    },
  });
}

export function uploadAsReporter(
  t: AttachmentsApp,
  token: string,
  file: Buffer | null,
  options: { filename?: string; contentType?: string; messageId?: string; extra?: Record<string, string> } = {},
) {
  let req = request(t.app.getHttpServer()).post(ME_ATTACHMENTS).set('Authorization', `Bearer ${token}`);
  if (options.messageId !== undefined) req = req.field('messageId', options.messageId);
  for (const [k, v] of Object.entries(options.extra ?? {})) req = req.field(k, v);
  if (file) {
    req = req.attach('file', file, {
      filename: options.filename ?? 'arquivo.bin',
      contentType: options.contentType ?? 'application/octet-stream',
    });
  }
  return req;
}

export function uploadAsStaff(
  t: AttachmentsApp,
  who: StaffSession,
  reportId: string,
  file: Buffer | null,
  options: { filename?: string; messageId?: string } = {},
) {
  let req = request(t.app.getHttpServer()).post(`${ADMIN_REPORTS}/${reportId}/attachments`).set('Cookie', who.cookie);
  if (options.messageId !== undefined) req = req.field('messageId', options.messageId);
  if (file) req = req.attach('file', file, { filename: options.filename ?? 'arquivo.bin' });
  return req;
}

/** Corpo binário do download, montado num Buffer (supertest com parser próprio). */
export function binary(req: request.Test): request.Test {
  return req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
}

export const listAsReporter = (t: AttachmentsApp, token: string) =>
  request(t.app.getHttpServer()).get(ME_ATTACHMENTS).set('Authorization', `Bearer ${token}`);

export const downloadAsReporter = (t: AttachmentsApp, token: string, publicId: string) =>
  binary(
    request(t.app.getHttpServer()).get(`${ME_ATTACHMENTS}/${publicId}/content`).set('Authorization', `Bearer ${token}`),
  );

export const listAsStaff = (t: AttachmentsApp, who: StaffSession, reportId: string) =>
  request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${reportId}/attachments`).set('Cookie', who.cookie);

export const downloadAsStaff = (t: AttachmentsApp, who: StaffSession, reportId: string, attachmentId: string) =>
  binary(
    request(t.app.getHttpServer())
      .get(`${ADMIN_REPORTS}/${reportId}/attachments/${attachmentId}/content`)
      .set('Cookie', who.cookie),
  );

export interface AttachmentRow {
  id: string;
  message_id: string | null;
  uploaded_by_type: string;
  uploaded_by_id: string | null;
  reporter_seq: number | null;
  storage_key: string;
  original_name_enc: Buffer | null;
  mime_type: string;
  size_bytes: number;
  ciphertext_hash: string;
  scan_status: string;
}

export async function attachmentRows(t: AttachmentsApp, reportId: string): Promise<AttachmentRow[]> {
  return (await t.ds.query(
    `SELECT id::text, message_id::text, uploaded_by_type::text, uploaded_by_id::text, reporter_seq, storage_key,
            original_name_enc, mime_type, size_bytes, ciphertext_hash, scan_status::text
       FROM attachments WHERE report_id = $1 ORDER BY created_at, id`,
    [reportId],
  )) as AttachmentRow[];
}

export async function storedObject(t: AttachmentsApp, key: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of await t.storage.get(key)) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

export async function objectExists(t: AttachmentsApp, key: string): Promise<boolean> {
  return (await t.storage.head(key)) !== null;
}

async function wrappedDek(t: AttachmentsApp, reportId: string): Promise<string> {
  const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
    reportId,
  ])) as Array<{ wrapped: Buffer }>;
  return wrapped.toString('utf8');
}

/** Decifra o objeto guardado com a DEK da denúncia e a AAD do anexo (prova da cifragem por anexo). */
export async function decryptObject(t: AttachmentsApp, reportId: string, attachmentId: string, key: string) {
  const sealed = await storedObject(t, key);
  const deps = cryptoDeps(t.app);
  return deps.dataKeys.withReportKey(await wrappedDek(t, reportId), async (dek) => {
    const decrypt = createDecryptStream(dek, encryptionContext('attachments.object', attachmentId));
    const chunks: Buffer[] = [];
    decrypt.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((resolve, reject) => {
      decrypt.on('end', resolve);
      decrypt.on('error', reject);
    });
    decrypt.end(sealed);
    await done;
    return Buffer.concat(chunks);
  });
}

/**
 * Anexo preparado direto (sem o pipeline): objeto cifrado de verdade no storage e linha coerente com os CHECKs. Para a
 * equipe, o nome vai cifrado; para o denunciante, o próximo número.
 */
export async function createAttachment(
  t: AttachmentsApp,
  options: {
    reportId: string;
    content?: Buffer;
    mimeType?: string;
    uploader?: { type: 'REPORTER' } | { type: 'STAFF'; userId: string; name?: string };
    messageId?: string | null;
    createdAt?: Date;
  },
): Promise<{ id: string; storageKey: string }> {
  const id = newRecordId();
  const storageKey = randomUUID();
  const content = options.content ?? Buffer.from(`conteúdo do anexo ${id}`);
  const uploader = options.uploader ?? { type: 'REPORTER' as const };
  const deps = cryptoDeps(t.app);
  const { hash, nameEnc } = await deps.dataKeys.withReportKey(await wrappedDek(t, options.reportId), async (dek) => {
    const enc = createEncryptStream(dek, encryptionContext('attachments.object', id));
    const put = t.storage.put(storageKey, enc.stream);
    enc.stream.end(content);
    await put;
    const name =
      uploader.type === 'STAFF'
        ? deps.records.sealText(dek, encryptionContext('attachments.original_name_enc', id), uploader.name ?? 'doc.txt')
        : null;
    return { hash: enc.ciphertextSha256(), nameEnc: name };
  });
  await t.ds.query(
    `INSERT INTO attachments (id, report_id, message_id, uploaded_by_type, uploaded_by_id, reporter_seq, storage_key,
                              original_name_enc, mime_type, size_bytes, ciphertext_hash, scan_status, created_at)
     VALUES ($1, $2, $3, $4::actor_type, $5, CASE WHEN $4 = 'REPORTER'
               THEN (SELECT COALESCE(max(reporter_seq), 0) + 1 FROM attachments WHERE report_id = $2) END,
             $6, $7, $8, $9, $10, 'CLEAN', COALESCE($11::timestamptz, now()))`,
    [
      id,
      options.reportId,
      options.messageId ?? null,
      uploader.type,
      uploader.type === 'STAFF' ? uploader.userId : null,
      storageKey,
      nameEnc,
      options.mimeType ?? 'text/plain',
      content.length,
      hash,
      options.createdAt ?? null,
    ],
  );
  return { id, storageKey };
}

export async function auditRows(t: AttachmentsApp, action: string) {
  return (await t.ds.query(
    `SELECT actor_type::text AS actor_type, actor_user_id::text AS actor_user_id, ip, user_agent, resource_type,
            resource_id, result::text AS result, metadata
       FROM audit_logs WHERE action = $1 ORDER BY id`,
    [action],
  )) as Array<{
    actor_type: string;
    actor_user_id: string | null;
    ip: string | null;
    user_agent: string | null;
    resource_type: string;
    resource_id: string;
    result: string;
    metadata: Record<string, unknown> | null;
  }>;
}
