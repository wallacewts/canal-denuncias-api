import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import { cryptoDeps } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import { ADMIN_REPORTS, auditFor, caseReport, createCaseApp, session, type CaseApp } from './support.js';

/**
 * Notas internas (US5, CASE-06, research R8, D86): escrita por quem trata, leitura por quem lê (o DPO lê e não
 * escreve), texto cifrado com AAD por nota, paginação por cursor em ordem de criação, trilha antes da resposta e nenhuma
 * rota pública com notas.
 */
describe('Notas internas (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let otherAnalyst: StaffSession;
  let dpo: StaffSession;

  const create = (who: StaffSession, id: string, body: object) =>
    request(t.app.getHttpServer()).post(`${ADMIN_REPORTS}/${id}/notes`).set('Cookie', who.cookie).send(body);
  const list = (who: StaffSession, id: string, query = '') =>
    request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${id}/notes${query}`).set('Cookie', who.cookie);

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    otherAnalyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('Gestora e Analista atribuída escrevem; texto cifrado por nota; trilha sem texto', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const res = await create(manager, id, { body: 'Contato com a TI XQZ' }).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      author: { id: manager.id, name: expect.any(String) },
      createdAt: expect.any(String),
      body: 'Contato com a TI XQZ',
    });
    await create(analyst, id, { body: 'Planilha conferida' }).expect(201);

    const [row] = (await t.ds.query(`SELECT id::text, author_id::text, body_enc FROM internal_notes WHERE id = $1`, [
      res.body.id,
    ])) as Array<{ id: string; author_id: string; body_enc: Buffer }>;
    expect(row.author_id).toBe(manager.id);
    expect(row.body_enc.includes(Buffer.from('XQZ'))).toBe(false);
    const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
      id,
    ])) as Array<{
      wrapped: Buffer;
    }>;
    const deps = cryptoDeps(t.app);
    const opened = await deps.dataKeys.withReportKey(wrapped.toString('utf8'), (dek) =>
      deps.records.openText(dek, encryptionContext('internal_notes.body_enc', row.id), row.body_enc),
    );
    expect(opened).toBe('Contato com a TI XQZ');

    const [audit] = await auditFor(t, res.body.id, ['INTERNAL_NOTE_CREATED']);
    expect(audit).toMatchObject({ resource_type: 'internal_note', metadata: { reportId: id } });
    expect(JSON.stringify(await auditFor(t, id))).not.toContain('XQZ');
  });

  it('o DPO lê e não escreve; Analista não atribuída recebe 404', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await create(analyst, id, { body: 'Uma' }).expect(201);
    await create(dpo, id, { body: 'Do DPO' }).expect(403);
    const res = await list(dpo, id).expect(200);
    expect(res.body.items.map((n: { body: string }) => n.body)).toEqual(['Uma']);
    await list(otherAnalyst, id).expect(404);
    await create(otherAnalyst, id, { body: 'x' }).expect(404);
  });

  it('paginação por cursor em ordem de criação; INTERNAL_NOTES_VIEWED com a contagem', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    for (const body of ['n1', 'n2', 'n3']) await create(manager, id, { body }).expect(201);
    const first = await list(manager, id, '?limit=2').expect(200);
    expect(first.body.items.map((n: { body: string }) => n.body)).toEqual(['n1', 'n2']);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const second = await list(manager, id, `?limit=2&after=${first.body.nextCursor as string}`).expect(200);
    expect(second.body).toMatchObject({ nextCursor: null });
    expect(second.body.items.map((n: { body: string }) => n.body)).toEqual(['n3']);
    const audits = await auditFor(t, id, ['INTERNAL_NOTES_VIEWED']);
    expect(audits.map((a) => a.metadata)).toEqual([{ count: 2 }, { count: 1 }]);
    await list(manager, id, '?after=XQZ').expect(400);
  });

  it('validação sem eco; 410 em expurgada', async () => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    for (const body of [{ body: '' }, { body: '   ' }, { body: 'x'.repeat(5001) }, { body: 'ok', extra: 'XQZ' }, {}]) {
      expect(JSON.stringify((await create(manager, id, body).expect(400)).body)).not.toContain('XQZ');
    }
    await create(manager, id, { body: 'x'.repeat(5000) }).expect(201);
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [id]);
    expect((await create(manager, id, { body: 'x' }).expect(410)).body.code).toBe('REPORT_SHREDDED');
    await list(manager, id).expect(410);
  });

  it('nenhuma rota pública expõe notas (contrato público e andamento do denunciante)', async () => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    await create(manager, id, { body: 'Nota secreta XQZ' }).expect(201);
    // Nenhum caminho nem schema público fala de notas internas (`evidenceNotes` é campo do relato enviado).
    const doc = JSON.parse(readFileSync(join(import.meta.dirname, '../../openapi/public.json'), 'utf8')) as {
      paths: Record<string, unknown>;
    };
    expect(Object.keys(doc.paths).filter((p) => /note/i.test(p))).toEqual([]);
    expect(JSON.stringify(doc).replaceAll('evidenceNotes', '')).not.toMatch(/internal|note/i);
    const { token } = await t.app.get(ReporterSessions).issue(id);
    const res = await request(t.app.getHttpServer())
      .get('/api/public/v1/me/report')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(JSON.stringify(res.body)).not.toMatch(/note/i);
  });
});
