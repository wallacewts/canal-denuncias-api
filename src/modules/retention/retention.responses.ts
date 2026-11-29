import { z } from 'zod';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';

/** Respostas da retenção (contracts/retencao-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

/** Estado do legal hold depois do `PUT` (D115). */
export const legalHoldStateSchema = z.strictObject({ legalHold: z.boolean() });
export type LegalHoldState = z.infer<typeof legalHoldStateSchema>;

/** Histórico do hold, só para o DPO, com as justificativas decifradas (D115). */
export const legalHoldHistorySchema = z.strictObject({
  legalHold: z.boolean(),
  events: z
    .array(
      z.strictObject({
        id: z.uuid(),
        legalHold: z.boolean(),
        createdAt: z.iso.datetime(),
        actor: z.strictObject({ id: z.uuid(), name: z.string().max(120) }),
        justification: z.string().max(2000),
      }),
    )
    .max(200),
});
export type LegalHoldHistory = z.infer<typeof legalHoldHistorySchema>;

/** Item dos próximos expurgos (RET-04, D116): só metadados, nada do relato. */
export const upcomingPurgeSchema = z.strictObject({
  id: z.uuid(),
  protocol: z.string().regex(/^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/),
  category: z.strictObject({ id: z.uuid(), code: z.string().max(40), name: z.string().max(80) }),
  status: z.enum(ReportStatus),
  outcome: z.enum(ReportOutcome).nullable(),
  retentionUntil: z.iso.datetime(),
  legalHold: z.boolean(),
});
export type UpcomingPurge = z.infer<typeof upcomingPurgeSchema>;

export const upcomingPurgePageSchema = z.strictObject({
  items: z.array(upcomingPurgeSchema).max(100),
  nextCursor: z.string().nullable(),
});
export type UpcomingPurgePage = z.infer<typeof upcomingPurgePageSchema>;
