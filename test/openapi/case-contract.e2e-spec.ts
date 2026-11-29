import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { caseReport, createCaseApp, session, transition, type CaseApp } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

interface Operation {
  responses: Record<string, { description?: string; content?: Record<string, { schema: JsonSchema }> }>;
}
type Doc = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, JsonSchema> } };
const adminDoc = () =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../../openapi/admin.json'), 'utf8')) as Doc;

/** A resposta real bate com o status documentado e o schema publicado (sem schema: 204 sem corpo). */
export function expectContract(method: string, path: string, res: Response): void {
  const doc = adminDoc();
  const op = doc.paths[path]?.[method];
  expect(op, `${method.toUpperCase()} ${path} ausente no OpenAPI`).toBeDefined();
  const documented = op!.responses[String(res.status)];
  expect(documented, `${method.toUpperCase()} ${path} → ${res.status} não documentado`).toBeDefined();
  if (res.status === 204) return;
  const schema = documented.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, doc.components?.schemas ?? {})).toEqual([]);
}

const BASE = '/api/admin/v1/reports';

/**
 * Contrato da gestão do caso (T016, contracts/gestao-caso-api.md, SC-008): respostas reais de cada rota validadas pelo
 * schema publicado em `openapi/admin.json`, inclusive os erros com código.
 */
describe('Contrato OpenAPI da gestão do caso (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let dpo: StaffSession;

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('transições: 200, 400 (validação e requisito), 403, 404, 409 e 410', async () => {
    const path = `${BASE}/{id}/transitions`;
    const id = await caseReport(t);
    expectContract('post', path, await transition(t, manager, id, { to: 'IN_TRIAGE' }).expect(200));
    expectContract('post', path, await transition(t, manager, id, { to: 'XQZ' }).expect(400));
    expectContract('post', path, await transition(t, manager, id, { to: 'INVALID' }).expect(400));
    expectContract('post', path, await transition(t, dpo, id, { to: 'INVALID' }).expect(403));
    expectContract('post', path, await transition(t, analyst, id, { to: 'INVALID' }).expect(404));
    expectContract('post', path, await transition(t, manager, randomUUID(), { to: 'INVALID' }).expect(404));
    expectContract('post', path, await transition(t, manager, id, { to: 'ARCHIVED' }).expect(409));
    const shredded = await caseReport(t, { status: 'IN_TRIAGE' });
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [shredded]);
    expectContract('post', path, await transition(t, manager, shredded, { to: 'INVALID', justification: 'x' }).expect(410));
    const vaultDown = await caseReport(t, { status: 'IN_TRIAGE' });
    vi.spyOn(t.app.get<KeyService>(KEY_SERVICE), 'decryptDataKey').mockRejectedValueOnce(
      new KeyServiceUnavailableError('unreachable'),
    );
    expectContract('post', path, await transition(t, manager, vaultDown, { to: 'INVALID', justification: 'x' }).expect(503));
  });

  it('equipe que pode ser bloqueada (CASE-09): 200, 400, 403, 404 e 410', async () => {
    const path = `${BASE}/{id}/blockable-users`;
    const id = await caseReport(t);
    const get = (who: StaffSession, target: string) =>
      request(t.app.getHttpServer()).get(`${BASE}/${target}/blockable-users`).set('Cookie', who.cookie);
    expectContract('get', path, await get(manager, id).expect(200));
    expectContract('get', path, await get(manager, 'XQZ').expect(400));
    expectContract('get', path, await get(analyst, id).expect(403));
    expectContract('get', path, await get(manager, randomUUID()).expect(404));
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [id]);
    expectContract('get', path, await get(manager, id).expect(410));
  });

  it('atribuição: PUT e DELETE assignee e assignable-users (200, 400, 403, 409)', async () => {
    const id = await caseReport(t);
    const put = (who: StaffSession, body: object, target = id) =>
      request(t.app.getHttpServer()).put(`${BASE}/${target}/assignee`).set('Cookie', who.cookie).send(body);
    const del = (who: StaffSession, target = id) =>
      request(t.app.getHttpServer()).delete(`${BASE}/${target}/assignee`).set('Cookie', who.cookie);
    const list = (who: StaffSession) =>
      request(t.app.getHttpServer()).get(`${BASE}/${id}/assignable-users`).set('Cookie', who.cookie);
    expectContract('get', `${BASE}/{id}/assignable-users`, await list(manager).expect(200));
    expectContract('get', `${BASE}/{id}/assignable-users`, await list(analyst).expect(403));
    expectContract('put', `${BASE}/{id}/assignee`, await put(manager, { userId: analyst.id }).expect(200));
    expectContract('put', `${BASE}/{id}/assignee`, await put(manager, { userId: 'XQZ' }).expect(400));
    expectContract('put', `${BASE}/{id}/assignee`, await put(manager, { userId: dpo.id }).expect(409));
    expectContract('put', `${BASE}/{id}/assignee`, await put(dpo, { userId: analyst.id }).expect(403));
    expectContract('delete', `${BASE}/{id}/assignee`, await del(manager).expect(200));
    const closed = await caseReport(t, { status: 'INVALID' });
    expectContract('delete', `${BASE}/{id}/assignee`, await del(manager, closed).expect(409));
    expectContract('delete', `${BASE}/{id}/assignee`, await del(manager, randomUUID()).expect(404));
  });

  it('bloqueios: lista, bloqueio (201 e 204), autodeclaração, desbloqueio e erros', async () => {
    const path = `${BASE}/{id}/access-blocks`;
    const id = await caseReport(t, { assignedToId: analyst.id });
    const post = (who: StaffSession, body: object) =>
      request(t.app.getHttpServer()).post(`${BASE}/${id}/access-blocks`).set('Cookie', who.cookie).send(body);
    expectContract('post', path, await post(manager, { userId: analyst.id, reason: 'Citada' }).expect(201));
    expectContract('post', path, await post(manager, { userId: analyst.id, reason: 'De novo' }).expect(409));
    expectContract('post', path, await post(manager, { userId: analyst.id }).expect(400));
    expectContract('post', path, await post(analyst, { userId: dpo.id, reason: 'x' }).expect(403));
    const list = request(t.app.getHttpServer()).get(`${BASE}/${id}/access-blocks`).set('Cookie', manager.cookie);
    expectContract('get', path, await list.expect(200));
    const del = (userId: string) =>
      request(t.app.getHttpServer()).delete(`${BASE}/${id}/access-blocks/${userId}`).set('Cookie', manager.cookie);
    expectContract('delete', `${path}/{userId}`, await del(analyst.id).expect(200));
    expectContract('delete', `${path}/{userId}`, await del(analyst.id).expect(409));
    const self = request(t.app.getHttpServer()).post(`${BASE}/${id}/access-blocks/me`).set('Cookie', dpo.cookie).send({});
    expectContract('post', `${path}/me`, await self.expect(204));
    const other = await caseReport(t);
    const selfByRoute = request(t.app.getHttpServer())
      .post(`${BASE}/${other}/access-blocks`)
      .set('Cookie', manager.cookie)
      .send({ userId: manager.id, reason: 'Eu mesma' });
    expectContract('post', path, await selfByRoute.expect(204));
  });

  it('cofre de chaves indisponível: 503 documentado na nota, no bloqueio e na autodeclaração (feature 017)', async () => {
    const id = await caseReport(t, { assignedToId: analyst.id });
    const keys = t.app.get<KeyService>(KEY_SERVICE);
    const down = () =>
      vi.spyOn(keys, 'decryptDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    const post = (who: StaffSession, suffix: string, body: object) =>
      request(t.app.getHttpServer()).post(`${BASE}/${id}/${suffix}`).set('Cookie', who.cookie).send(body);
    down();
    expectContract('post', `${BASE}/{id}/notes`, await post(analyst, 'notes', { body: 'Cofre fora' }).expect(503));
    down();
    const blocked = await post(manager, 'access-blocks', { userId: dpo.id, reason: 'Cofre fora' }).expect(503);
    expectContract('post', `${BASE}/{id}/access-blocks`, blocked);
    down();
    const self = await post(analyst, 'access-blocks/me', { reason: 'Cofre fora' }).expect(503);
    expectContract('post', `${BASE}/{id}/access-blocks/me`, self);
    const counts = (await t.ds.query(
      `SELECT (SELECT count(*)::int FROM internal_notes WHERE report_id = $1) AS notes,
              (SELECT count(*)::int FROM report_access_blocks WHERE report_id = $1) AS blocks`,
      [id],
    )) as Array<{ notes: number; blocks: number }>;
    expect(counts).toEqual([{ notes: 0, blocks: 0 }]);
  });

  it('prioridade: 200, 400, 403 e 409', async () => {
    const path = `${BASE}/{id}/priority`;
    const put = (who: StaffSession, target: string, body: object) =>
      request(t.app.getHttpServer()).put(`${BASE}/${target}/priority`).set('Cookie', who.cookie).send(body);
    const id = await caseReport(t);
    expectContract('put', path, await put(manager, id, { priority: 'MEDIUM' }).expect(200));
    expectContract('put', path, await put(manager, id, { priority: 'XQZ' }).expect(400));
    expectContract('put', path, await put(analyst, id, { priority: 'LOW' }).expect(403));
    expectContract('put', path, await put(manager, await caseReport(t, { status: 'ARCHIVED' }), { priority: 'LOW' }).expect(409));
  });

  it('notas: 201, 200 (página), 400, 403', async () => {
    const path = `${BASE}/{id}/notes`;
    const id = await caseReport(t, { assignedToId: analyst.id });
    const post = (who: StaffSession, body: object) =>
      request(t.app.getHttpServer()).post(`${BASE}/${id}/notes`).set('Cookie', who.cookie).send(body);
    expectContract('post', path, await post(analyst, { body: 'Nota do contrato' }).expect(201));
    expectContract('post', path, await post(analyst, { body: '' }).expect(400));
    expectContract('post', path, await post(dpo, { body: 'x' }).expect(403));
    const get = (query: string) =>
      request(t.app.getHttpServer()).get(`${BASE}/${id}/notes${query}`).set('Cookie', dpo.cookie);
    expectContract('get', path, await get('').expect(200));
    expectContract('get', path, await get('?after=XQZ').expect(400));
  });

  it('linha do tempo: 200 com todos os tipos de evento, 404 e 410', async () => {
    const path = `${BASE}/{id}/history`;
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    const put = (userId: string) =>
      request(t.app.getHttpServer()).put(`${BASE}/${id}/assignee`).set('Cookie', manager.cookie).send({ userId });
    await put(analyst.id).expect(200);
    await request(t.app.getHttpServer())
      .post(`${BASE}/${id}/access-blocks`)
      .set('Cookie', manager.cookie)
      .send({ userId: analyst.id, reason: 'x' })
      .expect(201);
    await request(t.app.getHttpServer()).delete(`${BASE}/${id}/access-blocks/${analyst.id}`).set('Cookie', manager.cookie).expect(200);
    await transition(t, manager, id, { to: 'INVALID', justification: 'Fora do escopo' }).expect(200);
    const get = (target: string) =>
      request(t.app.getHttpServer()).get(`${BASE}/${target}/history`).set('Cookie', dpo.cookie);
    const res = await get(id).expect(200);
    expect(new Set(res.body.items.map((e: { type: string }) => e.type))).toEqual(
      new Set(['STATUS_CHANGED', 'ASSIGNED', 'UNASSIGNED', 'ACCESS_BLOCKED', 'ACCESS_UNBLOCKED']),
    );
    expectContract('get', path, res);
    expectContract('get', path, await get(randomUUID()).expect(404));
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [id]);
    expectContract('get', path, await get(id).expect(410));
  });

  it('detalhe com o estado do caso', async () => {
    const id = await caseReport(t, { status: 'AWAITING_REPORTER', assignedToId: analyst.id });
    const res = await request(t.app.getHttpServer()).get(`${BASE}/${id}`).set('Cookie', manager.cookie).expect(200);
    expect(res.body.replyDueAt).toEqual(expect.any(String));
    expectContract('get', `${BASE}/{id}`, res);
  });
});
