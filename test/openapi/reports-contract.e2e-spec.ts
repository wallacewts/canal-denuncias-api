import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { DataSource } from 'typeorm';
import { Role } from '../../src/common/enums/role.enum.js';
import type { TestClock } from '../support/auth-clock.js';
import { createBareReport, createCategory, createEncryptedReport, cryptoDeps } from '../support/factories.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';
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
/** Um app por arquivo (o ambiente do banco da suíte é lido uma vez): as duas partes usam o mesmo. */
let shared: (TestApp & { clock: TestClock }) | undefined;
const sharedApp = async () => (shared ??= await createUsersApp());

afterAll(async () => {
  await shared?.close();
});

describe('Contrato OpenAPI das denúncias — envio (e2e)', () => {
  let t: TestApp;
  const publicDoc = () => load('public.json');
  const send = (body: object) => request(t.app.getHttpServer()).post('/api/public/v1/reports').send(body);

  beforeAll(async () => {
    t = await sharedApp();
  }, 120_000);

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

const ADMIN_REPORTS = '/api/admin/v1/reports';

/**
 * Contrato das rotas administrativas das denúncias (T027, T033): o documento publica o schema de sucesso fechado e os
 * erros no formato ApiError, e as respostas REAIS batem com o `openapi/admin.json`, que o cliente do backoffice usa.
 */
describe('Contrato OpenAPI das denúncias — área administrativa (e2e)', () => {
  const adminDoc = () => load('admin.json');

  describe('caixa (GET /reports)', () => {
    let t: TestApp & { clock: TestClock };
    let ds: DataSource;
    let manager: StaffSession;
    let admin: StaffSession;
    const list = (who: StaffSession, query: Record<string, string | number> = {}) =>
      request(t.app.getHttpServer()).get(ADMIN_REPORTS).query(query).set('Cookie', who.cookie);

    beforeAll(async () => {
      t = await sharedApp();
      ds = t.app.get(DataSource);
      manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
      admin = await staffWithSession(t, Role.ADMIN);
    }, 120_000);

    it('documento: Page<ReportSummary> fechado e erros 400, 401 e 403 como ApiError', () => {
      const responses = adminDoc().paths[ADMIN_REPORTS]?.get?.responses ?? {};
      const page = responses['200']?.content?.['application/json']?.schema;
      expect(page?.additionalProperties).toBe(false);
      expect(Object.keys(page?.properties ?? {}).sort()).toEqual(['items', 'nextCursor']);
      for (const status of ['400', '401', '403']) {
        expect(responses[status]?.content?.['application/json']?.schema, status).toEqual({
          $ref: '#/components/schemas/ApiError',
        });
      }
    });

    it('respostas reais: página com e sem responsável, prazo e prioridade; 400 e 403', async () => {
      const categoryId = (await createCategory(ds)).id;
      await createBareReport(ds, { categoryId, assignedToId: manager.id, dueAt: new Date(), priority: 'HIGH' });
      await createBareReport(ds, { categoryId });
      await createBareReport(ds, { categoryId, status: 'AWAITING_REPORTER' });
      const page = await list(manager, { categoryId, limit: 2 }).expect(200);
      expect(page.body.items).toHaveLength(2);
      expectContract(adminDoc(), 'get', ADMIN_REPORTS, page);
      const next = await list(manager, { categoryId, after: page.body.nextCursor as string }).expect(200);
      expectContract(adminDoc(), 'get', ADMIN_REPORTS, next);
      expectContract(adminDoc(), 'get', ADMIN_REPORTS, await list(manager, { after: 'XQZ' }).expect(400));
      expectContract(adminDoc(), 'get', ADMIN_REPORTS, await list(admin).expect(403));
    });
  });
  describe('detalhe (GET /reports/{id})', () => {
    let t: TestApp & { clock: TestClock };
    let ds: DataSource;
    let manager: StaffSession;
    let auditor: StaffSession;
    const DETAIL = `${ADMIN_REPORTS}/{id}`;
    const get = (who: StaffSession, id: string) =>
      request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${id}`).set('Cookie', who.cookie);

    beforeAll(async () => {
      t = await sharedApp();
      ds = t.app.get(DataSource);
      manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
      auditor = await staffWithSession(t, Role.AUDITOR);
    }, 120_000);

    it('documento: ReportDetail fechado com o relato; 400, 401, 403, 404 e 410 publicados', () => {
      const responses = adminDoc().paths[DETAIL]?.get?.responses ?? {};
      const detail = responses['200']?.content?.['application/json']?.schema;
      expect(detail?.additionalProperties).toBe(false);
      expect(Object.keys(detail?.properties ?? {})).toEqual(
        expect.arrayContaining(['content', 'hasIdentity', 'outcome', 'closedAt', 'overdue']),
      );
      for (const status of ['400', '401', '403', '404', '410']) expect(responses[status], status).toBeDefined();
      expect(JSON.stringify(responses['410'])).toContain('REPORT_SHREDDED');
    });

    it('respostas reais: relato mínimo e completo, 404, 410, 400 e 403', async () => {
      const description = 'Relato mínimo do teste de contrato do detalhe, com mais de cem caracteres exigidos. '.repeat(2);
      const minimal = await createEncryptedReport(ds, cryptoDeps(t.app), { v: 1, description });
      expectContract(adminDoc(), 'get', DETAIL, await get(manager, minimal.report.id).expect(200));
      const full = await createEncryptedReport(ds, cryptoDeps(t.app), {
        v: 1,
        description,
        occurredOn: '2026-10-05',
        location: 'Sede',
        affectedSystems: 'CRM',
        dataTypes: ['OTHER'],
        involved: [{ name: 'Fulano' }],
        howKnown: 'Vi',
        evidenceNotes: 'Print',
      });
      expectContract(adminDoc(), 'get', DETAIL, await get(manager, full.report.id).expect(200));
      expectContract(adminDoc(), 'get', DETAIL, await get(manager, randomUUID()).expect(404));
      const shredded = await createBareReport(ds, { shreddedAt: new Date() });
      expectContract(adminDoc(), 'get', DETAIL, await get(manager, shredded.id).expect(410));
      expectContract(adminDoc(), 'get', DETAIL, await get(manager, 'XQZ').expect(400));
      expectContract(adminDoc(), 'get', DETAIL, await get(auditor, full.report.id).expect(403));
    });
  });
});
