import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Response } from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { caseReport, session } from '../case-management/support.js';
import {
  createAttachmentsApp,
  downloadAsReporter,
  downloadAsStaff,
  listAsReporter,
  listAsStaff,
  reporterToken,
  uploadAsReporter,
  uploadAsStaff,
  type AttachmentsApp,
} from '../attachments/support.js';
import { fakeExe } from '../attachments/samples.js';
import type { StaffSession } from '../users/support.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

interface Operation {
  responses: Record<string, { content?: Record<string, { schema: JsonSchema }> }>;
  requestBody?: { content: Record<string, { schema: JsonSchema }> };
}
type Doc = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, JsonSchema> } };
const doc = (name: 'public' | 'admin') =>
  JSON.parse(readFileSync(join(import.meta.dirname, `../../openapi/${name}.json`), 'utf8')) as Doc;

function expectContract(area: 'public' | 'admin', method: string, path: string, res: Response): void {
  const spec = doc(area);
  const op = spec.paths[path]?.[method];
  expect(op, `${method.toUpperCase()} ${path} ausente no OpenAPI`).toBeDefined();
  const documented = op!.responses[String(res.status)];
  expect(documented, `${method.toUpperCase()} ${path} → ${res.status} não documentado`).toBeDefined();
  if (res.status === 200 && path.endsWith('/content')) {
    expect(documented.content?.['application/octet-stream']).toBeDefined();
    return;
  }
  const schema = documented.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, spec.components?.schemas ?? {})).toEqual([]);
}

const PUBLIC = '/api/public/v1/me/attachments';
const PUBLIC_CONTENT = '/api/public/v1/me/attachments/{attachmentId}/content';
const ADMIN = '/api/admin/v1/reports/{id}/attachments';
const ADMIN_CONTENT = '/api/admin/v1/reports/{id}/attachments/{attachmentId}/content';

/** Contrato dos anexos (T038, contracts/anexos-api.md, SC-009): respostas reais validadas pelo schema publicado. */
describe('Contrato OpenAPI dos anexos (e2e)', () => {
  let t: AttachmentsApp;
  let manager: StaffSession;

  beforeAll(async () => {
    t = await createAttachmentsApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('corpo multipart documentado com file e messageId', () => {
    for (const [area, path] of [
      ['public', PUBLIC],
      ['admin', ADMIN],
    ] as const) {
      const body = doc(area).paths[path].post.requestBody!.content['multipart/form-data'].schema as {
        properties: Record<string, unknown>;
        required: string[];
      };
      expect(Object.keys(body.properties).sort()).toEqual(['file', 'messageId']);
      expect(body.required).toEqual(['file']);
    }
  });

  it('rotas públicas: 201, 200, 404, 409, 413, 415, 401 pelo schema; chaves exatas', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    const token = await reporterToken(t, id);
    const created = await uploadAsReporter(t, token, Buffer.from('arquivo'));
    expectContract('public', 'post', PUBLIC, created);
    expect(Object.keys(created.body).sort()).toEqual(['author', 'id', 'messageId', 'mimeType', 'name', 'sentOn', 'sizeBytes']);
    expectContract('public', 'get', PUBLIC, await listAsReporter(t, token));
    expectContract('public', 'get', PUBLIC_CONTENT, await downloadAsReporter(t, token, created.body.id));
    const notFound = await downloadAsReporter(t, token, 'AAAAAAAAAAAAAAAAAAAAAA');
    notFound.body = JSON.parse((notFound.body as Buffer).toString());
    expectContract('public', 'get', PUBLIC_CONTENT, notFound);
    expectContract('public', 'post', PUBLIC, await uploadAsReporter(t, token, fakeExe()));
    expectContract('public', 'post', PUBLIC, await uploadAsReporter(t, token, Buffer.alloc(10_485_761, 0x61)));
    expectContract('public', 'post', PUBLIC, await uploadAsReporter(t, 'invalida', Buffer.from('x')));
    const closed = await reporterToken(t, await caseReport(t, { status: 'CONCLUDED' }));
    expectContract('public', 'post', PUBLIC, await uploadAsReporter(t, closed, Buffer.from('x')));
  });

  it('rotas administrativas: 201, 200, 404, 403 pelo schema', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    const created = await uploadAsStaff(t, manager, id, Buffer.from('doc'), { filename: 'doc.txt' });
    expectContract('admin', 'post', ADMIN, created);
    expectContract('admin', 'get', ADMIN, await listAsStaff(t, manager, id));
    expectContract('admin', 'get', ADMIN_CONTENT, await downloadAsStaff(t, manager, id, created.body.id));
    const dpo = await session(t, Role.DPO);
    expectContract('admin', 'post', ADMIN, await uploadAsStaff(t, dpo, id, Buffer.from('x')));
  });
});
