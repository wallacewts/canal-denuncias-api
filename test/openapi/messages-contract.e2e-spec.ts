import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Response } from 'supertest';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { caseReport, session, type CaseApp } from '../case-management/support.js';
import {
  createMessagesApp,
  readAsReporter,
  readAsStaff,
  reporterToken,
  sendAsReporter,
  sendAsStaff,
} from '../messages/support.js';
import type { StaffSession } from '../users/support.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

interface Operation {
  responses: Record<string, { content?: Record<string, { schema: JsonSchema }> }>;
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
  const schema = documented.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, spec.components?.schemas ?? {})).toEqual([]);
}

const PUBLIC = '/api/public/v1/me/messages';
const ADMIN = '/api/admin/v1/reports/{id}/messages';

/**
 * Contrato das mensagens (T028, contracts/mensagens-api.md, SC-007): respostas reais das quatro rotas validadas pelo
 * schema publicado; a mensagem pública tem exatamente as chaves que o portal valida (`id`, `author`, `body`, `sentOn`).
 */
describe('Contrato OpenAPI das mensagens (e2e)', () => {
  let t: CaseApp;
  let analyst: StaffSession;
  let dpo: StaffSession;

  beforeAll(async () => {
    t = await createMessagesApp();
    analyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('rotas públicas: 201, 200, 400, 401 e 409 pelo schema; chaves exatas da mensagem pública', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const token = await reporterToken(t, id);
    await sendAsStaff(t, analyst, id, { body: 'Pergunta' }).expect(201);
    const sent = await sendAsReporter(t, token, { body: 'Resposta' }).expect(201);
    expectContract('public', 'post', PUBLIC, sent);
    expectContract('public', 'post', PUBLIC, await sendAsReporter(t, token, { body: '' }).expect(400));
    expectContract('public', 'post', PUBLIC, await sendAsReporter(t, 'A'.repeat(43), { body: 'x' }).expect(401));
    const closed = await caseReport(t, { status: 'CONCLUDED' });
    expectContract('public', 'post', PUBLIC, await sendAsReporter(t, await reporterToken(t, closed), { body: 'x' }).expect(409));
    const read = await readAsReporter(t, token).expect(200);
    expectContract('public', 'get', PUBLIC, read);
    for (const item of read.body.items) expect(Object.keys(item).sort()).toEqual(['author', 'body', 'id', 'sentOn']);
    const publicSchema = doc('public').components.schemas;
    expect(JSON.stringify(publicSchema)).not.toContain('createdAt');
  });

  it('rotas administrativas: 201, 200, 400, 403, 404 e 409 pelo schema', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    expectContract('admin', 'post', ADMIN, await sendAsStaff(t, analyst, id, { body: 'Pergunta' }).expect(201));
    expectContract('admin', 'post', ADMIN, await sendAsStaff(t, analyst, id, { body: '' }).expect(400));
    expectContract('admin', 'post', ADMIN, await sendAsStaff(t, dpo, id, { body: 'x' }).expect(403));
    const other = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    expectContract('admin', 'post', ADMIN, await sendAsStaff(t, analyst, other, { body: 'x' }).expect(404));
    const closed = await caseReport(t, { status: 'CONCLUDED', assignedToId: analyst.id });
    expectContract('admin', 'post', ADMIN, await sendAsStaff(t, analyst, closed, { body: 'x' }).expect(409));
    const token = await reporterToken(t, id);
    await sendAsReporter(t, token, { body: 'Resposta' }).expect(201);
    expectContract('admin', 'get', ADMIN, await readAsStaff(t, dpo, id).expect(200));
    expectContract('admin', 'get', ADMIN, await readAsStaff(t, analyst, id, '?limit=1').expect(200));
  });

  it('cofre de chaves indisponível: 503 documentado nos dois envios, sem gravar (feature 017)', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const token = await reporterToken(t, id);
    const keys = t.app.get<KeyService>(KEY_SERVICE);
    vi.spyOn(keys, 'decryptDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    expectContract('admin', 'post', ADMIN, await sendAsStaff(t, analyst, id, { body: 'Cofre fora' }).expect(503));
    vi.spyOn(keys, 'decryptDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    expectContract('public', 'post', PUBLIC, await sendAsReporter(t, token, { body: 'Cofre fora' }).expect(503));
    const [{ count }] = (await t.ds.query(`SELECT count(*)::int AS count FROM messages WHERE report_id = $1`, [
      id,
    ])) as Array<{ count: number }>;
    expect(count).toBe(0);
  });
});
