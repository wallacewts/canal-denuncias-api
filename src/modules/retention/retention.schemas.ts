import { z } from 'zod';
import { decodeDueCursor } from '../../common/pagination/cursor-due.js';
import { pageQueryShape } from '../../common/pagination/page.schema.js';
import { strictObject, text } from '../../common/validation/schemas.js';

/** Entradas da retenção (contracts/retencao-api.md): fonte do schema publicado no OpenAPI. Mensagens fixas, sem eco. */

const notBlank = (value: string) => value.trim().length > 0;

/** Justificativa do legal hold (D115): obrigatória para ligar e para desligar, como as justificativas da 011. */
export const LEGAL_HOLD_JUSTIFICATION_MAX = 2000;

export const legalHoldSchema = strictObject({
  legalHold: z.boolean(),
  justification: text({ min: 1, max: LEGAL_HOLD_JUSTIFICATION_MAX }).refine(notBlank, { message: 'Campo obrigatório' }),
});
export type LegalHoldInput = z.infer<typeof legalHoldSchema>;

/** Janela dos próximos expurgos (D116): 1 a 365 dias, padrão 30. */
export const UPCOMING_MAX_DAYS = 365;

export const upcomingQuerySchema = strictObject({
  days: z.coerce.number().int().min(1).max(UPCOMING_MAX_DAYS).default(30),
  limit: pageQueryShape.limit,
  after: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return undefined;
      const cursor = decodeDueCursor(value);
      if (!cursor) {
        ctx.addIssue({ code: 'custom', message: 'Cursor inválido' });
        return z.NEVER;
      }
      return cursor;
    }),
});
export type UpcomingQuery = z.infer<typeof upcomingQuerySchema>;
