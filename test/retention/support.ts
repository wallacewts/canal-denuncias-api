import request from 'supertest';
import { RetentionPurgeService } from '../../src/modules/retention/retention-purge.service.js';
import { createAttachment, createAttachmentsApp, objectExists, type AttachmentsApp } from '../attachments/support.js';
import { ADMIN_REPORTS, DAY } from '../case-management/support.js';
import { blockReport, createMessage } from '../support/factories.js';

export { ADMIN_REPORTS, DAY } from '../case-management/support.js';

export const UPCOMING = '/api/admin/v1/retention/upcoming';
export const legalHoldUrl = (id: string) => `${ADMIN_REPORTS}/${id}/legal-hold`;
export const DESCRIPTION = 'Relato de teste da retenção, com o tamanho mínimo exigido pelo formulário. XQZ '.repeat(2);

export type RetentionApp = AttachmentsApp;

/**
 * App da retenção: o dos anexos (sessões reais, Vault com o AppRole da API, relógio das denúncias, storage com bucket
 * próprio, `clamd` falso), com o processador da fila `maintenance` no processo do teste (prefixo `test-<pid>`).
 */
export function createRetentionApp(): Promise<RetentionApp> {
  return createAttachmentsApp();
}

export interface SubmittedReport {
  id: string;
  protocol: string;
  accessKey: string;
}

/** Envia uma denúncia pela rota pública real (protocolo e chave do denunciante). */
export async function submit(t: RetentionApp): Promise<SubmittedReport> {
  const res = await request(t.app.getHttpServer())
    .post('/api/public/v1/reports')
    .send({ reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: DESCRIPTION })
    .expect(201);
  const [row] = (await t.ds.query(`SELECT id::text AS id FROM reports WHERE protocol = $1`, [
    res.body.protocol,
  ])) as Array<{ id: string }>;
  return { id: row.id, protocol: res.body.protocol as string, accessKey: res.body.accessKey as string };
}

/**
 * Leva a denúncia a encerrada (CHECKs da 011) com a data de expurgo relativa ao relógio das denúncias: negativo =
 * vencida há N dias.
 */
export async function closeWithRetention(
  t: RetentionApp,
  id: string,
  daysFromNow: number,
  status: 'INVALID' | 'CONCLUDED' = 'INVALID',
): Promise<Date> {
  const now = t.reportsClock.now();
  const retention = new Date(now.getTime() + daysFromNow * DAY);
  await t.ds.query(
    `UPDATE reports SET status = $2::report_status, outcome = $3::report_outcome, due_at = NULL,
            closed_at = $4, retention_until = $5
      WHERE id = $1`,
    [id, status, status === 'CONCLUDED' ? 'UNSUBSTANTIATED' : null, new Date(now.getTime() - 400 * DAY), retention],
  );
  return retention;
}

/** Envia e encerra: denúncia vencida (ou com prazo futuro) sem nada além do relato. */
export async function closedReport(t: RetentionApp, daysFromNow = -1): Promise<SubmittedReport> {
  const report = await submit(t);
  await closeWithRetention(t, report.id, daysFromNow);
  return report;
}

export interface Populated {
  storageKeys: string[];
  counts: { attachments: number; messages: number; notes: number; revealRequests: number; identity: number };
}

/**
 * Preenche tudo o que o expurgo apaga: mensagens (com anexo ligado), nota, anexos reais no storage (do denunciante e da
 * equipe, com nome cifrado), bloqueio com motivo, justificativa no histórico, identificação e pedido de revelação.
 */
export async function populate(t: RetentionApp, reportId: string, staffId: string): Promise<Populated> {
  const messageId = await createMessage(t.ds, { reportId, authorType: 'STAFF', authorUserId: staffId });
  await createMessage(t.ds, { reportId, authorType: 'REPORTER' });
  const a1 = await createAttachment(t, { reportId });
  const a2 = await createAttachment(t, {
    reportId,
    uploader: { type: 'STAFF', userId: staffId, name: 'planilha-XQZ.pdf' },
    messageId,
  });
  await t.ds.query(`INSERT INTO internal_notes (report_id, author_id, body_enc) VALUES ($1, $2, $3)`, [
    reportId,
    staffId,
    Buffer.from('nota cifrada'),
  ]);
  await blockReport(t.ds, reportId, staffId, staffId, { reasonEnc: Buffer.from('motivo cifrado') });
  await t.ds.query(
    `INSERT INTO report_status_history (report_id, from_status, to_status, actor_type, actor_user_id,
                                        justification_enc)
     VALUES ($1, 'IN_TRIAGE', 'INVALID', 'STAFF', $2, $3)`,
    [reportId, staffId, Buffer.from('justificativa cifrada')],
  );
  await t.ds.query(`INSERT INTO reporter_identities (report_id, wrapped_dek, payload_enc) VALUES ($1, $2, $3)`, [
    reportId,
    Buffer.from('dek da identificação'),
    Buffer.from('identificação lacrada'),
  ]);
  await t.ds.query(`UPDATE reports SET has_identity = true WHERE id = $1`, [reportId]);
  await t.ds.query(
    `INSERT INTO identity_reveal_requests (report_id, requested_by_id, justification_enc) VALUES ($1, $2, $3)`,
    [reportId, staffId, Buffer.from('pedido cifrado')],
  );
  return {
    storageKeys: [a1.storageKey, a2.storageKey],
    counts: { attachments: 2, messages: 2, notes: 1, revealRequests: 1, identity: 1 },
  };
}

/** Quantas linhas de conteúdo a denúncia ainda tem, por tabela. */
export async function contentCounts(t: RetentionApp, reportId: string): Promise<Record<string, number>> {
  const tables = [
    'attachments',
    'messages',
    'internal_notes',
    'report_access_blocks',
    'report_legal_hold_events',
    'identity_reveal_requests',
  ];
  const out: Record<string, number> = {};
  for (const table of tables) {
    const [{ n }] = (await t.ds.query(`SELECT count(*)::int AS n FROM ${table} WHERE report_id = $1`, [
      reportId,
    ])) as Array<{ n: number }>;
    out[table] = n;
  }
  // O perfil da API não lê o lacre da identificação, mas lê `report_id` (D104).
  const [{ n }] = (await t.ds.query(`SELECT count(*)::int AS n FROM reporter_identities WHERE report_id = $1`, [
    reportId,
  ])) as Array<{ n: number }>;
  out.reporter_identities = n;
  const [{ j }] = (await t.ds.query(
    `SELECT count(*)::int AS j FROM report_status_history WHERE report_id = $1 AND justification_enc IS NOT NULL`,
    [reportId],
  )) as Array<{ j: number }>;
  out.justifications = j;
  return out;
}

export async function objectsLeft(t: RetentionApp, keys: string[]): Promise<number> {
  let left = 0;
  for (const key of keys) if (await objectExists(t, key)) left++;
  return left;
}

export interface RetentionRow {
  status: string;
  outcome: string | null;
  reporter_type: string;
  category_id: string;
  protocol: string;
  has_identity: boolean;
  received_at: Date;
  closed_at: Date | null;
  retention_until: Date | null;
  legal_hold: boolean;
  shredding_started_at: Date | null;
  shredded_at: Date | null;
  access_key_hash: string;
  content_enc: Buffer | null;
  wrapped_dek: Buffer | null;
}

export async function retentionRow(t: RetentionApp, id: string): Promise<RetentionRow> {
  const [row] = (await t.ds.query(
    `SELECT status::text, outcome::text, reporter_type::text, category_id::text, protocol, has_identity, received_at,
            closed_at, retention_until, legal_hold, shredding_started_at, shredded_at, access_key_hash, content_enc,
            wrapped_dek
       FROM reports WHERE id = $1`,
    [id],
  )) as RetentionRow[];
  return row;
}

export const runPurge = (t: RetentionApp) => t.app.get(RetentionPurgeService).run();

export const putHold = (t: RetentionApp, who: { cookie: string }, id: string, body: object) =>
  request(t.app.getHttpServer()).put(legalHoldUrl(id)).set('Cookie', who.cookie).send(body);

export const getHold = (t: RetentionApp, who: { cookie: string }, id: string) =>
  request(t.app.getHttpServer()).get(legalHoldUrl(id)).set('Cookie', who.cookie);

export const upcoming = (t: RetentionApp, who: { cookie: string }, query = '') =>
  request(t.app.getHttpServer()).get(`${UPCOMING}${query}`).set('Cookie', who.cookie);

export async function actions(t: RetentionApp, action: string): Promise<Array<Record<string, unknown>>> {
  return (await t.ds.query(
    `SELECT action, resource_type::text, resource_id, actor_type::text, actor_user_id::text, metadata
       FROM audit_logs WHERE action = $1 ORDER BY id`,
    [action],
  )) as Array<Record<string, unknown>>;
}
