import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { REPORTER_MESSAGE_RATE_LIMITS } from '../../src/modules/messages/reporter-message-rate-limits.js';
import { TRACKING_REDIS } from '../../src/modules/public-tracking/tracking-redis.js';
import { caseReport, createCaseApp, session, type CaseApp } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import { readAsReporter, readAsStaff, reporterToken, sendAsReporter, sendAsStaff } from './support.js';

const FROM_REPORTER = 'MENSAGEM-DENUNCIANTE-MARCADOR-PLMOKN-4321';
const FROM_TEAM = 'MENSAGEM-EQUIPE-MARCADOR-IJNUHB-8765';
const SHORT = 'XQZ';
const LONG = [FROM_REPORTER, FROM_TEAM];

/**
 * Não vazamento das mensagens (T027, FR-018, SC-004): textos longos e curtos, nas quatro rotas, em sucesso e em erro
 * forçado (400, 409, 429, cofre e trilha fora), nunca aparecem em logs, trilha, corpos de erro, chaves do Redis ou
 * colunas em claro; a trilha das rotas públicas não tem IP nem user-agent.
 */
describe('Mensagens sem vazamento (e2e)', () => {
  const prefix = `reporter-messages-test-${randomBytes(4).toString('hex')}`;
  let t: CaseApp;
  let redis: Redis;
  let analyst: StaffSession;
  const errorBodies: string[] = [];

  beforeAll(async () => {
    t = await createCaseApp({
      overrides: [
        {
          provide: REPORTER_MESSAGE_RATE_LIMITS,
          useValue: { prefix, report: { limit: 6, ttlMs: 60_000 }, global: { limit: 1_000, ttlMs: 60_000 } },
        },
      ],
    });
    redis = t.app.get(TRACKING_REDIS);
    analyst = await session(t, Role.ANALYST);
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const token = await reporterToken(t, id);
    const withHeaders = <T extends { set(k: string, v: string): T }>(req: T) =>
      req.set('X-Forwarded-For', '203.0.113.9').set('User-Agent', `Navegador-${SHORT}`).set('Cookie', `c=${SHORT}`);
    const push = (res: { body: unknown }) => errorBodies.push(JSON.stringify(res.body));

    // Sucessos.
    await sendAsStaff(t, analyst, id, { body: `${FROM_TEAM} ${SHORT}` }).expect(201);
    await withHeaders(sendAsReporter(t, token, { body: `${FROM_REPORTER} ${SHORT}` })).expect(201);
    await withHeaders(readAsReporter(t, token)).expect(200);
    await readAsStaff(t, analyst, id).expect(200);

    // Erros: validação, encerrada, cofre e trilha fora, limite.
    push(await sendAsReporter(t, token, { body: `${FROM_REPORTER}${'x'.repeat(5000)}` }).expect(400));
    push(await sendAsStaff(t, analyst, id, { body: FROM_TEAM, extra: SHORT }).expect(400));
    const closed = await caseReport(t, { status: 'CONCLUDED', assignedToId: analyst.id });
    push(await sendAsReporter(t, await reporterToken(t, closed), { body: `${FROM_REPORTER} ${SHORT}` }).expect(409));
    push(await sendAsStaff(t, analyst, closed, { body: `${FROM_TEAM} ${SHORT}` }).expect(409));
    vi.spyOn(t.app.get<KeyService>(KEY_SERVICE), 'decryptDataKey').mockRejectedValueOnce(
      new KeyServiceUnavailableError('unreachable'),
    );
    push(await sendAsStaff(t, analyst, id, { body: `${FROM_TEAM} ${SHORT}` }).expect(503));
    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada da trilha'));
    push(await sendAsReporter(t, token, { body: `${FROM_REPORTER} ${SHORT}` }).expect(500));
    vi.restoreAllMocks();
    for (let i = 0; i < 3; i++) await sendAsReporter(t, token, { body: `${FROM_REPORTER} ${i}` });
    push(await sendAsReporter(t, token, { body: `${FROM_REPORTER} ${SHORT}` }).expect(429));
  }, 120_000);

  afterAll(async () => {
    if (redis) {
      const found = await redis.keys(`throttle:${prefix}:*`);
      if (found.length) await redis.del(...found);
    }
    await t?.close();
  });

  it('nada nos logs, nos corpos de erro nem nas chaves do Redis (inclusive o texto curto)', async () => {
    const logs = t.logs.text();
    const keys = (await redis.keys(`throttle:${prefix}:*`)).join('\n');
    for (const marker of [...LONG, SHORT]) {
      expect(logs, marker).not.toContain(marker);
      expect(keys, marker).not.toContain(marker);
      for (const body of errorBodies) expect(body, marker).not.toContain(marker);
    }
  });

  it('nada na trilha; rotas públicas sem IP nem user-agent', async () => {
    const rows = (await t.ds.query(`SELECT row_to_json(a)::text AS row FROM audit_logs a`)) as Array<{ row: string }>;
    const text = rows.map((r) => r.row).join('\n');
    for (const marker of [...LONG, SHORT, '203.0.113.9']) expect(text, marker).not.toContain(marker);
    const reporterRows = (await t.ds.query(
      `SELECT count(*)::int AS n FROM audit_logs WHERE actor_type = 'REPORTER' AND (ip IS NOT NULL OR user_agent IS NOT NULL)`,
    )) as Array<{ n: number }>;
    expect(reporterRows[0].n).toBe(0);
  });

  it('nada em colunas em claro (bytea comparado como bytes, só com os marcadores longos)', async () => {
    const columns = (await t.ds.query(
      `SELECT c.table_name, c.column_name, c.data_type
         FROM information_schema.columns c
         JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
        WHERE c.table_schema = 'public' AND tb.table_type = 'BASE TABLE'
          AND c.table_name IN ('messages', 'reports', 'report_status_history', 'audit_logs')`,
    )) as Array<{ table_name: string; column_name: string; data_type: string }>;
    const found: string[] = [];
    for (const { table_name: table, column_name: column, data_type: type } of columns) {
      const ident = `"${table}"."${column}"`;
      for (const marker of LONG) {
        const where =
          type === 'bytea'
            ? `position(convert_to($1, 'UTF8') IN ${ident}) > 0`
            : `${ident}::text LIKE '%' || $1 || '%'`;
        const [hit] = (await t.ds.query(`SELECT count(*)::int AS n FROM "${table}" WHERE ${where}`, [
          marker,
        ])) as Array<{
          n: number;
        }>;
        if (hit.n > 0) found.push(`${table}.${column}: ${marker}`);
      }
    }
    expect(found).toEqual([]);
  });
});
