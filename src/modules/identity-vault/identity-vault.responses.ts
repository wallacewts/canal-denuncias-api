import { z } from 'zod';
import { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import { IDENTITY_FIELD_MAX } from './identity-payload.js';

/** Respostas do fluxo de revelação (contracts/identidade-api.md): fonte do schema publicado no OpenAPI. Fechadas. */

const person = z.strictObject({ id: z.uuid(), name: z.string().max(120) });

/** Pedido visto por quem pede ou decide: sem justificativa e sem nomes (status efetivo, D103). */
export const revealRequestSummarySchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(RevealStatus),
  requestedByMe: z.boolean(),
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
});
export type RevealRequestSummary = z.infer<typeof revealRequestSummarySchema>;

/** Pedidos de uma denúncia, mais recentes primeiro, até 100 (D103). */
export const reportRevealRequestsSchema = z.strictObject({ items: z.array(revealRequestSummarySchema).max(100) });
export type ReportRevealRequests = z.infer<typeof reportRevealRequestsSchema>;

/** Item da fila do DPO (IDV-03): protocolo, categoria, quem pediu, quando e a justificativa; nunca o relato. */
export const revealRequestForDecisionSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(RevealStatus),
  report: z.strictObject({
    id: z.uuid(),
    protocol: z.string().max(16),
    category: z.strictObject({ code: z.string().max(40), name: z.string().max(120) }),
  }),
  requestedBy: person,
  createdAt: z.iso.datetime(),
  justification: z.string().max(2000).nullable(),
  decidedBy: person.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  canDecide: z.boolean(),
});
export type RevealRequestForDecision = z.infer<typeof revealRequestForDecisionSchema>;

export const decisionQueuePageSchema = z.strictObject({
  items: z.array(revealRequestForDecisionSchema).max(100),
  nextCursor: z.string().nullable(),
});
export type DecisionQueuePage = z.infer<typeof decisionQueuePageSchema>;

/** Identidade revelada (IDV-05): só os campos informados e o fim da janela. */
export const revealedIdentitySchema = z.strictObject({
  name: z.string().max(IDENTITY_FIELD_MAX),
  jobTitle: z.string().max(IDENTITY_FIELD_MAX).optional(),
  contact: z.string().max(IDENTITY_FIELD_MAX).optional(),
  expiresAt: z.iso.datetime(),
});
export type RevealedIdentity = z.infer<typeof revealedIdentitySchema>;
