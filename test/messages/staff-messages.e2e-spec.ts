import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { withoutRequestId } from '../auth/support.js';
import { auditFor, caseReport, session, type CaseApp } from '../case-management/support.js';
import { blockReport } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import { createMessagesApp, messageRows, openBody, sendAsStaff } from './support.js';

const NO_STORE = /no-store/;

/**
 * Envio pela equipe (US3, MSG-03, research R2, D88): `reports.treat` com escopo por registro, texto cifrado com a chave
 * da denúncia, autor da equipe gravado, recusa em encerrada e trilha com ator da equipe, sem texto.
 */
describe('POST /api/admin/v1/reports/:id/messages (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let otherAnalyst: StaffSession;
  let dpo: StaffSession;
  let admin: StaffSession;

  beforeAll(async () => {
    t = await createMessagesApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    otherAnalyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
    admin = await session(t, Role.ADMIN);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Gestora e Analista atribuída: 201 com autor e instante exato; texto só cifrado; trilha da equipe', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    for (const who of [analyst, manager]) {
      const res = await sendAsStaff(t, who, id, { body: `Pergunta de ${who.id} XQZ` }).expect(201);
      expect(res.headers['cache-control']).toMatch(NO_STORE);
      expect(Object.keys(res.body).sort()).toEqual(['author', 'body', 'createdAt', 'id', 'read']);
      expect(res.body).toMatchObject({
        author: { type: 'STAFF', user: { id: who.id } },
        body: `Pergunta de ${who.id} XQZ`,
        createdAt: t.reportsClock.now().toISOString(),
        read: false,
      });
      expect(typeof res.body.author.user.name).toBe('string');
      const row = (await messageRows(t, id)).find((r) => r.id === res.body.id)!;
      expect(row).toMatchObject({ author_type: 'STAFF', author_user_id: who.id, read_at: null });
      expect(row.body_enc.toString('latin1')).not.toContain('XQZ');
      expect(await openBody(t, id, row.id, row.body_enc)).toBe(`Pergunta de ${who.id} XQZ`);
      const [audit] = await auditFor(t, row.id, ['MESSAGE_SENT']);
      expect(audit).toMatchObject({
        resource_type: 'message',
        actor_type: 'STAFF',
        actor_user_id: who.id,
        metadata: { reportId: id },
      });
    }
  });

  it('em RECEIVED e IN_TRIAGE a Gestora também escreve', async () => {
    for (const status of ['RECEIVED', 'IN_TRIAGE']) {
      const id = await caseReport(t, { status });
      await sendAsStaff(t, manager, id, { body: 'Recebemos sua denúncia' }).expect(201);
    }
  });

  it('403 para DPO e Administrador sem perfil; 404 igual para não atribuída, bloqueada e inexistente', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await sendAsStaff(t, dpo, id, { body: 'x' }).expect(403);
    await sendAsStaff(t, admin, id, { body: 'x' }).expect(403);
    const notFound = await sendAsStaff(t, otherAnalyst, id, { body: 'x' }).expect(404);
    const missing = await sendAsStaff(t, manager, '01900000-0000-7000-8000-000000000999', { body: 'x' }).expect(404);
    await blockReport(t.ds, id, manager.id);
    const blocked = await sendAsStaff(t, manager, id, { body: 'x' }).expect(404);
    expect(withoutRequestId(blocked.body)).toEqual(withoutRequestId(notFound.body));
    expect(withoutRequestId(missing.body)).toEqual(withoutRequestId(notFound.body));
    expect(await messageRows(t, id)).toHaveLength(0);
  });

  it('410 em expurgada; 409 REPORT_CLOSED em encerrada', async () => {
    const shredded = await caseReport(t, { status: 'ARCHIVED' });
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [shredded]);
    await sendAsStaff(t, manager, shredded, { body: 'x' }).expect(410);
    for (const status of ['CONCLUDED', 'INVALID', 'ARCHIVED']) {
      const id = await caseReport(t, { status, assignedToId: analyst.id });
      const res = await sendAsStaff(t, manager, id, { body: 'Depois de encerrar XQZ' }).expect(409);
      expect(res.body.code).toBe('REPORT_CLOSED');
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
      expect(await messageRows(t, id)).toHaveLength(0);
    }
  });

  it('400 sem eco; cofre indisponível: 503 sem gravar', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    for (const body of [{ body: '' }, { body: '  ' }, { body: 'x'.repeat(5001) }, { body: 'ok', extra: 'XQZ' }, {}]) {
      const res = await sendAsStaff(t, analyst, id, body).expect(400);
      expect(res.headers['cache-control']).toMatch(NO_STORE);
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
    vi.spyOn(t.app.get<KeyService>(KEY_SERVICE), 'decryptDataKey').mockRejectedValueOnce(
      new KeyServiceUnavailableError('unreachable'),
    );
    await sendAsStaff(t, analyst, id, { body: 'Cofre fora XQZ' }).expect(503);
    expect(await messageRows(t, id)).toHaveLength(0);
  });
});
