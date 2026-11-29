import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Ajustes de contrato pedidos pelo front (feature 017, TRV-13, contracts/ajustes-contrato.md): o `openapi/*.json`
 * publicado descreve o que a API já faz. As respostas reais são conferidas nos testes de contrato de cada área.
 */
interface Header {
  schema?: { type?: string; minimum?: number };
}
interface Response {
  description?: string;
  headers?: Record<string, Header>;
  content?: Record<string, { schema: { $ref?: string } }>;
}
interface Schema {
  type?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  properties?: Record<string, Schema>;
}
interface Operation {
  responses: Record<string, Response>;
  requestBody?: { content: Record<string, { schema: Schema }> };
}
type Doc = { paths: Record<string, Record<string, Operation>> };
const load = (name: 'admin' | 'public') =>
  JSON.parse(readFileSync(join(import.meta.dirname, `../../openapi/${name}.json`), 'utf8')) as Doc;
const admin = load('admin');
const pub = load('public');

const op = (doc: Doc, method: string, path: string): Operation => {
  const found = doc.paths[path]?.[method];
  expect(found, `${method.toUpperCase()} ${path} ausente no OpenAPI`).toBeDefined();
  return found!;
};
const body = (o: Operation) => o.requestBody!.content['application/json'].schema;

describe('Contrato OpenAPI: ajustes do TRV-13 (feature 017)', () => {
  it.each([
    [admin, '/api/admin/v1/auth/sign-in', 'TOO_MANY_ATTEMPTS'],
    [admin, '/api/admin/v1/auth/mfa/challenge', 'TOO_MANY_ATTEMPTS'],
    [pub, '/api/public/v1/me/messages', 'TOO_MANY_MESSAGES'],
  ])('429 com Retry-After inteiro (mínimo 1): %#', (doc, path, code) => {
    const res = op(doc, 'post', path).responses['429'];
    expect(res?.description).toContain(code);
    expect(res?.headers?.['Retry-After']?.schema).toEqual({ type: 'integer', minimum: 1 });
    expect(res?.content?.['application/json']?.schema.$ref).toBe('#/components/schemas/ApiError');
  });

  it('PUT /settings/:key: value inteiro e 400 com o código estável', () => {
    const put = op(admin, 'put', '/api/admin/v1/settings/{key}');
    expect(body(put).properties?.value?.type).toBe('integer');
    expect(put.responses['400']?.description).toContain('SETTING_VALUE_OUT_OF_RANGE');
  });

  it('POST /categories: code com minLength coerente com a regex', () => {
    const code = body(op(admin, 'post', '/api/admin/v1/categories')).properties?.code;
    expect(code).toMatchObject({ minLength: 2, maxLength: 40, pattern: '^[A-Z][A-Z0-9_]{1,39}$' });
  });

  it.each([
    [admin, '/api/admin/v1/reports/{id}/notes'],
    [admin, '/api/admin/v1/reports/{id}/messages'],
    [admin, '/api/admin/v1/reports/{id}/access-blocks'],
    [admin, '/api/admin/v1/reports/{id}/access-blocks/me'],
    [pub, '/api/public/v1/me/messages'],
  ])('503 do cofre de chaves documentado: %#', (doc, path) => {
    const res = op(doc, 'post', path).responses['503'];
    expect(res?.description).toMatch(/cofre de chaves/);
    expect(res?.content?.['application/json']?.schema.$ref).toBe('#/components/schemas/ApiError');
  });
});
