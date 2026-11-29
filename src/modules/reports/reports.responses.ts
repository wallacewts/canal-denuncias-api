import { z } from 'zod';
import { Priority } from '../../common/enums/priority.enum.js';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { ReporterType } from '../../common/enums/reporter-type.enum.js';
import { caseTransitionSchema } from '../case-management/case.responses.js';
import { ReportContentV1Schema } from './report-content.js';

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
  /** Legal hold (feature 016, D115): o expurgo por retenção está suspenso. Só o selo; a justificativa é do DPO. */
  legalHold: z.boolean(),
});
export type ReportSummary = z.infer<typeof reportSummarySchema>;

/** `Page<ReportSummary>` na ordem por prazo (D71); `nextCursor` opaco. */
export const reportSummaryPageSchema = z.strictObject({
  items: z.array(reportSummarySchema).max(100),
  nextCursor: z.string().nullable(),
});

/**
 * Detalhe (REP-04): os metadados da caixa, o estado do encerramento e o relato decifrado, igual ao enviado e sem o
 * campo de versão. Nunca a identidade (só `hasIdentity`), o hash da chave ou a chave de dados.
 */
export const reportDetailSchema = reportSummarySchema.extend({
  hasIdentity: z.boolean(),
  outcome: z.enum(ReportOutcome).nullable(),
  closedAt: z.iso.datetime().nullable(),
  // Gestão do caso (feature 011, D86): prazo de resposta do denunciante, data de expurgo e o que quem lê pode fazer.
  replyDueAt: z.iso.datetime().nullable(),
  retentionUntil: z.iso.datetime().nullable(),
  allowedTransitions: z.array(caseTransitionSchema).max(7),
  content: ReportContentV1Schema.omit({ v: true }),
});
export type ReportDetail = z.infer<typeof reportDetailSchema>;
