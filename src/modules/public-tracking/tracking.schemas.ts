import { z } from 'zod';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { strictObject, text } from '../../common/validation/schemas.js';
import { PUBLIC_STATUSES } from './public-status.js';

/** Entrada e respostas do acompanhamento (contracts/acompanhamento-api.md): fonte do schema publicado no OpenAPI. */

const notBlank = (value: string) => value.trim().length > 0;
/** Texto obrigatório, limitado e que não seja só espaços (mensagem fixa, sem o valor). */
const requiredText = (max: number) => text({ min: 1, max }).refine(notBlank, { message: 'Campo obrigatório' });

/**
 * Corpo da abertura do acesso (PUB-01): protocolo e chave como digitados. Só tipo e tamanho: o formato do protocolo
 * não é validado aqui, para um protocolo malformado ter a mesma resposta (401) que um inexistente (D75).
 */
export const openAccessSchema = strictObject({
  protocol: requiredText(40),
  accessKey: requiredText(80),
});
export type OpenAccessInput = z.infer<typeof openAccessSchema>;

/** 200 da abertura: credencial opaca e o fim da validade (D74). Exatamente o que o `toAccessGrant` do portal valida. */
export const accessGrantSchema = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  expiresAt: z.iso.datetime(),
});
export type AccessGrant = z.infer<typeof accessGrantSchema>;

const publicStatus = z.enum(PUBLIC_STATUSES);

/**
 * 200 do andamento (PUB-03): status público, desfecho só em `CONCLUDED`, prazo de resposta só em `AWAITING_REPORTER`,
 * categoria, datas sem hora (D69), linha do tempo e `canReply`. Exatamente o que o `toTrackingReport` do portal valida.
 */
export const trackingReportSchema = z.strictObject({
  status: publicStatus,
  outcome: z.enum(ReportOutcome).nullable(),
  replyDeadline: z.iso.date().nullable(),
  category: z.strictObject({ code: z.string().max(40), name: z.string().max(80) }),
  receivedOn: z.iso.date(),
  timeline: z.array(z.strictObject({ on: z.iso.date(), status: publicStatus })).min(1),
  canReply: z.boolean(),
});
export type TrackingReport = z.infer<typeof trackingReportSchema>;
