import { randomUUID } from 'node:crypto';
import { Role } from '../../src/common/enums/role.enum.js';
import { caseReport, session } from '../case-management/support.js';
import { blockReport } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  auditRows,
  createAttachment,
  createAttachmentsApp,
  downloadAsStaff,
  listAsStaff,
  type AttachmentsApp,
} from './support.js';

describe('Anexos: a equipe lista e baixa (feature 013, US2, ATT-04)', () => {
  let t: AttachmentsApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let otherAnalyst: StaffSession;
  let dpo: StaffSession;
  let blocked: StaffSession;

  beforeAll(async () => {
    t = await createAttachmentsApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    otherAnalyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
    blocked = await session(t, Role.COMPLIANCE_MANAGER);
  });

  afterAll(async () => {
    await t?.close();
  });

  async function reportWithAttachments() {
    const reportId = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const reporterFile = await createAttachment(t, { reportId, content: Buffer.from('prova do denunciante') });
    const staffFile = await createAttachment(t, {
      reportId,
      content: Buffer.from('documento da equipe'),
      uploader: { type: 'STAFF', userId: manager.id, name: 'relatório "final" ção.txt' },
    });
    return { reportId, reporterFile, staffFile };
  }

  it('Gestora, Analista atribuída e DPO listam: ordem, quem enviou, nome, varredura, instante; ATTACHMENTS_VIEWED', async () => {
    const { reportId, reporterFile, staffFile } = await reportWithAttachments();
    for (const who of [manager, analyst, dpo]) {
      const res = await listAsStaff(t, who, reportId);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.items).toEqual([
        expect.objectContaining({
          id: reporterFile.id,
          name: 'anexo-1.txt',
          uploadedBy: { type: 'REPORTER' },
          scanStatus: 'CLEAN',
          messageId: null,
        }),
        expect.objectContaining({
          id: staffFile.id,
          name: 'relatório "final" ção.txt',
          uploadedBy: { type: 'STAFF', user: { id: manager.id, name: expect.any(String) } },
        }),
      ]);
      expect(res.body.items[0].createdAt).toMatch(/T.*Z$/);
    }
    const viewed = (await auditRows(t, 'ATTACHMENTS_VIEWED')).filter((a) => a.resource_id === reportId);
    expect(viewed).toHaveLength(3);
    expect(viewed[0]).toMatchObject({ actor_type: 'STAFF', metadata: { count: 2 } });
  });

  it('download: conteúdo igual, cabeçalhos e ATTACHMENT_DOWNLOADED', async () => {
    const { reportId, reporterFile, staffFile } = await reportWithAttachments();
    const res = await downloadAsStaff(t, analyst, reportId, reporterFile.id);
    expect(res.status).toBe(200);
    expect((res.body as Buffer).toString()).toBe('prova do denunciante');
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="anexo-1.txt"; filename*=UTF-8''anexo-1.txt`);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-length']).toBe(String('prova do denunciante'.length));

    const named = await downloadAsStaff(t, dpo, reportId, staffFile.id);
    expect(named.status).toBe(200);
    expect(named.headers['content-disposition']).toBe(
      `attachment; filename="relat_rio _final_ __o.txt"; filename*=UTF-8''relat%C3%B3rio%20%22final%22%20%C3%A7%C3%A3o.txt`,
    );
    const downloaded = (await auditRows(t, 'ATTACHMENT_DOWNLOADED')).filter((a) => a.resource_id === reporterFile.id);
    expect(downloaded).toEqual([
      expect.objectContaining({ actor_type: 'STAFF', actor_user_id: analyst.id, metadata: { reportId } }),
    ]);
  });

  it('fora do escopo, bloqueada e denúncia inexistente → 404 com ACCESS_DENIED; anexo inexistente ou de outra denúncia → 404 sem ACCESS_DENIED', async () => {
    const { reportId, reporterFile } = await reportWithAttachments();
    const other = await reportWithAttachments();
    await blockReport(t.ds, reportId, blocked.id, manager.id);
    const deniedBefore = (await auditRows(t, 'ACCESS_DENIED')).length;
    for (const [who, id] of [
      [otherAnalyst, reportId],
      [blocked, reportId],
      [manager, randomUUID()],
    ] as const) {
      expect((await listAsStaff(t, who, id)).status).toBe(404);
      expect((await downloadAsStaff(t, who, id, reporterFile.id)).status).toBe(404);
    }
    expect((await auditRows(t, 'ACCESS_DENIED')).length).toBe(deniedBefore + 6);

    const wrongReport = await downloadAsStaff(t, manager, reportId, other.reporterFile.id);
    const missing = await downloadAsStaff(t, manager, reportId, randomUUID());
    expect(wrongReport.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(wrongReport.headers['cache-control']).toBe('no-store');
    expect((await auditRows(t, 'ACCESS_DENIED')).length).toBe(deniedBefore + 6);

    expect((await downloadAsStaff(t, manager, reportId, 'nao-e-uuid')).status).toBe(400);
  });

  it('expurgada → 410; sem sessão → 401', async () => {
    const { reportId, reporterFile } = await reportWithAttachments();
    await t.ds.query(`UPDATE reports SET wrapped_dek = NULL, content_enc = NULL, shredded_at = now() WHERE id = $1`, [
      reportId,
    ]);
    expect((await listAsStaff(t, manager, reportId)).status).toBe(410);
    expect((await downloadAsStaff(t, manager, reportId, reporterFile.id)).status).toBe(410);
    const anonymous = await listAsStaff(t, { ...manager, cookie: '' }, reportId);
    expect(anonymous.status).toBe(401);
  });

  it.each([
    ['adulterado', (b: Buffer) => Buffer.concat([b.subarray(0, 40), Buffer.from([b[40] ^ 1]), b.subarray(41)])],
    ['truncado', (b: Buffer) => b.subarray(0, b.length - 5)],
  ])('objeto %s → 500 genérico, sem conteúdo, ATTACHMENT_INTEGRITY_FAILED', async (_label, mutate) => {
    const { reportId, reporterFile } = await reportWithAttachments();
    const chunks: Buffer[] = [];
    for await (const c of await t.storage.get(reporterFile.storageKey)) chunks.push(c as Buffer);
    const { Readable } = await import('node:stream');
    await t.storage.put(reporterFile.storageKey, Readable.from([mutate(Buffer.concat(chunks))]));
    const res = await downloadAsStaff(t, manager, reportId, reporterFile.id);
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(JSON.stringify(res.body)).not.toContain('prova');
    const failed = (await auditRows(t, 'ATTACHMENT_INTEGRITY_FAILED')).filter((a) => a.resource_id === reporterFile.id);
    expect(failed).toEqual([expect.objectContaining({ result: 'FAILURE', metadata: { reportId } })]);
  });

  it('objeto trocado pelo de outro anexo da mesma denúncia → 500 (AAD por anexo e hash)', async () => {
    const { reportId, reporterFile, staffFile } = await reportWithAttachments();
    const chunks: Buffer[] = [];
    for await (const c of await t.storage.get(staffFile.storageKey)) chunks.push(c as Buffer);
    const { Readable } = await import('node:stream');
    await t.storage.put(reporterFile.storageKey, Readable.from([Buffer.concat(chunks)]));
    expect((await downloadAsStaff(t, manager, reportId, reporterFile.id)).status).toBe(500);
  });

  it('mais de 100 anexos na denúncia → 500 genérico na lista (teto, L2)', async () => {
    const reportId = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    await t.ds.query(
      `INSERT INTO attachments (report_id, uploaded_by_type, reporter_seq, storage_key, mime_type, size_bytes,
                                ciphertext_hash, scan_status)
       SELECT $1, 'REPORTER', g, gen_random_uuid()::text, 'text/plain', 1, repeat('a', 64), 'CLEAN'
         FROM generate_series(1, 101) g`,
      [reportId],
    );
    const res = await listAsStaff(t, manager, reportId);
    expect(res.status).toBe(500);
  });
});
