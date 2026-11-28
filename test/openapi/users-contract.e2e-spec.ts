import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { DataSource } from 'typeorm';
import { Role } from '../../src/common/enums/role.enum.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, insertReport, staffWithSession, type StaffSession } from '../users/support.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

/**
 * Contrato das rotas de equipe (USERS-02 a USERS-06, `specs/005-team-user-management/contracts/users-api.md`) no
 * `openapi/admin.json`, que o cliente gerado do front usa: cada rota publica o schema de sucesso e os erros com status
 * e código (D56), e as respostas REAIS — de sucesso e de erro — batem com o schema publicado para aquele status.
 */
interface Operation {
  responses: Record<string, { description?: string; content?: Record<string, { schema: JsonSchema }> }>;
}
const doc = JSON.parse(readFileSync(join(import.meta.dirname, '../../openapi/admin.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, JsonSchema> };
};

const P = '/api/admin/v1/users';
const ROUTES: Array<[method: string, path: string, success: string]> = [
  ['post', P, '201'],
  ['get', P, '200'],
  ['get', `${P}/{id}`, '200'],
  ['patch', `${P}/{id}`, '200'],
  ['put', `${P}/{id}/status`, '200'],
  ['put', `${P}/{id}/roles`, '200'],
  ['post', `${P}/{id}/mfa-reset`, '204'],
];

const operation = (method: string, path: string): Operation => {
  const op = doc.paths[path]?.[method];
  if (!op) throw new Error(`${method.toUpperCase()} ${path} ausente no openapi/admin.json`);
  return op;
};

/** A resposta real precisa ter o status documentado e o corpo no schema publicado para ele. */
function expectContract(method: string, path: string, res: Response): void {
  const documented = operation(method, path).responses[String(res.status)];
  expect(documented, `${method.toUpperCase()} ${path} → ${res.status} não documentado`).toBeDefined();
  const schema = documented.content?.['application/json']?.schema;
  if (res.status === 204) {
    expect(res.text ?? '').toBe('');
    return;
  }
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, doc.components.schemas)).toEqual([]);
}

describe('Contrato OpenAPI das rotas de equipe (e2e)', () => {
  describe('documento publicado', () => {
    it.each(ROUTES)('%s %s: schema de sucesso e erros no formato ApiError', (method, path, success) => {
      const responses = operation(method, path).responses;
      if (success === '204') {
        expect(responses['204']).toBeDefined();
      } else {
        const schema = responses[success]?.content?.['application/json']?.schema;
        expect(schema, `${success} sem schema`).toBeDefined();
        expect(schema!.type).toBe('object');
        expect(schema!.additionalProperties).toBe(false);
      }
      for (const status of ['400', '401', '403']) {
        expect(responses[status]?.content?.['application/json']?.schema, status).toEqual({
          $ref: '#/components/schemas/ApiError',
        });
      }
      if (path.includes('{id}')) expect(responses['404'], '404').toBeDefined();
    });

    it('códigos de erro de domínio publicados por rota (D56)', () => {
      const codes = (method: string, path: string, status: string) =>
        operation(method, path).responses[status]?.description ?? '';
      expect(codes('post', P, '409')).toContain('EMAIL_ALREADY_REGISTERED');
      for (const path of [`${P}/{id}/status`, `${P}/{id}/roles`]) {
        expect(codes('put', path, '409')).toContain('LAST_ACTIVE_ADMIN');
        expect(codes('put', path, '409')).toContain('USER_HAS_ASSIGNED_REPORTS');
      }
    });

    it('a página segue o formato Page (items e nextCursor) e o cadastro devolve a senha provisória', () => {
      const page = operation('get', P).responses['200'].content!['application/json'].schema;
      expect(Object.keys(page.properties ?? {}).sort()).toEqual(['items', 'nextCursor']);
      const created = operation('post', P).responses['201'].content!['application/json'].schema;
      expect(Object.keys(created.properties ?? {}).sort()).toEqual(['temporaryPassword', 'user']);
    });
  });

  describe('respostas reais × schema publicado', () => {
    let t: TestApp & { clock: TestClock };
    let ds: DataSource;
    let admin: StaffSession;
    let analyst: StaffSession;
    const call = (method: 'get' | 'post' | 'patch' | 'put', url: string, who: StaffSession, body?: object) => {
      const req = request(t.app.getHttpServer())[method](url).set('Cookie', who.cookie);
      return body ? req.send(body) : req;
    };

    beforeAll(async () => {
      t = await createUsersApp();
      ds = t.app.get(DataSource);
      admin = await staffWithSession(t, Role.ADMIN);
      analyst = await staffWithSession(t, Role.ANALYST);
    }, 120_000);

    afterAll(async () => {
      await t?.close();
    });

    it('cadastro: 201 com a pessoa e a senha provisória; 409, 400 e 403 no formato ApiError', async () => {
      const email = `contrato.${randomUUID().slice(0, 8)}@empresa.test`;
      const created = await call('post', P, admin, { name: 'Contrato', email, roles: [Role.DPO] });
      expect(created.status).toBe(201);
      expectContract('post', P, created);
      const taken = await call('post', P, admin, { name: 'Outra', email, roles: [Role.DPO] });
      expect(taken.status).toBe(409);
      expect(taken.body.code).toBe('EMAIL_ALREADY_REGISTERED');
      expectContract('post', P, taken);
      expectContract('post', P, await call('post', P, admin, { name: 'X', email, roles: [], extra: 'XQZ' }));
      expectContract('post', P, await call('post', P, analyst, { name: 'X', email, roles: [Role.DPO] }));
    });

    it('lista e detalhe: Page<StaffUser>, StaffUser, 400 de cursor e 404', async () => {
      expectContract('get', P, await call('get', `${P}?limit=2`, admin));
      expectContract('get', P, await call('get', `${P}?after=XQZ`, admin));
      expectContract('get', `${P}/{id}`, await call('get', `${P}/${analyst.id}`, admin));
      const missing = await call('get', `${P}/${randomUUID()}`, admin);
      expect(missing.status).toBe(404);
      expectContract('get', `${P}/{id}`, missing);
    });

    it('nome, status, perfis e reset do MFA: sucesso e erros de domínio no schema', async () => {
      const target = await staffWithSession(t, Role.ANALYST);
      expectContract('patch', `${P}/{id}`, await call('patch', `${P}/${target.id}`, admin, { name: 'Novo nome' }));
      expectContract('put', `${P}/{id}/status`, await call('put', `${P}/${target.id}/status`, admin, { status: 'BLOCKED' }));
      expectContract('put', `${P}/{id}/status`, await call('put', `${P}/${admin.id}/status`, admin, { status: 'BLOCKED' }));

      const assigned = await staffWithSession(t, Role.ANALYST);
      await insertReport(ds, assigned.id);
      const disable = await call('put', `${P}/${assigned.id}/status`, admin, { status: 'DISABLED' });
      expect(disable.status).toBe(409);
      expect(disable.body).toMatchObject({ code: 'USER_HAS_ASSIGNED_REPORTS', details: { assignedReports: 1 } });
      expectContract('put', `${P}/{id}/status`, disable);
      const dropAnalyst = await call('put', `${P}/${assigned.id}/roles`, admin, { roles: [Role.DPO] });
      expect(dropAnalyst.status).toBe(409);
      expectContract('put', `${P}/{id}/roles`, dropAnalyst);
      expectContract('put', `${P}/{id}/roles`, await call('put', `${P}/${target.id}/roles`, admin, { roles: [Role.DPO] }));

      const reset = await call('post', `${P}/${target.id}/mfa-reset`, admin);
      expect(reset.status).toBe(204);
      expectContract('post', `${P}/{id}/mfa-reset`, reset);
      expectContract('post', `${P}/{id}/mfa-reset`, await call('post', `${P}/${randomUUID()}/mfa-reset`, admin));
    });
  });
});
