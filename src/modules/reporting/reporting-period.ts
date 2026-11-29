import { toReporterDate } from '../../common/time/reporter-date.js';

/** Limites do período dos indicadores (D125): até um ano (inclusive bissexto), padrão de 30 dias, série até 24 meses. */
export const REPORTING_MAX_DAYS = 366;
export const REPORTING_DEFAULT_DAYS = 30;
export const MONTHLY_MAX = 24;
export const MONTHLY_DEFAULT = 12;

/** Datas `AAAA-MM-DD` no fuso de São Paulo, inclusive. */
export interface ReportingPeriod {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;

/** Datas puras (sem fuso): a aritmética usa meia-noite UTC só como contador de dias. */
const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(day: string, days: number): string {
  return fromUtc(toUtc(day) + days * DAY_MS);
}

/** Quantidade de dias do período, contando as duas pontas. */
export function periodDays(period: ReportingPeriod): number {
  return Math.round((toUtc(period.to) - toUtc(period.from)) / DAY_MS) + 1;
}

export function eachDay(period: ReportingPeriod): string[] {
  return Array.from({ length: periodDays(period) }, (_, i) => addDays(period.from, i));
}

/** Últimos 30 dias até hoje (hoje no fuso de São Paulo). */
export function defaultPeriod(now: Date): ReportingPeriod {
  const to = toReporterDate(now);
  return { from: addDays(to, -(REPORTING_DEFAULT_DAYS - 1)), to };
}

export interface MonthWindow {
  /** Primeiro dia do mês mais antigo e do mês atual (`AAAA-MM-01`). */
  first: string;
  last: string;
  /** `AAAA-MM`, do mais antigo ao atual. */
  months: string[];
}

/** Os últimos `count` meses, contando o atual no fuso de São Paulo. */
export function monthWindow(now: Date, count: number): MonthWindow {
  const [year, month] = toReporterDate(now).split('-').map(Number);
  const months = Array.from({ length: count }, (_, i) => {
    const index = year * 12 + (month - 1) - (count - 1 - i);
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
  });
  return { first: `${months[0]}-01`, last: `${months[months.length - 1]}-01`, months };
}
