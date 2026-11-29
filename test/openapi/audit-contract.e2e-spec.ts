import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request, { type Response } from 'supertest';
import { ActorType } from '../../src/common/enums/actor-type.enum.js';
import { AuditResult } from '../../src/common/enums/audit-result.enum.js';
import { Role } from '../../src/common/enums/role.enum.js';
import { AuditAction, AuditResourceType } from '../../src/modules/audit/audit-action.enum.js';
import { AuditContext, runAsSystem } from '../../src/modules/audit/audit-context.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { testIdentity } from '../support/fake-identity.js';
import { createTestApp, type TestApp } from '../support/test-app.js';
import { checkJsonSchema, type JsonSchema } from './json-schema-check.js';

interface Operation {
  responses: Record<string, { description?: string; content?: Record<string, { schema: JsonSchema }> }>;
}
type Doc = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, JsonSchema> } };
const doc = () => JSON.parse(readFileSync(join(import.meta.dirname, '../../openapi/admin.json'), 'utf8')) as Doc;

function expectContract(method: string, path: string, res: Response): void {
  const spec = doc();
  const op = spec.paths[path]?.[method];
  expect(op, `${method.toUpperCase()} ${path} ausente no OpenAPI`).toBeDefined();
  const documented = op!.responses[String(res.status)];
  expect(documented, `${method.toUpperCase()} ${path} → ${res.status} não documentado`).toBeDefined();
  const schema = documented.content?.['application/json']?.schema;
  expect(schema, `${method.toUpperCase()} ${path} → ${res.status} sem schema`).toBeDefined();
  expect(checkJsonSchema(res.body, schema!, spec.components?.schemas ?? {})).toEqual([]);
}

const LIST = '/api/admin/v1/audit-logs';
const VERIFY = '/api/admin/v1/audit-logs/verification';

/**
 * Contrato da trilha (contracts/admin-audit-api.md): respostas reais da consulta e da verificação validadas pelo schema
 * publicado em `openapi/admin.json`, com atores da equipe (IP e metadata com filtros), do sistema e do denunciante
 * (sem IP), e os erros 400, 401 e 403.
 */
describe('Contrato OpenAPI da trilha de auditoria (e2e)', () => {
  let t: TestApp;
  const AUDITOR = testIdentity(randomUUID(), Role.AUDITOR);
  const ANALYST = testIdentity(randomUUID(), Role.ANALYST);
  const reportId = randomUUID();

  beforeAll(async () => {
    t = await createTestApp({ identity: true });
    const audit = t.app.get(AuditService);
    await runAsSystem(() =>
      audit.record({
        action: AuditAction.REPORT_SHREDDED,
        resourceType: AuditResourceType.REPORT,
        resourceId: reportId,
        result: AuditResult.SUCCESS,
        metadata: { attachments: 0, messages: 0, notes: 0, revealRequests: 0, identity: 0 },
      }),
    );
    await AuditContext.run({ actorType: ActorType.REPORTER, actorUserId: null, ip: null, userAgent: null }, () =>
      audit.record({
        action: AuditAction.REPORTER_REPORT_VIEWED,
        resourceType: AuditResourceType.REPORT,
        resourceId: reportId,
        result: AuditResult.SUCCESS,
      }),
    );
  });

  afterAll(async () => {
    await t?.close();
  });

  const server = () => t.app.getHttpServer();

  it('documenta schema de resposta e descrições nas duas rotas', () => {
    const spec = doc();
    for (const [method, path, statuses] of [
      ['get', LIST, ['200', '400', '401', '403']],
      ['post', VERIFY, ['200', '401', '403']],
    ] as const) {
      const responses = spec.paths[path]![method]!.responses;
      for (const status of statuses) {
        expect(responses[status], `${method} ${path} ${status}`).toBeDefined();
        expect(responses[status]!.description, `${method} ${path} ${status}`).not.toBe('');
        expect(responses[status]!.content?.['application/json']?.schema).toBeDefined();
      }
    }
  });

  it('GET: 200 com atores STAFF, SYSTEM e REPORTER e metadata com filtros; 400, 401 e 403', async () => {
    // A primeira consulta grava AUDIT_LOG_VIEWED (STAFF, com IP e filtros aninhados); a segunda a devolve.
    await request(server()).get(LIST).query({ resourceId: reportId }).set(AUDITOR).expect(200);
    await request(server()).post(VERIFY).set(AUDITOR).expect(200);
    const res = await request(server()).get(LIST).query({ limit: '100' }).set(AUDITOR).expect(200);
    expectContract('get', LIST, res);
    const items = res.body.items as Array<{ actorType: string; action: string; ip: string | null }>;
    expect(items.some((i) => i.actorType === 'STAFF' && i.action === 'AUDIT_LOG_VIEWED')).toBe(true);
    expect(items.some((i) => i.action === 'AUDIT_CHAIN_VERIFIED')).toBe(true);
    const byReport = await request(server()).get(LIST).query({ resourceId: reportId }).set(AUDITOR).expect(200);
    expectContract('get', LIST, byReport);
    const actors = (byReport.body.items as typeof items).map((i) => [i.actorType, i.ip]);
    expect(actors).toHaveLength(2);
    expect(actors).toEqual(
      expect.arrayContaining([
        ['REPORTER', null],
        ['SYSTEM', null],
      ]),
    );

    const page = await request(server()).get(LIST).query({ limit: '1' }).set(AUDITOR).expect(200);
    expectContract('get', LIST, page);
    expect(page.body.nextCursor).toEqual(expect.any(String));

    expectContract('get', LIST, await request(server()).get(LIST).query({ action: 'NOPE' }).set(AUDITOR).expect(400));
    expectContract('get', LIST, await request(server()).get(LIST).query({ extra: '1' }).set(AUDITOR).expect(400));
    expectContract('get', LIST, await request(server()).get(LIST).expect(401));
    expectContract('get', LIST, await request(server()).get(LIST).set(ANALYST).expect(403));
  });

  it('POST verification: 200, 401 e 403 pelo schema', async () => {
    expectContract('post', VERIFY, await request(server()).post(VERIFY).set(AUDITOR).expect(200));
    expectContract('post', VERIFY, await request(server()).post(VERIFY).expect(401));
    expectContract('post', VERIFY, await request(server()).post(VERIFY).set(ANALYST).expect(403));
  });
});
