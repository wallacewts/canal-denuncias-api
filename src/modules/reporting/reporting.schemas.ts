import { z } from 'zod';
import { strictObject } from '../../common/validation/schemas.js';
import { MONTHLY_DEFAULT, MONTHLY_MAX, periodDays, REPORTING_MAX_DAYS } from './reporting-period.js';

/** Entradas dos indicadores (contracts/relatorios-api.md, D125): fonte do OpenAPI. Mensagens fixas, sem eco. */

const day = () => z.iso.date();

/** `from` e `to` juntos ou nenhum (o padrão depende do relógio e fica no serviço); `from <= to`; até 366 dias. */
export const periodQuerySchema = strictObject({ from: day().optional(), to: day().optional() }).superRefine(
  (value, ctx) => {
    if ((value.from === undefined) !== (value.to === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'Informe from e to juntos', path: ['to'] });
      return;
    }
    if (value.from === undefined || value.to === undefined) return;
    if (value.from > value.to) {
      ctx.addIssue({ code: 'custom', message: 'from depois de to', path: ['from'] });
    } else if (periodDays({ from: value.from, to: value.to }) > REPORTING_MAX_DAYS) {
      ctx.addIssue({ code: 'custom', message: 'Período acima de 366 dias', path: ['to'] });
    }
  },
);
export type PeriodQuery = z.infer<typeof periodQuerySchema>;

export const monthlyQuerySchema = strictObject({
  months: z.coerce.number().int().min(1).max(MONTHLY_MAX).default(MONTHLY_DEFAULT),
});
export type MonthlyQuery = z.infer<typeof monthlyQuerySchema>;
