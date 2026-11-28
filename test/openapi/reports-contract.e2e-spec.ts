import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { createTestApp, type TestApp } from '../support/test-app.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

/** Validador e montador do portal (feature 002 do front, só leitura). Sem o repositório ao lado (CI), pula. */
const PORTAL = join(import.meta.dirname, '../../../canal-denuncias-web/projects/portal/src/app/features/new-report');
const PORTAL_TYPES = join(PORTAL, 'report-submission.types.ts');

interface Operation {
  responses: Record<string, { description?: string; content?: Record<string, { schema: JsonSchema }> }>;
}
type Doc = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, JsonSchema> } };
const load = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, `../../openapi/${name}`), 'utf8')) as Doc;

function expectContract(doc: Doc, method: string, path: string, res: Response): void {
  const op = doc.paths[path]?.[method];
  expect(op, `${method.toUpperCase()} ${path} ausente no OpenAPI`).toBeDefined();
  const documented = op!.responses[String(res.status)];
  expect(documented, `${method.toUpperCase()} ${path} → ${res.status} não documentado`).toBeDefined();
  const schema = documented.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, doc.components?.schemas ?? {})).toEqual([]);
}

const DESCRIPTION = 'Relato de teste com o tamanho mínimo exigido pelo formulário do portal. '.repeat(2);

/**
 * Contrato do envio (T018, contracts/denuncias-api.md, R10): o 201 real bate com `openapi/public.json` e passa no
 * `toReceipt` do portal; corpos montados como o `toSubmission` (com e sem opcionais) são aceitos.
 */
describe('Contrato OpenAPI das denúncias — envio (e2e)', () => {
  let t: TestApp;
  const publicDoc = () => load('public.json');
  const send = (body: object) => request(t.app.getHttpServer()).post('/api/public/v1/reports').send(body);

  beforeAll(async () => {
    t = await createTestApp({ vault: 'api' });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it.each([
    ['mínimo', { reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: DESCRIPTION }],
    [
      'completo, data do fato como mês',
      {
        reporterType: 'PARTNER',
        categoryCode: 'SUSPICIOUS_ACTIVITY',
        description: DESCRIPTION,
        occurredOn: '2026-10',
        location: 'Sede',
        affectedSystems: 'CRM',
        dataTypes: ['CREDENTIALS'],
        involved: [{ name: 'Fulano', role: 'Analista' }],
        howKnown: 'Vi no sistema',
        evidenceNotes: 'Print',
      },
    ],
    [
      'completo, data do fato como dia',
      { reporterType: 'THIRD_PARTY', categoryCode: 'DATA_LEAK', description: DESCRIPTION, occurredOn: '2026-10-05' },
    ],
  ])('201 do corpo %s bate com o OpenAPI', async (_label, body) => {
    const res = await send(body).expect(201);
    expectContract(publicDoc(), 'post', '/api/public/v1/reports', res);
  });

  it('400 de validação e 409 PROTOCOL_UNAVAILABLE documentados', () => {
    const op = publicDoc().paths['/api/public/v1/reports']?.post;
    expect(op?.responses['400']).toBeDefined();
    expect(JSON.stringify(op?.responses['409'])).toContain('PROTOCOL_UNAVAILABLE');
  });

  it('400 real bate com o OpenAPI', async () => {
    const res = await send({ reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: 'curta' }).expect(400);
    expectContract(publicDoc(), 'post', '/api/public/v1/reports', res);
  });

  it.skipIf(!existsSync(PORTAL_TYPES))('o toReceipt do portal aceita a resposta real sem mudança', async () => {
    const { toReceipt } = (await import(PORTAL_TYPES)) as { toReceipt: (body: unknown) => unknown };
    const res = await send({ reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: DESCRIPTION }).expect(
      201,
    );
    expect(toReceipt(res.body)).toEqual(res.body);
  });
});
