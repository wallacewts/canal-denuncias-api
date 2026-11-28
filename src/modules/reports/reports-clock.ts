/** Relógio das denúncias (recebimento, prazo e vencimento), injetável nos testes. */
export const REPORTS_CLOCK = Symbol('REPORTS_CLOCK');

export interface ReportsClock {
  now(): Date;
}

export const systemReportsClock: ReportsClock = { now: () => new Date() };
