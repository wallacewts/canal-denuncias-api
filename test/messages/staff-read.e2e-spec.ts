import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { newRecordId } from '../../src/modules/crypto/record-id.js';
import { ADMIN_REPORTS, auditFor, caseReport, session, type CaseApp } from '../case-management/support.js';
import { createMessage, createUser } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import { createMessagesApp, messageRows, readAsStaff, sealBody } from './support.js';

/**
 * Leitura pela equipe (US4, MSG-04, research R4, D87, D91): `reports.read` (o DPO lê), página por cursor em ordem de
 * criação, nome de quem escreveu na equipe, instante exato, `read` sem o instante; só quem trata marca como lidas as do
 * denunciante (a página devolvida); `MESSAGES_VIEWED` antes da resposta.
 */
describe('GET /api/admin/v1/reports/:id/messages (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let otherAnalyst: StaffSession;
  let dpo: StaffSession;

  beforeAll(async () => {
    t = await createMessagesApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    otherAnalyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  /** Conversa com corpos cifrados de verdade, em ordem de id e de criação. */
  async function conversation(reportId: string, authors: Array<'REPORTER' | 'STAFF'>, staffId: string) {
    const ids: string[] = [];
    for (const [i, author] of authors.entries()) {
      const id = newRecordId();
      await createMessage(t.ds, {
        id,
        reportId,
        authorType: author,
        authorUserId: author === 'STAFF' ? staffId : null,
        createdAt: new Date(Date.UTC(2026, 10, 28, 12, i)),
        sealed: await sealBody(t, reportId, id, `Mensagem ${i} XQZ`),
      });
      ids.push(id);
    }
    return ids;
  }

  it('DPO lê sem marcar; Analista atribuída lê e marca só a página; ordem, autor, instante exato e read', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    // Quem escreveu foi desativada depois: o nome continua para a equipe.
    const former = await createUser(t.ds, { roles: [Role.ANALYST], name: 'Analista Que Saiu' });
    const ids = await conversation(id, ['STAFF', 'REPORTER', 'REPORTER', 'STAFF', 'REPORTER'], former.id);
    await t.ds.query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [former.id]);

    const byDpo = await readAsStaff(t, dpo, id).expect(200);
    expect(byDpo.headers['cache-control']).toMatch(/no-store/);
    expect(byDpo.body.nextCursor).toBeNull();
    expect(byDpo.body.items.map((m: { id: string }) => m.id)).toEqual(ids);
    expect(byDpo.body.items[0]).toEqual({
      id: ids[0],
      author: { type: 'STAFF', user: { id: former.id, name: 'Analista Que Saiu' } },
      body: 'Mensagem 0 XQZ',
      createdAt: '2026-11-28T12:00:00.000Z',
      read: false,
    });
    expect(byDpo.body.items[1].author).toEqual({ type: 'REPORTER' });
    for (const item of byDpo.body.items)
      expect(Object.keys(item).sort()).toEqual(['author', 'body', 'createdAt', 'id', 'read']);
    expect((await messageRows(t, id)).every((r) => r.read_at === null)).toBe(true);

    const page = await readAsStaff(t, analyst, id, '?limit=3').expect(200);
    expect(page.body.items.map((m: { id: string }) => m.id)).toEqual(ids.slice(0, 3));
    expect(page.body.items.map((m: { read: boolean }) => m.read)).toEqual([false, true, true]);
    const rows = await messageRows(t, id);
    const readOf = (mid: string) => rows.find((r) => r.id === mid)!.read_at !== null;
    expect(ids.map(readOf)).toEqual([false, true, true, false, false]);

    const next = await readAsStaff(t, manager, id, `?limit=3&after=${page.body.nextCursor}`).expect(200);
    expect(next.body.items.map((m: { id: string }) => m.id)).toEqual(ids.slice(3));
    expect(next.body.items.map((m: { read: boolean }) => m.read)).toEqual([false, true]);

    const viewed = await auditFor(t, id, ['MESSAGES_VIEWED']);
    expect(viewed.map((a) => [a.actor_user_id, a.metadata])).toEqual([
      [dpo.id, { count: 5, marked: 0 }],
      [analyst.id, { count: 3, marked: 2 }],
      [manager.id, { count: 2, marked: 1 }],
    ]);
    expect(viewed.every((a) => a.actor_type === 'STAFF' && a.resource_type === 'report')).toBe(true);
    expect(JSON.stringify(viewed)).not.toContain('XQZ');
  });

  it('a leitura do denunciante aparece como read nas mensagens da equipe, sem o instante', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const [mid] = await conversation(id, ['STAFF'], analyst.id);
    await t.ds.query(`UPDATE messages SET read_at = now() WHERE id = $1`, [mid]);
    const res = await readAsStaff(t, analyst, id).expect(200);
    expect(res.body.items[0].read).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('readAt');
  });

  it('404 fora do escopo (igual ao inexistente), 410 expurgada, 401 sem sessão, 400 cursor inválido', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await readAsStaff(t, otherAnalyst, id).expect(404);
    await readAsStaff(t, manager, '01900000-0000-7000-8000-000000000999').expect(404);
    await readAsStaff(t, manager, id, '?after=XQZ').expect(400);
    await request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${id}/messages`).expect(401);
    const shredded = await caseReport(t, { status: 'ARCHIVED' });
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [shredded]);
    await readAsStaff(t, manager, shredded).expect(410);
  });
});
