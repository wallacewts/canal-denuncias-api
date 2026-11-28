import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { Role } from '../../src/common/enums/role.enum.js';
import { session } from '../case-management/support.js';
import { assignReport, blockReport } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  auditRows,
  createIdentityApp,
  decide,
  identifiedReport,
  requestReveal,
  requestRow,
  revealIdentity,
  type IdentityApp,
} from './support.js';

const MINUTE = 60_000;
const IDENTITY = { name: 'Ana Souza KWZ', jobTitle: 'Analista de TI KWZ', contact: 'ramal 4321 KWZ' };

/**
 * US5 da feature 014 (IDV-05, IDV-06, D103, D104): só quem pediu vê, com o pedido aprovado e dentro da janela; cada
 * abertura vai para a trilha (API e worker); fora da janela, EXPIRED e 403; o worker recusa sozinho o que a API não
 * deveria mandar.
 */
describe('Revelação da identidade (e2e)', () => {
  let t: IdentityApp;
  let manager: StaffSession;
  let dpo: StaffSession;

  const approved = async (who = manager, identity: Record<string, string> = IDENTITY) => {
    const reportId = await identifiedReport(t, identity);
    const requestId = ((await requestReveal(t, who, reportId).expect(201)).body as { id: string }).id;
    await decide(t, dpo, requestId, 'approval').expect(200);
    return { reportId, requestId };
  };

  /** Ordem direta ao worker com o certificado da API, sem passar pelas regras da API. */
  const workerReveal = async (requestId: string, requesterId: string) => {
    const tls = t.worker.tls;
    const [ca, cert, key] = await Promise.all([readFile(tls.ca), readFile(tls.clientCert), readFile(tls.clientKey)]);
    const data = JSON.stringify({ requestId, requesterId });
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpsRequest(
        new URL('/v1/reveal', t.worker.url),
        { method: 'POST', ca, cert, key, headers: { 'content-type': 'application/json' } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  };

  beforeAll(async () => {
    t = await createIdentityApp();
    // O worker confere a janela com o relógio do banco (D104): o relógio das denúncias anda junto com o real aqui.
    t.reportsClock.current = new Date();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    dpo = await session(t, Role.DPO);
  }, 180_000);

  afterAll(() => t?.close());

  it('quem pediu abre duas vezes: dados informados, no-store e um registro de cada lado por abertura', async () => {
    const { reportId, requestId } = await approved();
    const expiresAt = (await requestRow(t, requestId)).expires_at!.toISOString();
    for (let i = 0; i < 2; i++) {
      const res = await revealIdentity(t, manager, requestId).expect(200);
      expect(res.body).toEqual({ ...IDENTITY, expiresAt });
      expect(res.headers['cache-control']).toContain('no-store');
    }
    const revealed = (await auditRows(t, ['IDENTITY_REVEALED'])).filter((a) => a.resource_id === requestId);
    expect(revealed).toHaveLength(2);
    expect(revealed[0]).toMatchObject({ actor_type: 'STAFF', actor_user_id: manager.id, metadata: { reportId } });
    const decrypted = (await auditRows(t, ['IDENTITY_DECRYPTED'])).filter(
      (a) => (a.metadata as { requestId?: string } | null)?.requestId === requestId,
    );
    expect(decrypted).toHaveLength(2);
    expect(decrypted[0]).toMatchObject({
      actor_type: 'SYSTEM',
      result: 'SUCCESS',
      resource_id: reportId,
      metadata: { requestId, requestedById: manager.id },
    });
    const everything = JSON.stringify(
      await auditRows(t, ['IDENTITY_REVEALED', 'IDENTITY_DECRYPTED', 'REPORT_CREATED']),
    );
    expect(everything).not.toContain('KWZ');
    expect(t.logs.text()).not.toContain('KWZ');
    expect(t.worker.logs.text()).not.toContain('KWZ');
  });

  it('só os campos informados', async () => {
    const { requestId } = await approved(manager, { name: 'Bia' });
    const res = await revealIdentity(t, manager, requestId).expect(200);
    expect(Object.keys(res.body as object).sort()).toEqual(['expiresAt', 'name']);
  });

  it('depois da janela: 403 REVEAL_EXPIRED e o pedido passa a EXPIRED', async () => {
    const { requestId } = await approved();
    t.reportsClock.advance(31 * MINUTE);
    try {
      const res = await revealIdentity(t, manager, requestId).expect(403);
      expect(res.body).toMatchObject({ code: 'REVEAL_EXPIRED' });
      expect((await requestRow(t, requestId)).status).toBe('EXPIRED');
      await revealIdentity(t, manager, requestId).expect(403);
    } finally {
      t.reportsClock.advance(-31 * MINUTE);
    }
  });

  it('pedido de outra pessoa (inclusive o DPO que aprovou) → 404 auditado, sem revelar que existe', async () => {
    const { requestId } = await approved();
    const otherManager = await session(t, Role.COMPLIANCE_MANAGER);
    await revealIdentity(t, otherManager, requestId).expect(404);
    await revealIdentity(t, dpo, requestId).expect(403); // o DPO nem tem identity.request
    const both = await session(t, Role.COMPLIANCE_MANAGER, Role.DPO);
    const res = await revealIdentity(t, both, requestId).expect(404);
    const missing = await revealIdentity(t, otherManager, randomUUID()).expect(404);
    const shape = (b: { statusCode: number; message: string; code?: string }) => [b.statusCode, b.message, b.code];
    expect(shape(res.body)).toEqual(shape(missing.body));
    const denied = (await auditRows(t, ['ACCESS_DENIED'])).filter((a) => a.resource_id === requestId);
    expect(denied.map((d) => (d.metadata as { reason: string }).reason)).toEqual(['OUT_OF_SCOPE', 'OUT_OF_SCOPE']);
  });

  it('pendente ou rejeitado → 403 REVEAL_NOT_APPROVED', async () => {
    const reportId = await identifiedReport(t);
    const pending = ((await requestReveal(t, manager, reportId).expect(201)).body as { id: string }).id;
    expect((await revealIdentity(t, manager, pending).expect(403)).body).toMatchObject({ code: 'REVEAL_NOT_APPROVED' });
    await decide(t, dpo, pending, 'rejection').expect(200);
    expect((await revealIdentity(t, manager, pending).expect(403)).body).toMatchObject({ code: 'REVEAL_NOT_APPROVED' });
  });

  it('quem pediu perdeu o escopo (Analista retirada, bloqueio por conflito) → 404', async () => {
    const analyst = await session(t, Role.ANALYST);
    const reportId = await identifiedReport(t);
    await assignReport(t.ds, reportId, analyst.id, manager.id);
    const requestId = ((await requestReveal(t, analyst, reportId).expect(201)).body as { id: string }).id;
    await decide(t, dpo, requestId, 'approval').expect(200);
    await revealIdentity(t, analyst, requestId).expect(200);
    await t.ds.query(`UPDATE report_assignments SET released_at = now(), released_by_id = $2 WHERE report_id = $1`, [
      reportId,
      manager.id,
    ]);
    await t.ds.query(`UPDATE reports SET assigned_to_id = NULL WHERE id = $1`, [reportId]);
    await revealIdentity(t, analyst, requestId).expect(404);

    const other = await approved();
    await blockReport(t.ds, other.reportId, manager.id, dpo.id);
    await revealIdentity(t, manager, other.requestId).expect(404);
  });

  describe('o worker confere sozinho (D104)', () => {
    const decryptedFor = async (requestId: string) =>
      (await auditRows(t, ['IDENTITY_DECRYPTED'])).filter(
        (a) => (a.metadata as { requestId?: string } | null)?.requestId === requestId,
      );

    it.each([
      ['pedido pendente', 'NOT_APPROVED'],
      ['outra pessoa pedindo', 'NOT_REQUESTER'],
      ['janela vencida no banco', 'EXPIRED'],
      ['pedido inexistente', 'NOT_FOUND'],
    ] as const)('%s: recusa sem decifrar e registra o motivo', async (caso, reason) => {
      let requestId: string;
      let requester = manager.id;
      if (caso === 'pedido pendente') {
        const reportId = await identifiedReport(t);
        requestId = ((await requestReveal(t, manager, reportId).expect(201)).body as { id: string }).id;
      } else if (caso === 'pedido inexistente') {
        requestId = randomUUID();
      } else {
        requestId = (await approved()).requestId;
        if (caso === 'outra pessoa pedindo') requester = dpo.id;
        else {
          await t.ds.query(
            `UPDATE identity_reveal_requests SET decided_at = now() - interval '2 hours',
                    expires_at = now() - interval '1 hour' WHERE id = $1`,
            [requestId],
          );
        }
      }
      const res = await workerReveal(requestId, requester);
      expect(res.status).toBe(403);
      expect(JSON.parse(res.body)).toEqual({ code: 'REVEAL_NOT_ALLOWED' });
      const rows = await decryptedFor(requestId);
      expect(rows).toEqual([expect.objectContaining({ result: 'DENIED', metadata: { requestId, reason } })]);
    });
  });

  it('worker fora do ar → 503 IDENTITY_SERVICE_UNAVAILABLE, sem registro de abertura', async () => {
    const { requestId } = await approved();
    await t.stopWorker();
    const res = await revealIdentity(t, manager, requestId).expect(503);
    expect(res.body).toMatchObject({ code: 'IDENTITY_SERVICE_UNAVAILABLE' });
    expect((await auditRows(t, ['IDENTITY_REVEALED'])).some((a) => a.resource_id === requestId)).toBe(false);
  });
});
