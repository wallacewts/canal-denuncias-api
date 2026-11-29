import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { createUser, cryptoDeps } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import { ADMIN_REPORTS, auditFor, caseReport, createCaseApp, reportRow, session, type CaseApp } from './support.js';

/**
 * Conflito de interesse (US3, CASE-05, research R6, D85): bloqueio com motivo cifrado, perda de acesso na hora,
 * bloqueio da responsável desfaz a atribuição, autodeclaração, desbloqueio por encerramento lógico, lista dos ativos com
 * motivo só para a Gestora e trilha sem motivo.
 */
describe('Bloqueio por conflito de interesse (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let otherManager: StaffSession;
  let analyst: StaffSession;
  let dpo: StaffSession;

  const http = () => request(t.app.getHttpServer());
  const block = (who: StaffSession, id: string, body: object) =>
    http().post(`${ADMIN_REPORTS}/${id}/access-blocks`).set('Cookie', who.cookie).send(body);
  const blockSelf = (who: StaffSession, id: string, body: object = {}) =>
    http().post(`${ADMIN_REPORTS}/${id}/access-blocks/me`).set('Cookie', who.cookie).send(body);
  const unblock = (who: StaffSession, id: string, userId: string) =>
    http().delete(`${ADMIN_REPORTS}/${id}/access-blocks/${userId}`).set('Cookie', who.cookie);
  const listBlocks = (who: StaffSession, id: string) =>
    http().get(`${ADMIN_REPORTS}/${id}/access-blocks`).set('Cookie', who.cookie);
  const detail = (who: StaffSession, id: string) => http().get(`${ADMIN_REPORTS}/${id}`).set('Cookie', who.cookie);
  const inbox = async (who: StaffSession, id: string) =>
    (
      (await http().get(`${ADMIN_REPORTS}?limit=100`).set('Cookie', who.cookie).expect(200)).body.items as Array<{
        id: string;
      }>
    ).some((r) => r.id === id);
  const blocks = async (id: string) =>
    (await t.ds.query(
      `SELECT id::text, user_id::text, created_by_id::text, reason_enc, released_at, released_by_id::text
         FROM report_access_blocks WHERE report_id = $1 ORDER BY created_at, id`,
      [id],
    )) as Array<{
      id: string;
      user_id: string;
      created_by_id: string;
      reason_enc: Buffer | null;
      released_at: Date | null;
      released_by_id: string | null;
    }>;
  const openReason = async (reportId: string, blockId: string, sealed: Buffer) => {
    const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
      reportId,
    ])) as Array<{ wrapped: Buffer }>;
    const deps = cryptoDeps(t.app);
    return deps.dataKeys.withReportKey(wrapped.toString('utf8'), (dek) =>
      deps.records.openText(dek, encryptionContext('report_access_blocks.reason_enc', blockId), sealed),
    );
  };

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    otherManager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('bloquear a responsável: 201 com o estado, motivo cifrado, atribuição desfeita e acesso perdido na hora', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await detail(analyst, id).expect(200);
    expect(await inbox(analyst, id)).toBe(true);

    const res = await block(manager, id, { userId: analyst.id, reason: 'Citada no relato XQZ' }).expect(201);
    expect(res.body).toMatchObject({ id, status: 'UNDER_INVESTIGATION', assignedTo: null });
    expect(JSON.stringify(res.body)).not.toContain('XQZ');

    const [row] = await blocks(id);
    expect(row).toMatchObject({ user_id: analyst.id, created_by_id: manager.id, released_at: null });
    expect(row.reason_enc!.includes(Buffer.from('XQZ'))).toBe(false);
    expect(await openReason(id, row.id, row.reason_enc!)).toBe('Citada no relato XQZ');
    expect((await reportRow(t, id)).assigned_to_id).toBeNull();

    await detail(analyst, id).expect(404);
    expect(await inbox(analyst, id)).toBe(false);
    await http()
      .post(`${ADMIN_REPORTS}/${id}/transitions`)
      .set('Cookie', analyst.cookie)
      .send({ to: 'AWAITING_REPORTER' })
      .expect(404);

    const audits = await auditFor(t, id, ['REPORT_UNASSIGNED', 'REPORT_ACCESS_BLOCKED']);
    expect(audits.map((a) => [a.action, a.metadata])).toEqual([
      ['REPORT_UNASSIGNED', { userId: analyst.id }],
      ['REPORT_ACCESS_BLOCKED', { userId: analyst.id, self: false }],
    ]);
    expect(JSON.stringify(audits)).not.toContain('XQZ');
  });

  it('autodeclaração (Gestora, Analista atribuída, DPO): 204 e perda imediata; motivo opcional', async () => {
    for (const who of [otherManager, analyst, dpo]) {
      const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
      const res = await blockSelf(who, id, who === dpo ? {} : { reason: 'Conheço a pessoa citada' }).expect(204);
      expect(res.text).toBe('');
      await detail(who, id).expect(404);
      const [row] = await blocks(id);
      expect(row).toMatchObject({ user_id: who.id, created_by_id: who.id });
      expect(row.reason_enc === null).toBe(who === dpo);
      expect((await reportRow(t, id)).assigned_to_id).toBe(who === analyst ? null : analyst.id);
      const [audit] = await auditFor(t, id, ['REPORT_ACCESS_BLOCKED']);
      expect(audit.metadata).toEqual({ userId: who.id, self: true });
    }
  });

  it('a Gestora bloqueando a si mesma pela rota de bloqueio: 204 (ela perde o acesso)', async () => {
    const id = await caseReport(t);
    await block(otherManager, id, { userId: otherManager.id, reason: 'Conflito' }).expect(204);
    await detail(otherManager, id).expect(404);
  });

  it('desbloquear encerra (não apaga), devolve o acesso do perfil sem reatribuir; rebloqueio cria outro período', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await block(manager, id, { userId: analyst.id, reason: 'Primeiro período' }).expect(201);
    await block(manager, id, { userId: dpo.id, reason: 'Do DPO' }).expect(201);
    await detail(dpo, id).expect(404);

    const res = await unblock(manager, id, dpo.id).expect(200);
    expect(res.body.id).toBe(id);
    await detail(dpo, id).expect(200);
    await unblock(manager, id, analyst.id).expect(200);
    // A atribuição desfeita não volta sozinha: a Analista continua sem acesso (não atribuída).
    await detail(analyst, id).expect(404);

    await block(manager, id, { userId: dpo.id, reason: 'Segundo período' }).expect(201);
    const rows = await blocks(id);
    expect(rows.filter((r) => r.user_id === dpo.id).map((r) => r.released_at === null)).toEqual([false, true]);
    expect(rows.find((r) => r.user_id === dpo.id && r.released_at)!.released_by_id).toBe(manager.id);

    const audits = await auditFor(t, id, ['REPORT_ACCESS_UNBLOCKED']);
    expect(audits.map((a) => a.metadata)).toEqual([{ userId: dpo.id }, { userId: analyst.id }]);
  });

  it('409 ALREADY_BLOCKED, NOT_BLOCKED e BLOCK_TARGET_INVALID', async () => {
    const id = await caseReport(t);
    await block(manager, id, { userId: dpo.id, reason: 'Um' }).expect(201);
    expect((await block(manager, id, { userId: dpo.id, reason: 'Dois' }).expect(409)).body.code).toBe(
      'ALREADY_BLOCKED',
    );
    expect((await unblock(manager, id, analyst.id).expect(409)).body.code).toBe('NOT_BLOCKED');
    expect((await block(manager, id, { userId: randomUUID(), reason: 'X' }).expect(409)).body.code).toBe(
      'BLOCK_TARGET_INVALID',
    );
    expect(await blocks(id)).toHaveLength(1);
  });

  it('alvo só ativo com perfil que lê denúncias (D119, feature 017): os demais 409 BLOCK_TARGET_INVALID sem gravar', async () => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    const disabled = await createUser(t.ds, { roles: [Role.ANALYST] });
    const lockedOut = await createUser(t.ds, { roles: [Role.ANALYST] });
    await t.ds.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [disabled.id]);
    await t.ds.query(`UPDATE users SET status = 'BLOCKED' WHERE id = $1`, [lockedOut.id]);
    const adminOnly = await createUser(t.ds, { roles: [Role.ADMIN] });
    const auditorOnly = await createUser(t.ds, { roles: [Role.AUDITOR] });
    const adminAndAuditor = await createUser(t.ds, { roles: [Role.ADMIN, Role.AUDITOR] });
    for (const userId of [randomUUID(), disabled.id, lockedOut.id, adminOnly.id, auditorOnly.id, adminAndAuditor.id]) {
      const res = await block(manager, id, { userId, reason: 'Motivo XQZ' }).expect(409);
      expect(res.body.code, userId).toBe('BLOCK_TARGET_INVALID');
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
    expect(await blocks(id)).toHaveLength(0);
    expect(await auditFor(t, id, ['REPORT_ACCESS_BLOCKED', 'REPORT_UNASSIGNED'])).toHaveLength(0);
    expect((await reportRow(t, id)).assigned_to_id).toBe(analyst.id);

    const adminAndAnalyst = await createUser(t.ds, { roles: [Role.ADMIN, Role.ANALYST] });
    await block(manager, id, { userId: adminAndAnalyst.id, reason: 'Lê denúncias' }).expect(201);
    expect((await block(manager, id, { userId: adminAndAnalyst.id, reason: 'De novo' }).expect(409)).body.code).toBe(
      'ALREADY_BLOCKED',
    );
  });

  it('bloqueio de pessoa desativada depois continua podendo ser encerrado (D119)', async () => {
    const id = await caseReport(t);
    const later = await createUser(t.ds, { roles: [Role.DPO] });
    await block(manager, id, { userId: later.id, reason: 'Antes de sair' }).expect(201);
    await t.ds.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [later.id]);
    await unblock(manager, id, later.id).expect(200);
  });

  it('Gestora bloqueada na denúncia não desbloqueia (404); outra Gestora desbloqueia', async () => {
    const id = await caseReport(t);
    await block(manager, id, { userId: otherManager.id, reason: 'Conflito da gestora' }).expect(201);
    await unblock(otherManager, id, otherManager.id).expect(404);
    await unblock(manager, id, otherManager.id).expect(200);
  });

  it('lista dos ativos com motivo decifrado e REPORT_ACCESS_BLOCKS_VIEWED; 403 para Analista e DPO', async () => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    await block(manager, id, { userId: otherManager.id, reason: 'Motivo da lista XQZ' }).expect(201);
    await blockSelf(dpo, id).expect(204);
    const released = await session(t, Role.ANALYST);
    await block(manager, id, { userId: released.id, reason: 'Encerrado' }).expect(201);
    await unblock(manager, id, released.id).expect(200);

    const res = await listBlocks(manager, id).expect(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0]).toEqual({
      user: { id: otherManager.id, name: expect.any(String) },
      createdBy: { id: manager.id, name: expect.any(String) },
      createdAt: expect.any(String),
      self: false,
      reason: 'Motivo da lista XQZ',
    });
    expect(res.body.items[1]).toMatchObject({
      user: { id: dpo.id },
      createdBy: { id: dpo.id },
      self: true,
      reason: null,
    });
    const [audit] = await auditFor(t, id, ['REPORT_ACCESS_BLOCKS_VIEWED']);
    expect(audit.metadata).toEqual({ count: 2 });
    expect(JSON.stringify(await auditFor(t, id))).not.toContain('XQZ');

    await listBlocks(analyst, id).expect(403);
    await block(analyst, id, { userId: released.id, reason: 'x' }).expect(403);
    await unblock(analyst, id, otherManager.id).expect(403);
  });

  it('expurgada: 410 no bloqueio, na autodeclaração e na lista; validação sem eco', async () => {
    const id = await caseReport(t);
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [id]);
    expect((await block(manager, id, { userId: dpo.id, reason: 'x' }).expect(410)).body.code).toBe('REPORT_SHREDDED');
    await blockSelf(dpo, id).expect(410);
    await listBlocks(manager, id).expect(410);

    const open = await caseReport(t);
    for (const body of [
      { userId: dpo.id },
      { userId: dpo.id, reason: '   ' },
      { userId: 'XQZ', reason: 'x' },
      { userId: dpo.id, reason: 'x', extra: 'XQZ' },
    ]) {
      const res = await block(manager, open, body).expect(400);
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
    await blockSelf(dpo, open, { reason: '' }).expect(400);
  });
});
