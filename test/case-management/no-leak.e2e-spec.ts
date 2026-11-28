import request from 'supertest';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import type { StaffSession } from '../users/support.js';
import { ADMIN_REPORTS, caseReport, createCaseApp, session, transition, type CaseApp } from './support.js';

const JUSTIFICATION = 'JUSTIFICATIVA-MARCADOR-QWERTY-1234';
const NOTE = 'NOTA-MARCADOR-ASDFGH-5678';
const REASON = 'MOTIVO-MARCADOR-ZXCVBN-9012';
const SHORT = 'XQZ';
const LONG = [JUSTIFICATION, NOTE, REASON];

/**
 * Não vazamento (T033, FR-024, SC-006): justificativa, nota e motivo, longos e curtos, em sucesso e em erro forçado,
 * nunca aparecem em logs, trilha, corpos de erro ou colunas em claro do banco.
 */
describe('Gestão do caso sem vazamento (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  const errorBodies: string[] = [];

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);

    const http = () => request(t.app.getHttpServer());
    const id = await caseReport(t, { status: 'IN_TRIAGE', assignedToId: analyst.id });
    const notes = (who: StaffSession, body: object) =>
      http().post(`${ADMIN_REPORTS}/${id}/notes`).set('Cookie', who.cookie).send(body);
    const blocks = (body: object) =>
      http().post(`${ADMIN_REPORTS}/${id}/access-blocks`).set('Cookie', manager.cookie).send(body);

    // Sucessos com marcadores longos e curtos.
    await notes(manager, { body: `${NOTE} ${SHORT}` }).expect(201);
    await blocks({ userId: (await session(t, Role.DPO)).id, reason: `${REASON} ${SHORT}` }).expect(201);
    await transition(t, manager, id, { to: 'UNDER_INVESTIGATION', justification: `${JUSTIFICATION} ${SHORT}` }).expect(
      200,
    );
    await http().get(`${ADMIN_REPORTS}/${id}/notes`).set('Cookie', manager.cookie).expect(200);
    await http().get(`${ADMIN_REPORTS}/${id}/history`).set('Cookie', manager.cookie).expect(200);
    await http().get(`${ADMIN_REPORTS}/${id}/access-blocks`).set('Cookie', manager.cookie).expect(200);

    // Erros: validação, regra, cofre e trilha fora.
    const push = (res: { body: unknown }) => errorBodies.push(JSON.stringify(res.body));
    push(await notes(manager, { body: `${NOTE}${'x'.repeat(5000)}` }).expect(400));
    push(await notes(manager, { body: NOTE, extra: SHORT }).expect(400));
    push(await transition(t, analyst, id, { to: 'ARCHIVED', justification: JUSTIFICATION }).expect(409));
    push(await transition(t, analyst, id, { to: 'CONCLUDED', justification: `${JUSTIFICATION} ${SHORT}` }).expect(400));
    const keys = t.app.get<KeyService>(KEY_SERVICE);
    vi.spyOn(keys, 'decryptDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    push(await notes(manager, { body: `${NOTE} ${SHORT}` }).expect(503));
    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada da trilha'));
    push(await blocks({ userId: analyst.id, reason: `${REASON} ${SHORT}` }).expect(500));
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('nada nos logs nem nos corpos de erro (inclusive o texto curto)', () => {
    const logs = t.logs.text();
    for (const marker of [...LONG, SHORT]) {
      expect(logs, marker).not.toContain(marker);
      for (const body of errorBodies) expect(body, marker).not.toContain(marker);
    }
  });

  it('nada na trilha', async () => {
    const rows = (await t.ds.query(`SELECT row_to_json(a)::text AS row FROM audit_logs a`)) as Array<{ row: string }>;
    const text = rows.map((r) => r.row).join('\n');
    for (const marker of [...LONG, SHORT]) expect(text, marker).not.toContain(marker);
  });

  it('nada em colunas em claro (bytea comparado como bytes, só com os marcadores longos)', async () => {
    const columns = (await t.ds.query(
      `SELECT c.table_name, c.column_name, c.data_type
         FROM information_schema.columns c
         JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
        WHERE c.table_schema = 'public' AND tb.table_type = 'BASE TABLE'
          AND c.table_name IN ('reports', 'report_status_history', 'report_assignments', 'report_access_blocks',
                               'internal_notes', 'audit_logs')`,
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
