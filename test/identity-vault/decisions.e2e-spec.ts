import { Role } from '../../src/common/enums/role.enum.js';
import { SettingsService } from '../../src/modules/catalog/settings.service.js';
import { session } from '../case-management/support.js';
import { waitForAudit } from '../contract/auth/example/auth-helpers.js';
import { blockReport } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  auditRows,
  createIdentityApp,
  decide,
  dpoQueue,
  identifiedReport,
  requestReveal,
  requestRow,
  type IdentityApp,
} from './support.js';

const MINUTE = 60_000;

/**
 * US3 e US4 da feature 014 (IDV-03, IDV-04, D103, D104): fila do DPO com escopo na consulta e leitura auditada;
 * aprovação com janela gravada pelo parâmetro vigente, rejeição, quatro olhos na aplicação e no banco, decisão única.
 */
describe('Fila e decisão do DPO (e2e)', () => {
  let t: IdentityApp;
  let manager: StaffSession;
  let dpo: StaffSession;

  const newRequest = async (who = manager) => {
    const reportId = await identifiedReport(t);
    const res = await requestReveal(t, who, reportId).expect(201);
    return { reportId, requestId: (res.body as { id: string }).id };
  };
  // Direto no banco, como uma alteração feita por outra instância; o cache local é descartado na hora.
  const setWindow = async (minutes: number) => {
    await t.ds.query(`UPDATE settings SET value = to_jsonb($1::int) WHERE key = 'identityReveal.windowMinutes'`, [
      minutes,
    ]);
    t.app.get(SettingsService).invalidate();
  };

  beforeAll(async () => {
    t = await createIdentityApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    dpo = await session(t, Role.DPO);
  }, 180_000);

  afterAll(() => t?.close());

  describe('fila (US3)', () => {
    it('lista com protocolo, categoria, quem pediu, justificativa e canDecide; sem relato; leitura na trilha', async () => {
      const { reportId, requestId } = await newRequest();
      const res = await dpoQueue(t, dpo, '?status=PENDING&limit=100').expect(200);
      const item = (res.body.items as Array<Record<string, unknown>>).find((i) => i.id === requestId);
      const [report] = (await t.ds.query(`SELECT protocol FROM reports WHERE id = $1`, [reportId])) as Array<{
        protocol: string;
      }>;
      expect(item).toEqual({
        id: requestId,
        status: 'PENDING',
        report: { id: reportId, protocol: report.protocol, category: { code: 'DATA_LEAK', name: expect.any(String) } },
        requestedBy: { id: manager.id, name: expect.any(String) },
        createdAt: expect.any(String),
        justification: expect.stringContaining('XQZ'),
        decidedBy: null,
        decidedAt: null,
        expiresAt: null,
        canDecide: true,
      });
      expect(JSON.stringify(res.body)).not.toContain('Relato de teste');
      const viewed = (await auditRows(t, ['IDENTITY_REVEAL_REQUESTS_VIEWED'])).at(-1);
      expect(viewed).toMatchObject({
        actor_user_id: dpo.id,
        metadata: { count: res.body.items.length, status: 'PENDING' },
      });
      expect(JSON.stringify(viewed)).not.toContain('XQZ');
    });

    it('bloqueio por conflito do DPO tira os pedidos da denúncia da própria consulta', async () => {
      const { reportId, requestId } = await newRequest();
      const blockedDpo = await session(t, Role.DPO);
      await blockReport(t.ds, reportId, blockedDpo.id, manager.id);
      const ids = (r: { body: { items: Array<{ id: string }> } }) => r.body.items.map((i) => i.id);
      expect(ids(await dpoQueue(t, blockedDpo, '?limit=100').expect(200))).not.toContain(requestId);
      expect(ids(await dpoQueue(t, dpo, '?limit=100').expect(200))).toContain(requestId);
    });

    it('pagina por cursor e filtra pelo status efetivo', async () => {
      await newRequest();
      await newRequest();
      const first = await dpoQueue(t, dpo, '?limit=1').expect(200);
      expect(first.body.items).toHaveLength(1);
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await dpoQueue(t, dpo, `?limit=1&after=${first.body.nextCursor as string}`).expect(200);
      expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
      await dpoQueue(t, dpo, '?status=XQZ').expect(400);
      await dpoQueue(t, dpo, '?after=XQZ').expect(400);
    });

    it('só o DPO lista', async () => {
      await dpoQueue(t, manager).expect(403);
      await dpoQueue(t, await session(t, Role.AUDITOR)).expect(403);
    });
  });

  describe('decisão (US4)', () => {
    it('aprova: janela = relógio + parâmetro vigente, gravada; mudar o parâmetro depois não muda', async () => {
      await setWindow(45);
      const { reportId, requestId } = await newRequest();
      const now = t.reportsClock.now();
      const res = await decide(t, dpo, requestId, 'approval').expect(200);
      const expected = new Date(now.getTime() + 45 * MINUTE).toISOString();
      expect(res.body).toMatchObject({ id: requestId, status: 'APPROVED', requestedByMe: false, expiresAt: expected });
      await setWindow(5);
      const row = await requestRow(t, requestId);
      expect(row).toMatchObject({ status: 'APPROVED', decided_by_id: dpo.id });
      expect(row.expires_at?.toISOString()).toBe(expected);
      const audit = (await auditRows(t, ['IDENTITY_REVEAL_APPROVED'])).filter((a) => a.resource_id === requestId);
      expect(audit).toEqual([
        expect.objectContaining({ actor_user_id: dpo.id, metadata: { reportId, expiresAt: expected } }),
      ]);
      await setWindow(30);
    });

    it('rejeita; depois disso cabe um novo pedido', async () => {
      const { reportId, requestId } = await newRequest();
      const res = await decide(t, dpo, requestId, 'rejection').expect(200);
      expect(res.body).toMatchObject({ status: 'REJECTED', expiresAt: null, decidedAt: expect.any(String) });
      expect((await auditRows(t, ['IDENTITY_REVEAL_REJECTED'])).some((a) => a.resource_id === requestId)).toBe(true);
      await requestReveal(t, manager, reportId).expect(201);
    });

    it('quatro olhos: quem pediu (Gestora + DPO) não decide — 403 com ACCESS_DENIED; nem por UPDATE direto', async () => {
      const both = await session(t, Role.COMPLIANCE_MANAGER, Role.DPO);
      const { requestId } = await newRequest(both);
      await decide(t, both, requestId, 'approval').expect(403);
      await decide(t, both, requestId, 'rejection').expect(403);
      // A negação do `authorize` vai para a trilha pelo assinante (AuthAuditSubscriber), logo depois da resposta.
      const denied = await waitForAudit(t.app, both.id, 'ACCESS_DENIED');
      expect(denied.length).toBeGreaterThanOrEqual(1);
      expect(denied[0]).toMatchObject({ result: 'DENIED' });
      expect((await requestRow(t, requestId)).status).toBe('PENDING');
      await expect(
        t.ds.query(
          `UPDATE identity_reveal_requests SET status = 'REJECTED', decided_by_id = requested_by_id, decided_at = now()
            WHERE id = $1`,
          [requestId],
        ),
      ).rejects.toThrow();
      // Outro DPO pode decidir o pedido dela.
      await decide(t, dpo, requestId, 'approval').expect(200);
    });

    it('já decidido → 409; decisões simultâneas → só uma vale', async () => {
      const { requestId } = await newRequest();
      await decide(t, dpo, requestId, 'rejection').expect(200);
      const res = await decide(t, dpo, requestId, 'approval').expect(409);
      expect(res.body).toMatchObject({ code: 'REVEAL_ALREADY_DECIDED' });

      const other = await newRequest();
      const dpo2 = await session(t, Role.DPO);
      const results = await Promise.all([
        decide(t, dpo, other.requestId, 'approval'),
        decide(t, dpo2, other.requestId, 'rejection'),
        decide(t, dpo, other.requestId, 'rejection'),
      ]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    });

    it('pedido inexistente → 404 auditado; bloqueio por conflito → 404; não DPO → 403', async () => {
      const missing = '01936f3e-7a6b-7c8d-9e0f-123456789abc';
      await decide(t, dpo, missing, 'approval').expect(404);
      expect((await auditRows(t, ['ACCESS_DENIED'])).some((a) => a.resource_id === missing)).toBe(true);
      const { reportId, requestId } = await newRequest();
      const blockedDpo = await session(t, Role.DPO);
      await blockReport(t.ds, reportId, blockedDpo.id, manager.id);
      await decide(t, blockedDpo, requestId, 'approval').expect(404);
      await decide(t, manager, requestId, 'approval').expect(403);
      await decide(t, dpo, 'XQZ', 'approval').expect(400);
    });
  });
});
