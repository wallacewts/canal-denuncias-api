import { Role } from '../../src/common/enums/role.enum.js';
import { reportingMonthlySchema } from '../../src/modules/reporting/reporting.responses.js';
import type { StaffSession } from '../users/support.js';
import {
  category,
  createReportingApp,
  deniedCount,
  get,
  insertMany,
  insertReport,
  reportingAudit,
  session,
  sp,
  type ReportingApp,
} from './support.js';

/**
 * Série mensal (US2, REPT-02, D125, D126): meses do mais antigo ao atual no fuso de São Paulo, recebidas pelo mês do
 * recebimento, encerradas pelo mês do encerramento, mesma supressão, perfis e trilha.
 */
describe('GET /api/admin/v1/reporting/monthly (e2e)', () => {
  let t: ReportingApp;
  let manager: StaffSession;
  let analyst: StaffSession;

  beforeAll(async () => {
    t = await createReportingApp('2026-11-29T15:00:00.000Z');
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    const categoryId = (await category(t)).id;
    // 23:30 de 30/09 em São Paulo (02:30 de 01/10 em UTC): conta em setembro.
    await insertReport(t, { categoryId, receivedAt: sp('2026-09-30T23:30:00') });
    // Outubro: 7 recebidas; 2 encerradas em outubro (uma às 23:30 de 31/10), 3 em novembro, 2 abertas.
    await insertReport(t, {
      categoryId,
      status: 'CONCLUDED',
      receivedAt: sp('2026-10-05T10:00:00'),
      closedAt: sp('2026-10-20T10:00:00'),
    });
    await insertReport(t, {
      categoryId,
      status: 'INVALID',
      receivedAt: sp('2026-10-05T10:00:00'),
      closedAt: sp('2026-10-31T23:30:00'),
    });
    await insertMany(t, 3, {
      categoryId,
      status: 'ARCHIVED',
      outcome: 'UNSUBSTANTIATED',
      receivedAt: sp('2026-10-05T10:00:00'),
      closedAt: sp('2026-11-10T10:00:00'),
    });
    await insertMany(t, 2, { categoryId, receivedAt: sp('2026-10-05T10:00:00') });
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it('months=3: os 3 meses em ordem, virada do mês em São Paulo e supressão', async () => {
    const res = await get(t, manager, '/monthly?months=3').expect(200);
    const body = reportingMonthlySchema.parse(res.body);
    expect(body).toMatchObject({ months: 3, timeZone: 'America/Sao_Paulo' });
    expect(body.items).toEqual([
      { month: '2026-09', received: '<3', closed: 0 },
      { month: '2026-10', received: 7, closed: '<3' },
      { month: '2026-11', received: 0, closed: 3 },
    ]);
    expect(res.headers['cache-control']).toContain('no-store');
  });

  it('padrão de 12 meses até o atual; months=1 só o atual', async () => {
    const body = reportingMonthlySchema.parse((await get(t, manager, '/monthly').expect(200)).body);
    expect(body.items).toHaveLength(12);
    expect(body.items[0].month).toBe('2025-12');
    expect(body.items[11].month).toBe('2026-11');
    const one = reportingMonthlySchema.parse((await get(t, manager, '/monthly?months=1').expect(200)).body);
    expect(one.items.map((i) => i.month)).toEqual(['2026-11']);
  });

  it('REPORTING_VIEWED com a quantidade de meses', async () => {
    await get(t, manager, '/monthly?months=6').expect(200);
    expect((await reportingAudit(t, 'REPORTING_VIEWED')).at(-1)).toMatchObject({
      resource_type: 'reporting',
      actor_user_id: manager.id,
      metadata: { view: 'MONTHLY', months: 6 },
    });
  });

  it('400 fora de 1 a 24; 403 para o Analista', async () => {
    for (const query of ['?months=0', '?months=25', '?months=XQZ', '?from=2026-11-01']) {
      const res = await get(t, manager, `/monthly${query}`);
      expect(res.status, query).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
    await get(t, analyst, '/monthly').expect(403);
    expect(await deniedCount(t, analyst.id)).toBe(1);
  });
});
