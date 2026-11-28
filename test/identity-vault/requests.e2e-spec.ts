import { Role } from '../../src/common/enums/role.enum.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { caseReport, session } from '../case-management/support.js';
import { assignReport, blockReport, cryptoDeps } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  auditRows,
  createIdentityApp,
  identifiedReport,
  JUSTIFICATION,
  reportRequests,
  requestReveal,
  requestRow,
  type IdentityApp,
} from './support.js';

/**
 * US2 da feature 014 (IDV-02, D103, D104): quem trata a denúncia pede a revelação com justificativa cifrada; um
 * pendente por denúncia; escopo por registro; pedidos da denúncia para quem pede, sem justificativa nem nomes.
 */
describe('Pedido de revelação (e2e)', () => {
  let t: IdentityApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let otherAnalyst: StaffSession;
  let dpo: StaffSession;

  const openJustification = async (reportId: string, requestId: string, sealed: Buffer) => {
    const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
      reportId,
    ])) as Array<{ wrapped: Buffer }>;
    const deps = cryptoDeps(t.app);
    return deps.dataKeys.withReportKey(wrapped.toString('utf8'), (dek) =>
      deps.records.openText(dek, encryptionContext('identity_reveal_requests.justification_enc', requestId), sealed),
    );
  };

  beforeAll(async () => {
    t = await createIdentityApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    otherAnalyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 180_000);

  afterAll(() => t?.close());

  it('a Gestora pede: 201, pendente, justificativa cifrada com a chave da denúncia e trilha sem o texto', async () => {
    const reportId = await identifiedReport(t);
    const res = await requestReveal(t, manager, reportId).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      status: 'PENDING',
      requestedByMe: true,
      createdAt: expect.any(String),
      decidedAt: null,
      expiresAt: null,
    });
    const row = await requestRow(t, res.body.id as string);
    expect(row).toMatchObject({ report_id: reportId, requested_by_id: manager.id, status: 'PENDING' });
    expect(row.justification_enc.toString('utf8')).not.toContain('XQZ');
    expect(await openJustification(reportId, row.id, row.justification_enc)).toBe(JUSTIFICATION);
    const audit = (await auditRows(t, ['IDENTITY_REVEAL_REQUESTED'])).filter((a) => a.resource_id === row.id);
    expect(audit).toEqual([
      expect.objectContaining({
        actor_type: 'STAFF',
        actor_user_id: manager.id,
        resource_type: 'identity',
        result: 'SUCCESS',
        metadata: { reportId },
      }),
    ]);
    expect(JSON.stringify(await auditRows(t, ['IDENTITY_REVEAL_REQUESTED']))).not.toContain('XQZ');
  });

  it('com um pendente (de qualquer pessoa), outro pedido dá 409 REVEAL_REQUEST_PENDING', async () => {
    const reportId = await identifiedReport(t);
    await assignReport(t.ds, reportId, analyst.id, manager.id);
    await requestReveal(t, analyst, reportId).expect(201);
    const res = await requestReveal(t, manager, reportId).expect(409);
    expect(res.body).toMatchObject({ code: 'REVEAL_REQUEST_PENDING' });
  });

  it('pedidos simultâneos: só um fica pendente', async () => {
    const reportId = await identifiedReport(t);
    const results = await Promise.all(Array.from({ length: 10 }, () => requestReveal(t, manager, reportId)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(9);
  });

  it('denúncia sem identificação: 409 REPORT_WITHOUT_IDENTITY', async () => {
    const reportId = await caseReport(t);
    const res = await requestReveal(t, manager, reportId).expect(409);
    expect(res.body).toMatchObject({ code: 'REPORT_WITHOUT_IDENTITY' });
  });

  it('escopo: Analista não atribuída e bloqueio por conflito → 404; DPO, Auditora e Administradora → 403', async () => {
    const reportId = await identifiedReport(t);
    await assignReport(t.ds, reportId, analyst.id, manager.id);
    await requestReveal(t, otherAnalyst, reportId).expect(404);
    const blocked = await session(t, Role.COMPLIANCE_MANAGER);
    await blockReport(t.ds, reportId, blocked.id, manager.id);
    await requestReveal(t, blocked, reportId).expect(404);
    await requestReveal(t, dpo, reportId).expect(403);
    await requestReveal(t, await session(t, Role.AUDITOR), reportId).expect(403);
    await requestReveal(t, await session(t, Role.ADMIN), reportId).expect(403);
    await requestReveal(t, analyst, reportId).expect(201);
  });

  it('denúncia expurgada: 410', async () => {
    const reportId = await identifiedReport(t);
    await t.ds.query(
      `UPDATE reports SET status = 'INVALID', closed_at = now(), retention_until = now(), due_at = NULL,
              shredded_at = now(), content_enc = NULL, wrapped_dek = NULL WHERE id = $1`,
      [reportId],
    );
    const res = await requestReveal(t, manager, reportId).expect(410);
    expect(res.body).toMatchObject({ code: 'REPORT_SHREDDED' });
  });

  it.each([
    ['curta', { justification: 'XQZ curta' }],
    ['longa', { justification: 'XQZ'.repeat(700) }],
    ['só espaços', { justification: ' '.repeat(60) }],
    ['campo a mais', { justification: JUSTIFICATION, name: 'XQZ' }],
  ])('justificativa %s: 400 sem eco', async (_caso, body) => {
    const reportId = await identifiedReport(t);
    const res = await requestReveal(t, manager, reportId, body).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
  });

  it('pedidos da denúncia: status efetivo, datas e se é meu; sem justificativa nem nomes; EXPIRED calculado', async () => {
    const reportId = await identifiedReport(t);
    await assignReport(t.ds, reportId, analyst.id, manager.id);
    const mine = (await requestReveal(t, analyst, reportId).expect(201)).body as { id: string };
    // Aprovado com janela vencida, preparado no banco (a decisão real é a US4).
    await t.ds.query(
      `UPDATE identity_reveal_requests SET status = 'APPROVED', decided_by_id = $2,
              decided_at = $3::timestamptz - interval '2 hours', expires_at = $3::timestamptz - interval '1 hour'
        WHERE id = $1`,
      [mine.id, dpo.id, t.reportsClock.now().toISOString()],
    );
    const other = (await requestReveal(t, manager, reportId).expect(201)).body as { id: string };

    const asAnalyst = await reportRequests(t, analyst, reportId).expect(200);
    expect(asAnalyst.body).toEqual({
      items: [
        expect.objectContaining({ id: other.id, status: 'PENDING', requestedByMe: false }),
        expect.objectContaining({ id: mine.id, status: 'EXPIRED', requestedByMe: true, expiresAt: expect.any(String) }),
      ],
    });
    expect(JSON.stringify(asAnalyst.body)).not.toContain('XQZ');
    const [{ name }] = (await t.ds.query(`SELECT name FROM users WHERE id = $1`, [manager.id])) as Array<{
      name: string;
    }>;
    expect(JSON.stringify(asAnalyst.body)).not.toContain(name);
    await reportRequests(t, otherAnalyst, reportId).expect(404);
    await reportRequests(t, dpo, reportId).expect(403);
  });
});
