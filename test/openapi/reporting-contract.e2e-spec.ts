import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Response } from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { category, createReportingApp, get, insertMany, session, sp, type ReportingApp } from '../reporting/support.js';
import type { StaffSession } from '../users/support.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

/**
 * Contrato dos indicadores (T020, contracts/relatorios-api.md): as respostas reais — 200, 400 e 403 — batem com o schema
 * publicado em `openapi/admin.json`, do qual o front gera o cliente; o CSV aparece como `text/csv`.
 */
interface Operation {
  parameters?: Array<{ name: string; in: string }>;
  responses: Record<string, { content?: Record<string, { schema: JsonSchema }> }>;
}
type Doc = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, JsonSchema> } };
const doc = JSON.parse(readFileSync(join(import.meta.dirname, '../../openapi/admin.json'), 'utf8')) as Doc;

function expectContract(path: string, res: Response): void {
  const op = doc.paths[path]?.get;
  expect(op, `GET ${path} ausente no OpenAPI`).toBeDefined();
  const schema = op!.responses[String(res.status)]?.content?.['application/json']?.schema;
  expect(schema, `GET ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, doc.components?.schemas ?? {})).toEqual([]);
}

describe('Contrato OpenAPI dos indicadores (e2e)', () => {
  let t: ReportingApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  const R = '/api/admin/v1/reporting';

  beforeAll(async () => {
    t = await createReportingApp('2026-11-29T15:00:00.000Z');
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    const categoryId = (await category(t)).id;
    await insertMany(t, 4, { categoryId, receivedAt: sp('2026-11-10T10:00:00') });
    await insertMany(t, 1, { categoryId, reporterType: 'PARTNER', receivedAt: sp('2026-11-10T10:00:00') });
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it('resumo e série: 200 (com "<3"), 400 e 403 conforme o schema publicado', async () => {
    expectContract(`${R}/summary`, await get(t, manager, '/summary?from=2026-11-01&to=2026-11-29').expect(200));
    expectContract(`${R}/summary`, await get(t, manager, '/summary?from=2026-11-01').expect(400));
    expectContract(`${R}/summary`, await get(t, analyst, '/summary').expect(403));
    expectContract(`${R}/monthly`, await get(t, manager, '/monthly?months=3').expect(200));
    expectContract(`${R}/monthly`, await get(t, manager, '/monthly?months=99').expect(400));
    expectContract(`${R}/monthly`, await get(t, analyst, '/monthly').expect(403));
  });

  it('parâmetros declarados e CSV como text/csv', async () => {
    const names = (path: string) => (doc.paths[`${R}/${path}`].get.parameters ?? []).map((p) => p.name).sort();
    expect(names('summary')).toEqual(['from', 'to']);
    expect(names('monthly')).toEqual(['months']);
    expect(names('export.csv')).toEqual(['from', 'to']);
    expect(Object.keys(doc.paths[`${R}/export.csv`].get.responses['200'].content ?? {})).toEqual(['text/csv']);
    expectContract(`${R}/export.csv`, await get(t, manager, '/export.csv?from=2026-11-01').expect(400));
  });
});
