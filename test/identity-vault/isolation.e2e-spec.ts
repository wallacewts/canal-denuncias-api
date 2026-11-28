import { readFile } from 'node:fs/promises';
import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { IdentityVaultService } from '../../src/modules/identity-vault/identity-vault.service.js';
import { ADMIN_REPORTS, session } from '../case-management/support.js';
import { withRole } from '../support/db-roles.js';
import { assignReport } from '../support/factories.js';
import { vaultAdmin } from '../support/vault-admin.js';
import type { StaffSession } from '../users/support.js';
import { createIdentityApp, decide, identifiedReport, requestReveal, type IdentityApp } from './support.js';

/**
 * US6 da feature 014 (IDV-06, D24, D102, D107) e não vazamento da US1 (IDV-01): a credencial da API não alcança a
 * identity-kek; nenhuma leitura da equipe traz a identificação; o expurgo apaga identificação e pedidos.
 */
describe('Isolamento, não vazamento e expurgo da identidade (e2e)', () => {
  let t: IdentityApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let dpo: StaffSession;

  beforeAll(async () => {
    t = await createIdentityApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 180_000);

  afterAll(() => t?.close());

  it('AppRole de dev da API: 403 do Vault em datakey e decrypt na identity-kek', async () => {
    const login = await vaultAdmin<{ auth: { client_token: string } }>(
      'POST',
      'auth/approle/login',
      { role_id: 'dev-api-role-id', secret_id: 'dev-api-secret-id' },
      '',
    );
    expect(login.status).toBe(200);
    const token = login.data.auth.client_token;
    const ct = (await vaultAdmin<{ data: { ciphertext: string } }>('POST', 'transit/datakey/plaintext/identity-kek'))
      .data.data.ciphertext;
    expect((await vaultAdmin('POST', 'transit/datakey/plaintext/identity-kek', {}, token)).status).toBe(403);
    expect((await vaultAdmin('POST', 'transit/decrypt/identity-kek', { ciphertext: ct }, token)).status).toBe(403);
  });

  it('a política de dev do worker é a mesma da de produção (sem encrypt, sem outras chaves)', async () => {
    const dev = await readFile(new URL('../../docker/vault/identity-worker-dev-policy.hcl', import.meta.url), 'utf8');
    expect(dev).toContain('transit/datakey/plaintext/identity-kek');
    expect(dev).toContain('transit/decrypt/identity-kek');
    expect(dev).not.toMatch(/report-kek|app-kek|encrypt\/identity-kek|rewrap/);
  });

  it('nenhuma leitura da equipe traz nome, cargo ou contato (só hasIdentity)', async () => {
    const reportId = await identifiedReport(t, { name: 'Nome KWZ', jobTitle: 'Cargo KWZ', contact: 'Contato KWZ' });
    await assignReport(t.ds, reportId, analyst.id, manager.id);
    const server = t.app.getHttpServer();
    const reads = [
      request(server).get(`${ADMIN_REPORTS}?limit=100`).set('Cookie', manager.cookie),
      request(server).get(`${ADMIN_REPORTS}/${reportId}`).set('Cookie', manager.cookie),
      request(server).get(`${ADMIN_REPORTS}/${reportId}`).set('Cookie', dpo.cookie),
      request(server).get(`${ADMIN_REPORTS}/${reportId}/history`).set('Cookie', manager.cookie),
      request(server).get(`${ADMIN_REPORTS}/${reportId}/notes`).set('Cookie', analyst.cookie),
      request(server).get(`${ADMIN_REPORTS}/${reportId}/messages`).set('Cookie', manager.cookie),
      request(server).get(`${ADMIN_REPORTS}/${reportId}/attachments`).set('Cookie', manager.cookie),
    ];
    for (const res of await Promise.all(reads)) {
      expect(res.status).toBe(200);
      // O relato de teste tem `XQZ`; a identificação, `KWZ`.
      expect(JSON.stringify(res.body)).not.toContain('KWZ');
    }
    const detail = await request(server).get(`${ADMIN_REPORTS}/${reportId}`).set('Cookie', manager.cookie);
    expect(detail.body).toMatchObject({ hasIdentity: true });
    const requestId = ((await requestReveal(t, manager, reportId).expect(201)).body as { id: string }).id;
    await decide(t, dpo, requestId, 'approval').expect(200);
    const audit = await withRole(t.database, 'superuser', async (c) =>
      (await c.query(`SELECT metadata::text FROM audit_logs`)).rows.map((r: { metadata: string | null }) => r.metadata),
    );
    expect(JSON.stringify(audit)).not.toContain('KWZ');
    expect(t.logs.text()).not.toContain('KWZ');
    expect(t.worker.logs.text()).not.toContain('KWZ');
  });

  it('o lacre gravado no banco não tem a identificação em claro (varredura como superusuário)', async () => {
    await identifiedReport(t, { name: 'Lacre XQZ XQZ XQZ', contact: 'contato-longo-XQZ-XQZ' });
    const hits = await withRole(
      t.database,
      'superuser',
      async (c) =>
        (
          await c.query(
            `SELECT count(*)::int AS n FROM reporter_identities
            WHERE position(convert_to('Lacre XQZ', 'UTF8') IN payload_enc) > 0
               OR position(convert_to('contato-longo', 'UTF8') IN payload_enc) > 0
               OR position(convert_to('Lacre', 'UTF8') IN wrapped_dek) > 0`,
          )
        ).rows,
    );
    expect(hits).toEqual([{ n: 0 }]);
  });

  it('expurgo: apaga identificação e pedidos na transação de quem chama; repetir não falha', async () => {
    const reportId = await identifiedReport(t);
    await requestReveal(t, manager, reportId).expect(201);
    const vault = t.app.get(IdentityVaultService);
    const first = await t.ds.transaction((m) => vault.deleteAllForReport(m, reportId));
    expect(first).toEqual({ requests: 1, identity: 1 });
    const again = await t.ds.transaction((m) => vault.deleteAllForReport(m, reportId));
    expect(again).toEqual({ requests: 0, identity: 0 });
    const left = await withRole(
      t.database,
      'superuser',
      async (c) =>
        (
          await c.query(
            `SELECT (SELECT count(*)::int FROM reporter_identities WHERE report_id = $1) AS ids,
                  (SELECT count(*)::int FROM identity_reveal_requests WHERE report_id = $1) AS reqs`,
            [reportId],
          )
        ).rows,
    );
    expect(left).toEqual([{ ids: 0, reqs: 0 }]);
  });

  it('expurgo desfeito junto com a transação de quem chama', async () => {
    const reportId = await identifiedReport(t);
    const vault = t.app.get(IdentityVaultService);
    await expect(
      t.ds.transaction(async (m) => {
        await vault.deleteAllForReport(m, reportId);
        throw new Error('falha depois');
      }),
    ).rejects.toThrow('falha depois');
    const left = await withRole(
      t.database,
      'superuser',
      async (c) =>
        (await c.query(`SELECT count(*)::int AS n FROM reporter_identities WHERE report_id = $1`, [reportId])).rows,
    );
    expect(left).toEqual([{ n: 1 }]);
  });
});
