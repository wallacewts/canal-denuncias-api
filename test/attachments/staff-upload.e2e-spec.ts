import { randomUUID } from 'node:crypto';
import { Role } from '../../src/common/enums/role.enum.js';
import { HMAC_KEYS, type HmacKeys } from '../../src/infra/auth/hmac-keys.js';
import { attachmentPublicId } from '../../src/modules/attachments/attachment-public-id.js';
import { caseReport, session } from '../case-management/support.js';
import { EICAR } from '../support/fake-clamd.js';
import { blockReport, createMessage } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import { dirtyPdf } from './samples.js';
import {
  attachmentRows,
  auditRows,
  createAttachment,
  createAttachmentsApp,
  listAsReporter,
  reporterToken,
  uploadAsStaff,
  type AttachmentsApp,
} from './support.js';

describe('Anexos: a equipe anexa (feature 013, US6, ATT-03)', () => {
  let t: AttachmentsApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let otherAnalyst: StaffSession;
  let dpo: StaffSession;
  let admin: StaffSession;

  beforeAll(async () => {
    t = await createAttachmentsApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    otherAnalyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
    admin = await session(t, Role.ADMIN);
  });

  afterAll(async () => {
    await t?.close();
  });

  const investigation = () => caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });

  it('Gestora e Analista atribuída → 201 com quem enviou e nome higienizado; trilha da equipe; nome cifrado no banco', async () => {
    const reportId = await investigation();
    const res = await uploadAsStaff(t, analyst, reportId, await dirtyPdf(1), {
      filename: 'C:\\pasta\\Laudo técnico.PDF',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'Laudo técnico.pdf',
      mimeType: 'application/pdf',
      uploadedBy: { type: 'STAFF', user: { id: analyst.id } },
      messageId: null,
      scanStatus: 'CLEAN',
    });
    const [row] = await attachmentRows(t, reportId);
    expect(row).toMatchObject({ uploaded_by_type: 'STAFF', uploaded_by_id: analyst.id, reporter_seq: null });
    expect(row.original_name_enc).not.toBeNull();
    expect(row.original_name_enc!.toString('latin1')).not.toContain('Laudo');
    const audit = (await auditRows(t, 'ATTACHMENT_UPLOADED')).find((a) => a.resource_id === row.id)!;
    expect(audit).toMatchObject({ actor_type: 'STAFF', actor_user_id: analyst.id });
    expect((await uploadAsStaff(t, manager, reportId, Buffer.from('nota'), { filename: 'nota.txt' })).status).toBe(201);
  });

  it('com messageId de mensagem da equipe → visível ao denunciante; sem messageId → interno', async () => {
    const reportId = await investigation();
    const keys = t.app.get<HmacKeys>(HMAC_KEYS);
    const teamMessage = await createMessage(t.ds, { reportId, authorType: 'STAFF', authorUserId: manager.id });
    const sent = await uploadAsStaff(t, manager, reportId, Buffer.from('modelo'), {
      filename: 'modelo.txt',
      messageId: teamMessage,
    });
    expect(sent.status).toBe(201);
    expect(sent.body.messageId).toBe(teamMessage);
    const internal = await uploadAsStaff(t, manager, reportId, Buffer.from('interno'), { filename: 'interno.txt' });
    expect(internal.status).toBe(201);
    const list = await listAsReporter(t, await reporterToken(t, reportId));
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([attachmentPublicId(keys, sent.body.id)]);

    const reporterMessage = await createMessage(t.ds, { reportId, authorType: 'REPORTER' });
    for (const ref of [reporterMessage, randomUUID()]) {
      const bad = await uploadAsStaff(t, manager, reportId, Buffer.from('x'), { messageId: ref });
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('ATTACHMENT_MESSAGE_INVALID');
    }
  });

  it('DPO e Administrador sem perfil → 403; não atribuída e bloqueada → 404; expurgada → 410; encerrada → 409', async () => {
    const reportId = await investigation();
    expect((await uploadAsStaff(t, dpo, reportId, Buffer.from('x'))).status).toBe(403);
    expect((await uploadAsStaff(t, admin, reportId, Buffer.from('x'))).status).toBe(403);
    expect((await uploadAsStaff(t, otherAnalyst, reportId, Buffer.from('x'))).status).toBe(404);
    const blockedReport = await investigation();
    await blockReport(t.ds, blockedReport, analyst.id, manager.id);
    expect((await uploadAsStaff(t, analyst, blockedReport, Buffer.from('x'))).status).toBe(404);
    const closed = await caseReport(t, { status: 'CONCLUDED' });
    const closedRes = await uploadAsStaff(t, manager, closed, Buffer.from('x'));
    expect(closedRes.status).toBe(409);
    expect(closedRes.body.code).toBe('REPORT_CLOSED');
    const shredded = await investigation();
    await t.ds.query(`UPDATE reports SET wrapped_dek = NULL, content_enc = NULL, shredded_at = now() WHERE id = $1`, [
      shredded,
    ]);
    expect((await uploadAsStaff(t, manager, shredded, Buffer.from('x'))).status).toBe(410);
  });

  it('teto de 50 anexos da equipe → 409; mesmas recusas de conteúdo; sem limite de frequência', async () => {
    const reportId = await investigation();
    for (let i = 0; i < 49; i++) {
      await createAttachment(t, { reportId, uploader: { type: 'STAFF', userId: manager.id, name: `f${i}.txt` } });
    }
    expect((await uploadAsStaff(t, manager, reportId, Buffer.from('50º'))).status).toBe(201);
    const over = await uploadAsStaff(t, manager, reportId, Buffer.from('51º'));
    expect(over.status).toBe(409);
    expect(over.body).toMatchObject({ code: 'ATTACHMENT_LIMIT_REACHED', details: { max: 50 } });

    const other = await investigation();
    expect((await uploadAsStaff(t, manager, other, EICAR, { filename: 'e.txt' })).status).toBe(422);
    for (let i = 0; i < 12; i++) {
      expect((await uploadAsStaff(t, manager, other, Buffer.from(`seguido ${i}`))).status).toBe(201);
    }
  });
});
