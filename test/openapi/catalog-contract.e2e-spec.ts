import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

/**
 * Contrato do catálogo (T025, contracts/catalog-api.md): as respostas reais — de sucesso e de erro — das rotas de
 * categorias e parâmetros batem com o schema publicado em `openapi/public.json` e `openapi/admin.json`, que os
 * clientes gerados do front usam; os erros de domínio aparecem com o código documentado.
 */
interface Operation {
  responses: Record<string, { description?: string; content?: Record<string, { schema: JsonSchema }> }>;
}
type Doc = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, JsonSchema> } };
const load = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, `../../openapi/${name}`), 'utf8')) as Doc;
const publicDoc = load('public.json');
const adminDoc = load('admin.json');

function expectContract(doc: Doc, method: string, path: string, res: Response): void {
  const op = doc.paths[path]?.[method];
  expect(op, `${method.toUpperCase()} ${path} ausente no OpenAPI`).toBeDefined();
  const documented = op!.responses[String(res.status)];
  expect(documented, `${method.toUpperCase()} ${path} → ${res.status} não documentado`).toBeDefined();
  const schema = documented.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, doc.components?.schemas ?? {})).toEqual([]);
}

describe('Contrato OpenAPI do catálogo (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let admin: StaffSession;
  let dpo: StaffSession;
  let analyst: StaffSession;
  const call = (method: 'get' | 'post' | 'patch' | 'put', url: string, who: StaffSession, body?: object) => {
    const req = request(t.app.getHttpServer())[method](url).set('Cookie', who.cookie);
    return body ? req.send(body) : req;
  };
  const C = '/api/admin/v1/categories';
  const S = '/api/admin/v1/settings';

  beforeAll(async () => {
    t = await createUsersApp();
    admin = await staffWithSession(t, Role.ADMIN);
    dpo = await staffWithSession(t, Role.DPO);
    analyst = await staffWithSession(t, Role.ANALYST);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('lista pública', async () => {
    const res = await request(t.app.getHttpServer()).get('/api/public/v1/categories').expect(200);
    expectContract(publicDoc, 'get', '/api/public/v1/categories', res);
  });

  it('categorias: sucesso e erros (400, 403, 404, 409 CATEGORY_CODE_TAKEN)', async () => {
    expectContract(adminDoc, 'get', C, await call('get', C, admin));
    expectContract(adminDoc, 'get', C, await call('get', C, analyst));
    const created = await call('post', C, admin, { code: 'CONTRATO_CAT', name: 'Contrato', sortOrder: 8 });
    expect(created.status).toBe(201);
    expectContract(adminDoc, 'post', C, created);
    const taken = await call('post', C, admin, { code: 'CONTRATO_CAT', name: 'Outra', sortOrder: 8 });
    expect(taken.status).toBe(409);
    expect(adminDoc.paths[C].post.responses['409'].description).toContain('CATEGORY_CODE_TAKEN');
    expectContract(adminDoc, 'post', C, taken);
    expectContract(adminDoc, 'post', C, await call('post', C, admin, { code: 'xqz', name: 'N', sortOrder: 1 }));
    const path = `${C}/{id}`;
    expectContract(adminDoc, 'patch', path, await call('patch', `${C}/${created.body.id}`, admin, { active: false }));
    expectContract(adminDoc, 'patch', path, await call('patch', `${C}/${randomUUID()}`, admin, { name: 'X' }));
    expectContract(adminDoc, 'patch', path, await call('patch', `${C}/${created.body.id}`, admin, { code: 'OUTRO' }));
  });

  it('categorias para os filtros da equipe (CAT-05): 200 e 403', async () => {
    const R = '/api/admin/v1/report-categories';
    expectContract(adminDoc, 'get', R, await call('get', R, analyst).expect(200));
    expectContract(adminDoc, 'get', R, await call('get', R, admin).expect(403));
  });

  it('parâmetros: sucesso e erros (400, 403, 404)', async () => {
    expectContract(adminDoc, 'get', S, await call('get', S, admin));
    expectContract(adminDoc, 'get', S, await call('get', S, analyst));
    const path = `${S}/{key}`;
    expectContract(adminDoc, 'put', path, await call('put', `${S}/sla.triageHours`, admin, { value: 72 }));
    expectContract(adminDoc, 'put', path, await call('put', `${S}/retention.invalidDays`, dpo, { value: 180 }));
    expectContract(adminDoc, 'put', path, await call('put', `${S}/sla.triageHours`, admin, { value: 0 }));
    expectContract(adminDoc, 'put', path, await call('put', `${S}/sla.triageHours`, dpo, { value: 72 }));
    expectContract(adminDoc, 'put', path, await call('put', `${S}/sla.inexistente`, admin, { value: 1 }));
  });
});
