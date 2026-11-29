import type { Response } from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { caseReport } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import { createReportingApp, get, session, type ReportingApp } from './support.js';

/**
 * Não vazamento e desempenho (PS-001 a PS-003, SC-003, SC-005): nenhuma resposta nem a trilha traz id, protocolo ou
 * relato das denúncias (`XQZ` no relato); as faixas de data dos indicadores têm índice.
 */
describe('Indicadores: não vazamento e índices (e2e)', () => {
  let t: ReportingApp;
  let manager: StaffSession;
  const secrets: string[] = ['XQZ'];

  beforeAll(async () => {
    t = await createReportingApp('2026-11-29T15:00:00.000Z');
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    for (const status of ['RECEIVED', 'RECEIVED', 'RECEIVED', 'CONCLUDED']) {
      const id = await caseReport(t, { status });
      await t.ds.query(
        `UPDATE reports SET received_at = '2026-11-10T13:00:00Z',
                closed_at = CASE WHEN closed_at IS NOT NULL THEN '2026-11-12T13:00:00Z'::timestamptz END
          WHERE id = $1`,
        [id],
      );
      const [row] = (await t.ds.query(`SELECT protocol FROM reports WHERE id = $1`, [id])) as Array<{
        protocol: string;
      }>;
      secrets.push(id, row.protocol);
    }
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it('respostas e trilha sem id, protocolo nem relato', async () => {
    const responses: Response[] = [
      await get(t, manager, '/summary?from=2026-11-01&to=2026-11-29').expect(200),
      await get(t, manager, '/monthly?months=2').expect(200),
      await get(t, manager, '/export.csv?from=2026-11-01&to=2026-11-29').expect(200),
    ];
    expect(responses[0].body.total).toBe(4);
    const audit = (await t.ds.query(
      `SELECT metadata FROM audit_logs WHERE action IN ('REPORTING_VIEWED', 'REPORTING_EXPORTED')`,
    )) as Array<{ metadata: unknown }>;
    expect(audit).toHaveLength(3);
    const dump = [...responses.map((r) => r.text || JSON.stringify(r.body)), JSON.stringify(audit)].join('\n');
    for (const secret of secrets) expect(dump).not.toContain(secret);
  });

  it('faixas de recebimento e de encerramento usam os índices novos', async () => {
    const plan = async (sql: string) => {
      const runner = t.ds.createQueryRunner();
      try {
        await runner.startTransaction();
        await runner.query('SET LOCAL enable_seqscan = off');
        const rows = (await runner.query(`EXPLAIN ${sql}`)) as Array<{ 'QUERY PLAN': string }>;
        await runner.rollbackTransaction();
        return rows.map((r) => r['QUERY PLAN']).join('\n');
      } finally {
        await runner.release();
      }
    };
    expect(
      await plan(
        `SELECT count(*) FROM reports WHERE received_at >= '2026-11-01T03:00:00Z' AND received_at < '2026-11-30T03:00:00Z'`,
      ),
    ).toContain('IDX_reports_received_at');
    expect(
      await plan(
        `SELECT count(*) FROM reports WHERE closed_at >= '2026-11-01T03:00:00Z' AND closed_at < '2026-11-30T03:00:00Z'`,
      ),
    ).toContain('IDX_reports_closed_at');
  });
});
