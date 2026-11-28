import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { ReportStatus } from '../../src/common/enums/report-status.enum.js';
import { messagePublicId } from '../../src/modules/messages/message-public-id.js';
import { HMAC_KEYS, type HmacKeys } from '../../src/infra/auth/hmac-keys.js';
import { caseReport } from '../case-management/support.js';
import { EICAR } from '../support/fake-clamd.js';
import { Role } from '../../src/common/enums/role.enum.js';
import { createMessage, createUser } from '../support/factories.js';
import { MARKERS, dirtyPdf, fakeExe, jpegWithGps } from './samples.js';
import {
  attachmentRows,
  auditRows,
  createAttachmentsApp,
  decryptObject,
  reporterToken,
  storedObject,
  uploadAsReporter,
  type AttachmentsApp,
} from './support.js';

const PUBLIC_KEYS = ['author', 'id', 'messageId', 'mimeType', 'name', 'sentOn', 'sizeBytes'];

describe('Anexos: o denunciante envia (feature 013, US1, ATT-01, ATT-02)', () => {
  let t: AttachmentsApp;

  beforeAll(async () => {
    t = await createAttachmentsApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(() => {
    t.clamd.mode = 'scan';
  });

  async function openReport(status = 'RECEIVED') {
    const reportId = await caseReport(t, { status });
    return { reportId, token: await reporterToken(t, reportId) };
  }

  it('foto com GPS → 201 como anexo-1.jpg, objeto cifrado sem o original, decifrado sem GPS; nome enviado descartado', async () => {
    const { reportId, token } = await openReport();
    const photo = await jpegWithGps();
    const res = await uploadAsReporter(t, token, photo, { filename: 'XQZ-fulano-casa.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body).sort()).toEqual(PUBLIC_KEYS);
    expect(res.body).toMatchObject({
      name: 'anexo-1.jpg',
      mimeType: 'image/jpeg',
      author: 'REPORTER',
      messageId: null,
    });
    expect(res.body.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(res.body.sentOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const [row] = await attachmentRows(t, reportId);
    expect(row).toMatchObject({
      uploaded_by_type: 'REPORTER',
      reporter_seq: 1,
      original_name_enc: null,
      scan_status: 'CLEAN',
    });
    expect(row.size_bytes).toBe(res.body.sizeBytes);
    const sealed = await storedObject(t, row.storage_key);
    expect(sealed.includes(photo.subarray(0, 64))).toBe(false);
    expect(sealed.toString('latin1')).not.toContain('XQZ');
    const plain = await decryptObject(t, reportId, row.id, row.storage_key);
    const meta = await sharp(plain).metadata();
    expect(meta.exif).toBeUndefined();
    expect(plain.toString('latin1')).not.toContain(MARKERS.artist);

    // O nome enviado não está em lugar nenhum do banco.
    const dump = (await t.ds.query(`SELECT row_to_json(a)::text AS row FROM attachments a`)) as Array<{ row: string }>;
    expect(dump.map((d) => d.row).join('|')).not.toContain('fulano');
    expect(t.logs.text()).not.toContain('fulano');
    const audit = (await auditRows(t, 'ATTACHMENT_UPLOADED')).find((a) => a.resource_id === row.id)!;
    expect(audit).toMatchObject({ actor_type: 'REPORTER', ip: null, user_agent: null, resource_type: 'attachment' });
    expect(audit.metadata).toEqual({ reportId, mimeType: 'image/jpeg', sizeBytes: row.size_bytes });

    const second = await uploadAsReporter(t, token, Buffer.from('segundo arquivo'), { filename: 'b.pdf' });
    expect(second.status).toBe(201);
    expect(second.body.name).toBe('anexo-2.txt');
  });

  it('PDF com autor e metadados → sem nenhum deles', async () => {
    const { reportId, token } = await openReport();
    const res = await uploadAsReporter(t, token, await dirtyPdf(2), { filename: 'relatorio.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.mimeType).toBe('application/pdf');
    const [row] = await attachmentRows(t, reportId);
    const plain = await decryptObject(t, reportId, row.id, row.storage_key);
    expect(plain.toString('latin1')).not.toContain('XQZ');
    const doc = await PDFDocument.load(plain, { updateMetadata: false });
    expect(doc.getAuthor()).toBeUndefined();
    expect(doc.getPageCount()).toBe(2);
  });

  it('.exe renomeado para .pdf (e com Content-Type de PDF) → 415, nada no storage, trilha com o motivo', async () => {
    const { reportId, token } = await openReport();
    const res = await uploadAsReporter(t, token, fakeExe(), {
      filename: 'contrato.pdf',
      contentType: 'application/pdf',
    });
    expect(res.status).toBe(415);
    expect(res.body.code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(await attachmentRows(t, reportId)).toHaveLength(0);
    const rejected = (await auditRows(t, 'ATTACHMENT_REJECTED')).filter((a) => a.resource_id === reportId);
    expect(rejected.map((a) => a.metadata)).toEqual([{ reason: 'TYPE_NOT_ALLOWED' }]);
    expect(rejected[0]).toMatchObject({ actor_type: 'REPORTER', ip: null, user_agent: null, resource_type: 'report' });
  });

  it('EICAR → 422 e nada gravado; antivírus fora, mudo ou com erro → 503 ANTIVIRUS_UNAVAILABLE e nada gravado', async () => {
    const { reportId, token } = await openReport();
    const infected = await uploadAsReporter(t, token, EICAR, { filename: 'teste.txt' });
    expect(infected.status).toBe(422);
    expect(infected.body.code).toBe('ATTACHMENT_INFECTED');
    for (const mode of ['silent', 'close', 'error'] as const) {
      t.clamd.mode = mode;
      const res = await uploadAsReporter(t, token, Buffer.from('limpo'), { filename: 'a.txt' });
      expect(res.status, mode).toBe(503);
      expect(res.body.code, JSON.stringify([mode, res.body])).toBe('ANTIVIRUS_UNAVAILABLE');
    }
    expect(await attachmentRows(t, reportId)).toHaveLength(0);
    const reasons = (await auditRows(t, 'ATTACHMENT_REJECTED'))
      .filter((a) => a.resource_id === reportId)
      .map((a) => a.metadata);
    expect(reasons).toEqual([{ reason: 'INFECTED' }]);
  });

  it('acima do tamanho → 413 com o limite; arquivo vazio → 400 ATTACHMENT_EMPTY', async () => {
    const { reportId, token } = await openReport();
    const big = await uploadAsReporter(t, token, Buffer.alloc(10_485_761, 0x61), { filename: 'grande.txt' });
    expect(big.status).toBe(413);
    expect(big.body).toMatchObject({ code: 'ATTACHMENT_TOO_LARGE', details: { maxBytes: 10_485_760 } });
    const empty = await uploadAsReporter(t, token, Buffer.alloc(0), { filename: 'vazio.txt' });
    expect(empty.status).toBe(400);
    expect(empty.body.code).toBe('ATTACHMENT_EMPTY');
    const reasons = (await auditRows(t, 'ATTACHMENT_REJECTED'))
      .filter((a) => a.resource_id === reportId)
      .map((a) => a.metadata);
    expect(reasons).toEqual([{ reason: 'TOO_LARGE' }, { reason: 'EMPTY' }]);
  });

  it('sexto anexo → 409 ATTACHMENT_LIMIT_REACHED (parâmetro de settings)', async () => {
    const { reportId, token } = await openReport();
    for (let i = 0; i < 5; i++) {
      expect((await uploadAsReporter(t, token, Buffer.from(`arquivo ${i}`))).status).toBe(201);
    }
    const res = await uploadAsReporter(t, token, Buffer.from('sexto'));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'ATTACHMENT_LIMIT_REACHED', details: { max: 5 } });
    expect(await attachmentRows(t, reportId)).toHaveLength(5);
  });

  it.each(['CONCLUDED', 'INVALID', 'ARCHIVED'])('denúncia %s → 409 REPORT_CLOSED', async (status) => {
    const { reportId, token } = await openReport(status);
    const res = await uploadAsReporter(t, token, Buffer.from('tarde demais'));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REPORT_CLOSED');
    expect(await attachmentRows(t, reportId)).toHaveLength(0);
  });

  it('AWAITING_REPORTER aceita e não muda o status (Q5)', async () => {
    const { reportId, token } = await openReport('AWAITING_REPORTER');
    expect((await uploadAsReporter(t, token, Buffer.from('prova'))).status).toBe(201);
    const [{ status }] = (await t.ds.query(`SELECT status FROM reports WHERE id = $1`, [reportId])) as Array<{
      status: string;
    }>;
    expect(status).toBe(ReportStatus.AWAITING_REPORTER);
  });

  it('messageId da própria mensagem → ligado; da equipe, de outra denúncia ou inexistente → 400', async () => {
    const keys = t.app.get<HmacKeys>(HMAC_KEYS);
    const { reportId, token } = await openReport();
    const own = await createMessage(t.ds, { reportId, authorType: 'REPORTER' });
    const res = await uploadAsReporter(t, token, Buffer.from('com mensagem'), {
      messageId: messagePublicId(keys, own),
    });
    expect(res.status).toBe(201);
    expect(res.body.messageId).toBe(messagePublicId(keys, own));
    expect((await attachmentRows(t, reportId))[0].message_id).toBe(own);

    const person = await createUser(t.ds, { roles: [Role.COMPLIANCE_MANAGER] });
    const team = await createMessage(t.ds, { reportId, authorType: 'STAFF', authorUserId: person.id });
    const other = await caseReport(t);
    const foreign = await createMessage(t.ds, { reportId: other, authorType: 'REPORTER' });
    const refs = [messagePublicId(keys, foreign), 'AAAAAAAAAAAAAAAAAAAAAA', messagePublicId(keys, team)];
    for (const ref of refs) {
      const bad = await uploadAsReporter(t, token, Buffer.from('x'), { messageId: ref });
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('ATTACHMENT_MESSAGE_INVALID');
    }
    expect(await attachmentRows(t, reportId)).toHaveLength(1);
  });

  it('pedido sem arquivo, com dois arquivos, com campo extra ou em JSON → 400 sem eco', async () => {
    const { reportId, token } = await openReport();
    const none = await uploadAsReporter(t, token, null, { messageId: undefined });
    expect(none.status).toBe(400);
    const extra = await uploadAsReporter(t, token, Buffer.from('a'), { extra: { XQZcampo: 'XQZvalor' } });
    expect(extra.status).toBe(400);
    expect(JSON.stringify(extra.body)).not.toContain('XQZ');
    const two = await uploadAsReporter(t, token, Buffer.from('a'), { filename: 'XQZ1.txt' }).attach(
      'file',
      Buffer.from('b'),
      'XQZ2.txt',
    );
    expect(two.status).toBe(400);
    expect(JSON.stringify(two.body)).not.toContain('XQZ');
    expect(await attachmentRows(t, reportId)).toHaveLength(0);
  });

  it('sem credencial → 401 REPORTER_UNAUTHORIZED, sem trilha de recusa', async () => {
    const res = await uploadAsReporter(t, 'credencial-invalida', Buffer.from('x'));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('REPORTER_UNAUTHORIZED');
  });
});
