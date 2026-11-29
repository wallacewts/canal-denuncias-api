import type { Response } from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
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

/** Corpo cru (com o BOM): o superagent decodificaria e poderia descartá-lo. */
const raw = (res: Response) => (res.body as Buffer).toString('utf8');

/**
 * Exportação CSV (US3, REPT-03, D127): cabeçalhos HTTP, BOM, linhas por dia (totais sempre, grupos só com denúncia),
 * supressão, fórmula neutralizada, perfis e trilha.
 */
describe('GET /api/admin/v1/reporting/export.csv (e2e)', () => {
  let t: ReportingApp;
  let dpo: StaffSession;
  let admin: StaffSession;

  const csv = (who: StaffSession, query: string) =>
    get(t, who, `/export.csv${query}`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    t = await createReportingApp('2026-11-29T15:00:00.000Z');
    dpo = await session(t, Role.DPO);
    admin = await session(t, Role.ADMIN);
    const formula = (await category(t, { name: '=HYPERLINK("x")' })).id;
    const plain = (await category(t, { name: 'Vazamento, interno' })).id;
    await insertMany(t, 2, {
      categoryId: formula,
      status: 'CONCLUDED',
      outcome: 'SUBSTANTIATED',
      receivedAt: sp('2026-11-01T09:00:00'),
      closedAt: sp('2026-11-02T10:00:00'),
    });
    // Encerrada às 23:30 de 02/11 em São Paulo (02:30 de 03/11 em UTC), sem desfecho.
    await insertReport(t, {
      categoryId: formula,
      status: 'INVALID',
      receivedAt: sp('2026-11-01T09:00:00'),
      closedAt: sp('2026-11-02T23:30:00'),
    });
    await insertReport(t, { categoryId: plain, reporterType: 'PARTNER', receivedAt: sp('2026-11-01T22:00:00') });
    // Fora do período.
    await insertReport(t, { categoryId: plain, receivedAt: sp('2026-11-04T00:00:00') });
  }, 180_000);

  afterAll(async () => {
    await t?.close();
  });

  it('arquivo com cabeçalhos HTTP, BOM, linhas por dia e fórmula neutralizada', async () => {
    const res = await csv(dpo, '?from=2026-11-01&to=2026-11-03').expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="indicadores-2026-11-01-a-2026-11-03.csv"');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(raw(res)).toBe(
      '﻿' +
        [
          'date,metric,group,count',
          '2026-11-01,received,total,4',
          `2026-11-01,received_by_category,"'=HYPERLINK(""x"")",3`,
          '2026-11-01,received_by_category,"Vazamento, interno",<3',
          '2026-11-01,received_by_reporter_type,EMPLOYEE,3',
          '2026-11-01,received_by_reporter_type,PARTNER,<3',
          '2026-11-01,closed,total,0',
          '2026-11-02,received,total,0',
          '2026-11-02,closed,total,3',
          '2026-11-02,closed_by_outcome,SUBSTANTIATED,<3',
          '2026-11-03,received,total,0',
          '2026-11-03,closed,total,0',
        ].join('\r\n') +
        '\r\n',
    );
    for (const line of raw(res).slice(1).split('\r\n')) {
      expect(line, line).not.toMatch(/(^|,)"?[=+\-@]/);
    }
  });

  it('REPORTING_EXPORTED com o período, uma entrada por exportação', async () => {
    const before = (await reportingAudit(t, 'REPORTING_EXPORTED')).length;
    await csv(dpo, '?from=2026-11-01&to=2026-11-02').expect(200);
    const rows = await reportingAudit(t, 'REPORTING_EXPORTED');
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)).toMatchObject({
      resource_type: 'reporting',
      actor_user_id: dpo.id,
      metadata: { from: '2026-11-01', to: '2026-11-02' },
    });
  });

  it('400 sem eco; 403 para o Administrador, sem exportação na trilha', async () => {
    for (const query of ['?from=2026-11-01', '?from=2026-11-03&to=2026-11-01', '?from=XQZ&to=2026-11-01']) {
      const res = await get(t, dpo, `/export.csv${query}`);
      expect(res.status, query).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
    const before = (await reportingAudit(t, 'REPORTING_EXPORTED')).length;
    await get(t, admin, '/export.csv').expect(403);
    expect(await deniedCount(t, admin.id)).toBe(1);
    expect(await reportingAudit(t, 'REPORTING_EXPORTED')).toHaveLength(before);
  });
});
