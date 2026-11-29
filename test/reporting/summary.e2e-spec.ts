import { Role } from '../../src/common/enums/role.enum.js';
import { reportingSummarySchema, type ReportingSummary } from '../../src/modules/reporting/reporting.responses.js';
import { markShredded } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  category,
  createReportingApp,
  deniedCount,
  get,
  HOUR,
  insertMany,
  insertReport,
  reportingAudit,
  session,
  sp,
  type ReportingApp,
} from './support.js';

/**
 * Resumo de indicadores (US1, REPT-01, D125, D126): contagens por status, categoria, tipo e desfecho com 0 e `"<3"`,
 * período em datas de São Paulo, medianas com amostra mínima, vencidas, expurgada contando, perfis e trilha.
 */
describe('GET /api/admin/v1/reporting/summary (e2e)', () => {
  let t: ReportingApp;
  let manager: StaffSession;
  let dpo: StaffSession;
  let auditor: StaffSession;
  let analyst: StaffSession;
  let admin: StaffSession;
  const cat: Record<string, string> = {};

  const summary = async (who: StaffSession, query: string): Promise<ReportingSummary> => {
    const res = await get(t, who, `/summary${query}`).expect(200);
    return reportingSummarySchema.parse(res.body);
  };
  const categoryCount = (res: ReportingSummary, id: string) => res.byCategory.find((c) => c.category.id === id)?.count;

  beforeAll(async () => {
    t = await createReportingApp('2026-11-29T15:00:00.000Z');
    [manager, dpo, auditor, analyst, admin] = [
      await session(t, Role.COMPLIANCE_MANAGER),
      await session(t, Role.DPO),
      await session(t, Role.AUDITOR),
      await session(t, Role.ANALYST),
      await session(t, Role.ADMIN),
    ];
    cat.a = (await category(t, { name: 'Indicadores A' })).id;
    cat.b = (await category(t, { name: 'Indicadores B' })).id;
    cat.inactive = (await category(t, { name: 'Indicadores inativa', active: false })).id;
    cat.inactiveEmpty = (await category(t, { name: 'Indicadores inativa vazia', active: false })).id;
    const past = sp('2026-11-20T00:00:00');
    const future = sp('2026-12-20T00:00:00');

    // Período 2026-11-01 a 2026-11-10.
    await insertReport(t, { categoryId: cat.a, receivedAt: sp('2026-11-01T10:00:00'), dueAt: past });
    await insertReport(t, {
      categoryId: cat.a,
      status: 'IN_TRIAGE',
      receivedAt: sp('2026-11-02T10:00:00'),
      triagedAt: sp('2026-11-02T11:00:00'),
      dueAt: past,
    });
    await insertReport(t, {
      categoryId: cat.a,
      reporterType: 'PARTNER',
      status: 'UNDER_INVESTIGATION',
      receivedAt: sp('2026-11-03T10:00:00'),
      triagedAt: sp('2026-11-03T12:00:00'),
      dueAt: past,
    });
    const shredded = await insertReport(t, {
      categoryId: cat.b,
      status: 'CONCLUDED',
      outcome: 'SUBSTANTIATED',
      receivedAt: sp('2026-11-04T10:00:00'),
      triagedAt: sp('2026-11-04T13:00:00'),
      closedAt: sp('2026-11-06T10:00:00'),
    });
    await markShredded(t.ds, shredded);
    // 23:30 de 10/11 em São Paulo (02:30 de 11/11 em UTC): dentro do período; aguardando não vence.
    await insertReport(t, {
      categoryId: cat.b,
      status: 'AWAITING_REPORTER',
      receivedAt: sp('2026-11-10T23:30:00'),
      triagedAt: sp('2026-11-11T09:30:00'),
    });
    // Fora do período, nas duas pontas, com prazo vencido.
    await insertReport(t, { categoryId: cat.a, receivedAt: sp('2026-10-31T23:59:59'), dueAt: past });
    await insertReport(t, { categoryId: cat.a, receivedAt: sp('2026-11-11T00:00:00'), dueAt: future });

    // Setembro: 3 encerradas numa categoria desativada.
    await insertMany(t, 3, {
      categoryId: cat.inactive,
      status: 'INVALID',
      receivedAt: sp('2026-09-10T10:00:00'),
      closedAt: sp('2026-09-12T10:00:00'),
    });
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it('contagens do período com 0 e "<3"; vencidas só das abertas com prazo passado; expurgada conta', async () => {
    const res = await summary(manager, '?from=2026-11-01&to=2026-11-10');
    expect(res.period).toEqual({ from: '2026-11-01', to: '2026-11-10', timeZone: 'America/Sao_Paulo' });
    expect(res.total).toBe(5);
    expect(res.overdue).toBe(3);
    expect(res.byStatus).toEqual([
      { status: 'RECEIVED', count: '<3' },
      { status: 'IN_TRIAGE', count: '<3' },
      { status: 'UNDER_INVESTIGATION', count: '<3' },
      { status: 'AWAITING_REPORTER', count: '<3' },
      { status: 'CONCLUDED', count: '<3' },
      { status: 'INVALID', count: 0 },
      { status: 'ARCHIVED', count: 0 },
    ]);
    expect(categoryCount(res, cat.a)).toBe(3);
    expect(categoryCount(res, cat.b)).toBe('<3');
    expect(res.byReporterType).toEqual([
      { reporterType: 'EMPLOYEE', count: 4 },
      { reporterType: 'PARTNER', count: '<3' },
      { reporterType: 'THIRD_PARTY', count: 0 },
    ]);
    expect(res.byOutcome).toEqual([
      { outcome: 'SUBSTANTIATED', count: '<3' },
      { outcome: 'PARTIALLY_SUBSTANTIATED', count: 0 },
      { outcome: 'UNSUBSTANTIATED', count: 0 },
    ]);
  });

  it('medianas: 2,5 h até a triagem com amostra 4; encerramento com amostra "<3" sai nulo', async () => {
    const res = await summary(manager, '?from=2026-11-01&to=2026-11-10');
    expect(res.timeToTriage).toEqual({ medianSeconds: 2.5 * (HOUR / 1000), sample: 4 });
    expect(res.timeToClose).toEqual({ medianSeconds: null, sample: '<3' });
  });

  it('categorias: desativada com denúncia aparece, desativada vazia não; ativas sem denúncia com 0', async () => {
    const res = await summary(dpo, '?from=2026-09-01&to=2026-09-30');
    const ids = res.byCategory.map((c) => c.category.id);
    expect(res.byCategory.find((c) => c.category.id === cat.inactive)).toMatchObject({
      category: { active: false, name: 'Indicadores inativa' },
      count: 3,
    });
    expect(ids).not.toContain(cat.inactiveEmpty);
    expect(categoryCount(res, cat.a)).toBe(0);
    expect(res.timeToClose).toEqual({ medianSeconds: 2 * 86_400, sample: 3 });
    expect(res.timeToTriage).toEqual({ medianSeconds: null, sample: 0 });
    expect(res.overdue).toBe(0);
  });

  it('sem período: os últimos 30 dias até hoje em São Paulo', async () => {
    const res = await summary(auditor, '');
    expect(res.period).toMatchObject({ from: '2026-10-31', to: '2026-11-29' });
    expect(res.total).toBe(7);
  });

  it('Gestora, DPO e Auditor: 200 e uma entrada REPORTING_VIEWED com o período; no-store', async () => {
    for (const who of [manager, dpo, auditor]) {
      const before = (await reportingAudit(t, 'REPORTING_VIEWED')).length;
      const res = await get(t, who, '/summary?from=2026-11-01&to=2026-11-10').expect(200);
      expect(res.headers['cache-control']).toContain('no-store');
      const rows = await reportingAudit(t, 'REPORTING_VIEWED');
      expect(rows).toHaveLength(before + 1);
      expect(rows.at(-1)).toMatchObject({
        resource_type: 'reporting',
        resource_id: null,
        actor_type: 'STAFF',
        actor_user_id: who.id,
        metadata: { view: 'SUMMARY', from: '2026-11-01', to: '2026-11-10' },
      });
    }
  });

  it('Analista e Administrador: 403 com ACCESS_DENIED e sem REPORTING_VIEWED', async () => {
    for (const who of [analyst, admin]) {
      const before = (await reportingAudit(t, 'REPORTING_VIEWED')).length;
      await get(t, who, '/summary').expect(403);
      expect(await deniedCount(t, who.id)).toBe(1);
      expect(await reportingAudit(t, 'REPORTING_VIEWED')).toHaveLength(before);
    }
  });

  it('400 sem eco para período inválido', async () => {
    for (const query of [
      '?from=2026-11-01',
      '?to=2026-11-01',
      '?from=2026-11-30&to=2026-11-01',
      '?from=2025-01-01&to=2026-01-02',
      '?from=XQZ&to=2026-11-01',
      '?from=2026-11-01&to=2026-11-02&extra=XQZ',
    ]) {
      const res = await get(t, manager, `/summary${query}`);
      expect(res.status, query).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
  });

  it('sem sessão: 401', async () => {
    await get(t, { cookie: '' }, '/summary').expect(401);
  });
});
