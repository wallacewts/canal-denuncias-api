import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { ReporterType } from '../../common/enums/reporter-type.enum.js';
import { REPORTER_TIME_ZONE } from '../../common/time/reporter-date.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { countCell, suppressedMedian } from './count-cell.js';
import { toCsv } from './csv.js';
import { defaultPeriod, eachDay, monthWindow, type ReportingPeriod } from './reporting-period.js';
import { CSV_HEADER, type ReportingMonthly, type ReportingSummary } from './reporting.responses.js';
import type { MonthlyQuery, PeriodQuery } from './reporting.schemas.js';

/**
 * Fronteiras do período no fuso de São Paulo, calculadas no banco (D125): `$1`/`$2` são as datas `from`/`to`
 * (inclusive). `timestamp AT TIME ZONE` interpreta a meia-noite local e devolve o instante, o que usa o índice.
 */
const TZ = `'${REPORTER_TIME_ZONE}'`;
const RECEIVED_IN_PERIOD = `r.received_at >= ($1::date)::timestamp AT TIME ZONE ${TZ}
  AND r.received_at < (($2::date + 1)::timestamp) AT TIME ZONE ${TZ}`;
const CLOSED_IN_PERIOD = `r.closed_at >= ($1::date)::timestamp AT TIME ZONE ${TZ}
  AND r.closed_at < (($2::date + 1)::timestamp) AT TIME ZONE ${TZ}`;

interface GroupRow {
  status: ReportStatus | null;
  category_id: string | null;
  reporter_type: ReporterType | null;
  outcome: ReportOutcome | null;
  /** Bits do `GROUPING` (status, categoria, tipo, desfecho): 1 = coluna agregada nesta linha. */
  g: number;
  n: number;
  overdue: number;
}

interface MedianRow {
  triage_sample: number;
  triage_median: number | null;
  close_sample: number;
  close_median: number | null;
}

interface CategoryRow {
  id: string;
  code: string;
  name: string;
  active: boolean;
}

interface DayRow {
  day: string;
  key: string | null;
  /** Qual agrupamento: `total`, `category`, `type` (recebidas) ou `outcome` (encerradas). */
  kind: 'total' | 'category' | 'type' | 'outcome';
  n: number;
}

/** Bits do `GROUPING(status, category_id, reporter_type, outcome)` de cada conjunto. */
const BY_STATUS = 0b0111;
const BY_CATEGORY = 0b1011;
const BY_TYPE = 0b1101;
const BY_OUTCOME = 0b1110;
const TOTAL = 0b1111;

const byName = (a: CategoryRow & { sortOrder?: number }, b: CategoryRow & { sortOrder?: number }) =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Indicadores agregados (REPT-01 a REPT-03, D125 a D127). Só colunas em claro de `reports`, `report_status_history` e
 * `categories`; nada é decifrado. Toda contagem passa pela supressão (`countCell`, D126). Cada leitura grava
 * `REPORTING_VIEWED` ou `REPORTING_EXPORTED` antes de devolver. Sem escopo por registro: `dashboard.read` é global.
 */
@Injectable()
export class ReportingQueryService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  private period(query: PeriodQuery, now: Date): ReportingPeriod {
    return query.from && query.to ? { from: query.from, to: query.to } : defaultPeriod(now);
  }

  async summary(query: PeriodQuery): Promise<ReportingSummary> {
    const now = this.clock.now();
    const period = this.period(query, now);
    const { groups, medians, categories } = await this.ds.transaction('REPEATABLE READ', async (m) => {
      await m.query('SET TRANSACTION READ ONLY');
      return {
        groups: await this.groups(m, period, now),
        medians: await this.medians(m, period),
        categories: (await m.query(
          `SELECT id::text AS id, code, name, active, sort_order AS "sortOrder" FROM categories`,
        )) as Array<CategoryRow & { sortOrder: number }>,
      };
    });

    const pick = (g: number) => groups.filter((row) => row.g === g);
    const total = pick(TOTAL)[0];
    const count = (g: number, key: keyof GroupRow, value: string) =>
      countCell(pick(g).find((row) => row[key] === value)?.n ?? 0);
    const perCategory = new Map(pick(BY_CATEGORY).map((row) => [row.category_id, row.n]));

    await this.audit.record({
      action: AuditAction.REPORTING_VIEWED,
      resourceType: AuditResourceType.REPORTING,
      result: AuditResult.SUCCESS,
      metadata: { view: 'SUMMARY', from: period.from, to: period.to },
    });
    return {
      period: { ...period, timeZone: REPORTER_TIME_ZONE },
      generatedAt: now.toISOString(),
      total: countCell(total?.n ?? 0),
      overdue: countCell(total?.overdue ?? 0),
      byStatus: Object.values(ReportStatus).map((status) => ({
        status,
        count: count(BY_STATUS, 'status', status),
      })),
      byCategory: categories
        .filter((c) => c.active || perCategory.has(c.id))
        .sort(byName)
        .map((c) => ({
          category: { id: c.id, code: c.code, name: c.name, active: c.active },
          count: countCell(perCategory.get(c.id) ?? 0),
        })),
      byReporterType: Object.values(ReporterType).map((reporterType) => ({
        reporterType,
        count: count(BY_TYPE, 'reporter_type', reporterType),
      })),
      byOutcome: Object.values(ReportOutcome).map((outcome) => ({
        outcome,
        count: count(BY_OUTCOME, 'outcome', outcome),
      })),
      timeToTriage: suppressedMedian(medians.triage_median, medians.triage_sample),
      timeToClose: suppressedMedian(medians.close_median, medians.close_sample),
    };
  }

  /** Uma varredura da faixa: total, vencidas e os quatro agrupamentos (`GROUPING SETS`). */
  private async groups(m: EntityManager, period: ReportingPeriod, now: Date): Promise<GroupRow[]> {
    return (await m.query(
      `SELECT r.status, r.category_id::text AS category_id, r.reporter_type, r.outcome,
              GROUPING(r.status, r.category_id, r.reporter_type, r.outcome)::int AS g,
              count(*)::int AS n,
              count(*) FILTER (WHERE r.due_at < $3)::int AS overdue
         FROM reports r
        WHERE ${RECEIVED_IN_PERIOD}
        GROUP BY GROUPING SETS ((r.status), (r.category_id), (r.reporter_type), (r.outcome), ())`,
      [period.from, period.to, now],
    )) as GroupRow[];
  }

  /** Medianas em segundos: primeira entrada em triagem (histórico) e encerramento, a partir do recebimento. */
  private async medians(m: EntityManager, period: ReportingPeriod): Promise<MedianRow> {
    const [row] = (await m.query(
      `SELECT count(h.at)::int AS triage_sample,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM h.at - r.received_at)) AS triage_median,
              count(r.closed_at)::int AS close_sample,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.closed_at - r.received_at))
                AS close_median
         FROM reports r
         LEFT JOIN LATERAL (
           SELECT min(s.created_at) AS at FROM report_status_history s
            WHERE s.report_id = r.id AND s.to_status = 'IN_TRIAGE'
         ) h ON true
        WHERE ${RECEIVED_IN_PERIOD}`,
      [period.from, period.to],
    )) as MedianRow[];
    return {
      triage_sample: row.triage_sample,
      triage_median: row.triage_median === null ? null : Number(row.triage_median),
      close_sample: row.close_sample,
      close_median: row.close_median === null ? null : Number(row.close_median),
    };
  }

  async monthly(query: MonthlyQuery): Promise<ReportingMonthly> {
    const now = this.clock.now();
    const window = monthWindow(now, query.months);
    const rows = (await this.ds.query(
      `SELECT to_char(m.month, 'YYYY-MM') AS month,
              (SELECT count(*) FROM reports r
                WHERE r.received_at >= m.month AT TIME ZONE ${TZ}
                  AND r.received_at < (m.month + interval '1 month') AT TIME ZONE ${TZ})::int AS received,
              (SELECT count(*) FROM reports r
                WHERE r.closed_at >= m.month AT TIME ZONE ${TZ}
                  AND r.closed_at < (m.month + interval '1 month') AT TIME ZONE ${TZ})::int AS closed
         FROM generate_series($1::timestamp, $2::timestamp, interval '1 month') AS m(month)
        ORDER BY m.month`,
      [window.first, window.last],
    )) as Array<{ month: string; received: number; closed: number }>;
    const byMonth = new Map(rows.map((row) => [row.month, row]));

    await this.audit.record({
      action: AuditAction.REPORTING_VIEWED,
      resourceType: AuditResourceType.REPORTING,
      result: AuditResult.SUCCESS,
      metadata: { view: 'MONTHLY', months: query.months },
    });
    return {
      months: query.months,
      timeZone: REPORTER_TIME_ZONE,
      generatedAt: now.toISOString(),
      items: window.months.map((month) => ({
        month,
        received: countCell(byMonth.get(month)?.received ?? 0),
        closed: countCell(byMonth.get(month)?.closed ?? 0),
      })),
    };
  }

  /** CSV por dia (D127): totais de recebidas e encerradas em todo dia; grupos só quando têm denúncia. */
  async exportCsv(query: PeriodQuery): Promise<{ period: ReportingPeriod; csv: string }> {
    const period = this.period(query, this.clock.now());
    const { received, closed, categories } = await this.ds.transaction('REPEATABLE READ', async (m) => {
      await m.query('SET TRANSACTION READ ONLY');
      const localDay = (column: string) => `to_char((${column} AT TIME ZONE ${TZ})::date, 'YYYY-MM-DD')`;
      return {
        received: (await m.query(
          `SELECT d.day,
                  COALESCE(d.category_id, d.reporter_type::text) AS key,
                  CASE GROUPING(d.category_id, d.reporter_type) WHEN 3 THEN 'total' WHEN 1 THEN 'category'
                       ELSE 'type' END AS kind,
                  count(*)::int AS n
             FROM (SELECT ${localDay('r.received_at')} AS day, r.category_id::text AS category_id, r.reporter_type
                     FROM reports r WHERE ${RECEIVED_IN_PERIOD}) d
            GROUP BY GROUPING SETS ((d.day), (d.day, d.category_id), (d.day, d.reporter_type))`,
          [period.from, period.to],
        )) as DayRow[],
        closed: (await m.query(
          `SELECT d.day, d.outcome::text AS key,
                  CASE GROUPING(d.outcome) WHEN 1 THEN 'total' ELSE 'outcome' END AS kind,
                  count(*)::int AS n
             FROM (SELECT ${localDay('r.closed_at')} AS day, r.outcome FROM reports r WHERE ${CLOSED_IN_PERIOD}) d
            GROUP BY GROUPING SETS ((d.day), (d.day, d.outcome))`,
          [period.from, period.to],
        )) as DayRow[],
        categories: (await m.query(
          `SELECT id::text AS id, code, name, active, sort_order AS "sortOrder" FROM categories`,
        )) as Array<CategoryRow & { sortOrder: number }>,
      };
    });

    const index = (rows: DayRow[]) => {
      const map = new Map<string, DayRow[]>();
      for (const row of rows) map.set(row.day, [...(map.get(row.day) ?? []), row]);
      return map;
    };
    const receivedByDay = index(received);
    const closedByDay = index(closed);
    const categoryOrder = [...categories].sort(byName);
    const lines: Array<Array<string | number>> = [];
    for (const day of eachDay(period)) {
      const r = receivedByDay.get(day) ?? [];
      const c = closedByDay.get(day) ?? [];
      const n = (rows: DayRow[], kind: DayRow['kind'], key: string | null = null) =>
        rows.find((row) => row.kind === kind && row.key === key)?.n ?? 0;
      lines.push([day, 'received', 'total', countCell(n(r, 'total'))]);
      for (const cat of categoryOrder) {
        const value = n(r, 'category', cat.id);
        if (value > 0) lines.push([day, 'received_by_category', cat.name, countCell(value)]);
      }
      for (const type of Object.values(ReporterType)) {
        const value = n(r, 'type', type);
        if (value > 0) lines.push([day, 'received_by_reporter_type', type, countCell(value)]);
      }
      lines.push([day, 'closed', 'total', countCell(n(c, 'total'))]);
      for (const outcome of Object.values(ReportOutcome)) {
        const value = n(c, 'outcome', outcome);
        if (value > 0) lines.push([day, 'closed_by_outcome', outcome, countCell(value)]);
      }
    }

    await this.audit.record({
      action: AuditAction.REPORTING_EXPORTED,
      resourceType: AuditResourceType.REPORTING,
      result: AuditResult.SUCCESS,
      metadata: { from: period.from, to: period.to },
    });
    return { period, csv: toCsv(CSV_HEADER, lines) };
  }
}
