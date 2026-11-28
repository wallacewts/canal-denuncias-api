import { z } from 'zod';
import { Priority } from '../../common/enums/priority.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { ReporterType } from '../../common/enums/reporter-type.enum.js';

/** Respostas das denúncias (contracts/denuncias-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

/**
 * 201 do envio: a única vez em que a chave aparece. Exatamente o que o portal valida (`toReceipt`): protocolo e chave
 * preenchidos e `receivedOn` só com a data, no fuso do denunciante (D69).
 */
export const reportReceiptSchema = z.strictObject({
  protocol: z.string().regex(/^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/),
  accessKey: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/),
  receivedOn: z.iso.date(),
});
export type ReportReceipt = z.infer<typeof reportReceiptSchema>;

/**
 * Item da caixa (REP-03): só metadados em claro, nada do relato e nada cifrado. `dueAt` nulo = sem prazo correndo
 * (aguardando o denunciante, D23, ou encerrada); `overdue` = `dueAt` antes de agora.
 */
export const reportSummarySchema = z.strictObject({
  id: z.uuid(),
  protocol: z.string().regex(/^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/),
  category: z.strictObject({ id: z.uuid(), code: z.string().max(40), name: z.string().max(80) }),
  reporterType: z.enum(ReporterType),
  status: z.enum(ReportStatus),
  priority: z.enum(Priority).nullable(),
  assignedTo: z.strictObject({ id: z.uuid(), name: z.string().max(120) }).nullable(),
  receivedAt: z.iso.datetime(),
  dueAt: z.iso.datetime().nullable(),
  overdue: z.boolean(),
});
export type ReportSummary = z.infer<typeof reportSummarySchema>;

/** `Page<ReportSummary>` na ordem por prazo (D71); `nextCursor` opaco. */
export const reportSummaryPageSchema = z.strictObject({
  items: z.array(reportSummarySchema).max(100),
  nextCursor: z.string().nullable(),
});
