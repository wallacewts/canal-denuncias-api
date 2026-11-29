import { z } from 'zod';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { ReporterType } from '../../common/enums/reporter-type.enum.js';
import { REPORTER_TIME_ZONE } from '../../common/time/reporter-date.js';
import { SUPPRESSED } from './count-cell.js';
import { MONTHLY_MAX } from './reporting-period.js';

/**
 * Respostas dos indicadores (contracts/relatorios-api.md, D125 a D127): fonte do schema publicado no OpenAPI, do qual o
 * front gera o cliente. Objetos fechados; só contagens, medianas e nomes de categoria, nada por denúncia.
 */

/** Contagem: inteiro (0 ou ≥ 3) ou `"<3"` para grupos de 1 ou 2 denúncias (D126). */
export const countCellSchema = z
  .union([z.int().nonnegative(), z.literal(SUPPRESSED)])
  .describe('Quantidade de denúncias: inteiro (0 ou pelo menos 3) ou "<3" quando o grupo tem 1 ou 2');

const medianSchema = z.strictObject({
  medianSeconds: z.int().nonnegative().nullable().describe('Mediana em segundos; nula quando a amostra tem menos de 3'),
  sample: countCellSchema,
});

const timeZone = z.literal(REPORTER_TIME_ZONE);

export const reportingSummarySchema = z.strictObject({
  period: z.strictObject({ from: z.iso.date(), to: z.iso.date(), timeZone }),
  generatedAt: z.iso.datetime(),
  total: countCellSchema,
  overdue: countCellSchema.describe('Abertas com o prazo da equipe vencido'),
  byStatus: z
    .array(z.strictObject({ status: z.enum(ReportStatus), count: countCellSchema }))
    .max(Object.keys(ReportStatus).length),
  byCategory: z
    .array(
      z.strictObject({
        category: z.strictObject({
          id: z.uuid(),
          code: z.string().max(40),
          name: z.string().max(80),
          active: z.boolean(),
        }),
        count: countCellSchema,
      }),
    )
    .max(1000),
  byReporterType: z
    .array(z.strictObject({ reporterType: z.enum(ReporterType), count: countCellSchema }))
    .max(Object.keys(ReporterType).length),
  byOutcome: z
    .array(z.strictObject({ outcome: z.enum(ReportOutcome), count: countCellSchema }))
    .max(Object.keys(ReportOutcome).length),
  timeToTriage: medianSchema.describe('Do recebimento à primeira entrada em IN_TRIAGE'),
  timeToClose: medianSchema.describe('Do recebimento ao encerramento'),
});
export type ReportingSummary = z.infer<typeof reportingSummarySchema>;

export const reportingMonthlySchema = z.strictObject({
  months: z.int().min(1).max(MONTHLY_MAX),
  timeZone,
  generatedAt: z.iso.datetime(),
  items: z
    .array(
      z.strictObject({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        received: countCellSchema,
        closed: countCellSchema,
      }),
    )
    .max(MONTHLY_MAX),
});
export type ReportingMonthly = z.infer<typeof reportingMonthlySchema>;

/** Cabeçalho e métricas do CSV (D127). */
export const CSV_HEADER = ['date', 'metric', 'group', 'count'] as const;
export const CSV_METRICS = [
  'received',
  'received_by_category',
  'received_by_reporter_type',
  'closed',
  'closed_by_outcome',
] as const;
