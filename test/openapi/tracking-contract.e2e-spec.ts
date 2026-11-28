import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { DataSource } from 'typeorm';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import { addStatusHistory, createBareReport } from '../support/factories.js';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, openAccess, submitReport } from '../public-tracking/support.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

/** Validadores provisórios da tela de acompanhamento do portal (feature 003 do front, só leitura). Sem o repositório, pula. */
const PORTAL_TYPES = join(
  import.meta.dirname,
  '../../../canal-denuncias-web/projects/portal/src/app/features/tracking/tracking.types.ts',
);

interface Operation {
  responses: Record<string, { description?: string; content?: Record<string, { schema: JsonSchema }> }>;
  security?: unknown[];
}
type Doc = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, JsonSchema>; securitySchemes?: Record<string, unknown> };
};
const publicDoc = () =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../../openapi/public.json'), 'utf8')) as Doc;

export function expectContract(method: string, path: string, res: Response): void {
  const doc = publicDoc();
  const op = doc.paths[path]?.[method];
  expect(op, `${method.toUpperCase()} ${path} ausente no OpenAPI`).toBeDefined();
  const documented = op!.responses[String(res.status)];
  expect(documented, `${method.toUpperCase()} ${path} → ${res.status} não documentado`).toBeDefined();
  const schema = documented.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, doc.components?.schemas ?? {})).toEqual([]);
}

/** Um app por arquivo: as partes (abertura, andamento) usam o mesmo. */
let shared: TestApp | undefined;
const sharedApp = async () => (shared ??= await createTrackingApp());

afterAll(async () => {
  await shared?.close();
});

/** Contrato da abertura do acesso (T015, contracts/acompanhamento-api.md, R8). */
describe('Contrato OpenAPI do acompanhamento — abertura do acesso (e2e)', () => {
  let t: TestApp;
  let report: { protocol: string; accessKey: string };

  beforeAll(async () => {
    t = await sharedApp();
    report = await submitReport(t);
  }, 120_000);

  it('200, 400 e 401 reais batem com o OpenAPI; 429 e 503 documentados', async () => {
    expectContract('post', '/api/public/v1/tracking/sessions', await openAccess(t, report).expect(200));
    expectContract('post', '/api/public/v1/tracking/sessions', await openAccess(t, { protocol: '' }).expect(400));
    expectContract(
      'post',
      '/api/public/v1/tracking/sessions',
      await openAccess(t, { protocol: 'DV-00000-00000', accessKey: 'x' }).expect(401),
    );
    const op = publicDoc().paths['/api/public/v1/tracking/sessions']?.post;
    expect(JSON.stringify(op?.responses['401'])).toContain('INVALID_CREDENTIALS');
    expect(JSON.stringify(op?.responses['429'])).toContain('TOO_MANY_ATTEMPTS');
    expect(op?.responses['503']).toBeDefined();
  });

  it('esquema de segurança Bearer opaco "reporter" publicado', () => {
    expect(publicDoc().components.securitySchemes?.reporter).toEqual({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'opaque',
    });
  });

  it('429 declara o cabeçalho Retry-After; admin.json sem o esquema "reporter"; 401 sem descrição repetida', () => {
    const op = publicDoc().paths['/api/public/v1/tracking/sessions']?.post as unknown as {
      responses: Record<string, { headers?: Record<string, { schema?: { type?: string } }> }>;
    };
    expect(op.responses['429'].headers?.['Retry-After']?.schema?.type).toBe('integer');
    const admin = JSON.parse(readFileSync(join(import.meta.dirname, '../../openapi/admin.json'), 'utf8')) as Doc;
    expect(admin.components.securitySchemes?.reporter).toBeUndefined();
    for (const [path, method] of [
      ['/api/public/v1/me/report', 'get'],
      ['/api/public/v1/tracking/sessions/current', 'delete'],
    ] as const) {
      const description = publicDoc().paths[path]?.[method]?.responses['401']?.description ?? '';
      expect(description.match(/REPORTER_UNAUTHORIZED/g), `${method} ${path}`).toHaveLength(1);
    }
  });

  it.skipIf(!existsSync(PORTAL_TYPES))('o toAccessGrant do portal aceita a resposta real sem mudança', async () => {
    const { toAccessGrant } = (await import(PORTAL_TYPES)) as {
      toAccessGrant: (body: unknown) => { token: string; expiresAt: Date };
    };
    const res = await openAccess(t, report).expect(200);
    const grant = toAccessGrant(res.body);
    expect(grant.token).toBe(res.body.token);
    expect(grant.expiresAt.toISOString()).toBe(res.body.expiresAt);
  });
});

/** Contrato do andamento (T024): resposta real × OpenAPI e × `toTrackingReport` do portal, para cada status público. */
describe('Contrato OpenAPI do acompanhamento — andamento (e2e)', () => {
  let t: TestApp;
  const cases: Array<[string, Record<string, unknown>]> = [
    ['RECEIVED', {}],
    ['UNDER_INVESTIGATION', {}],
    ['AWAITING_REPORTER', { replyDueAt: new Date('2026-12-05T15:00:00Z') }],
    ['INVALID', {}],
    ['CONCLUDED', { outcome: 'SUBSTANTIATED' }],
  ];
  const get = async (status: string, extra: Record<string, unknown>) => {
    const ds = t.app.get(DataSource);
    const { id } = await createBareReport(ds, { status, ...extra });
    await addStatusHistory(ds, id, [{ to: 'RECEIVED', at: new Date('2026-11-18T13:00:00Z') }]);
    if (status !== 'RECEIVED') await addStatusHistory(ds, id, [{ to: status, at: new Date('2026-11-20T13:00:00Z') }]);
    const { token } = await t.app.get(ReporterSessions).issue(id);
    return request(t.app.getHttpServer())
      .get('/api/public/v1/me/report')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  };

  beforeAll(async () => {
    t = await sharedApp();
  }, 120_000);

  it.each(cases)('%s: 200 real bate com o OpenAPI', async (status, extra) => {
    expectContract('get', '/api/public/v1/me/report', await get(status, extra));
  });

  it('401 real bate com o OpenAPI e a rota declara o esquema "reporter"', async () => {
    const res = await request(t.app.getHttpServer()).get('/api/public/v1/me/report').expect(401);
    expectContract('get', '/api/public/v1/me/report', res);
    expect(publicDoc().paths['/api/public/v1/me/report']?.get?.security).toEqual([{ reporter: [] }]);
  });

  it.skipIf(!existsSync(PORTAL_TYPES))('o toTrackingReport do portal aceita cada resposta real sem mudança', async () => {
    const { toTrackingReport } = (await import(PORTAL_TYPES)) as { toTrackingReport: (body: unknown) => unknown };
    for (const [status, extra] of cases) {
      const res = await get(status, extra);
      expect(toTrackingReport(res.body)).toEqual(res.body);
    }
  });
});
