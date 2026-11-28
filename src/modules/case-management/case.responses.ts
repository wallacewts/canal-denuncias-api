import { z } from 'zod';
import { Priority } from '../../common/enums/priority.enum.js';
import { Role } from '../../common/enums/role.enum.js';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';

/** Respostas da gestão do caso (contracts/gestao-caso-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

const person = z.strictObject({ id: z.uuid(), name: z.string().max(120) });

/**
 * Transição que a pessoa pode pedir agora (research R7): o que o pedido exige e o que falta no estado (vazio = pode
 * pedir). `REPORTER_MESSAGE`: falta a mensagem da equipe para aguardar o denunciante (D82, D89).
 */
export const caseTransitionSchema = z.strictObject({
  to: z.enum(ReportStatus),
  requires: z.array(z.enum(['JUSTIFICATION', 'OUTCOME'])).max(2),
  unmet: z.array(z.enum(['ASSIGNEE', 'REPORTER_MESSAGE'])).max(2),
});
export type CaseTransition = z.infer<typeof caseTransitionSchema>;

/** Estado do caso: resposta de toda escrita do caso (D86). Nunca conteúdo do relato. */
export const reportCaseStateSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(ReportStatus),
  outcome: z.enum(ReportOutcome).nullable(),
  priority: z.enum(Priority).nullable(),
  assignedTo: person.nullable(),
  dueAt: z.iso.datetime().nullable(),
  replyDueAt: z.iso.datetime().nullable(),
  overdue: z.boolean(),
  closedAt: z.iso.datetime().nullable(),
  retentionUntil: z.iso.datetime().nullable(),
  allowedTransitions: z.array(caseTransitionSchema).max(7),
});
export type ReportCaseState = z.infer<typeof reportCaseStateSchema>;

/** Analistas elegíveis para a denúncia (D84): ativas, Analistas, sem bloqueio ativo; por nome, até 500. */
export const assignableUsersSchema = z.strictObject({ items: z.array(person).max(500) });
export type AssignableUsers = z.infer<typeof assignableUsersSchema>;

/**
 * Equipe que pode ser bloqueada por conflito (CASE-09, D93): ativas, com perfil que lê denúncias e sem bloqueio ativo;
 * `roles` só com os perfis que leem denúncias; por nome, até 500.
 */
export const blockableUsersSchema = z.strictObject({
  items: z.array(person.extend({ roles: z.array(z.enum(Role)).min(1).max(5) })).max(500),
});
export type BlockableUsers = z.infer<typeof blockableUsersSchema>;

/** Bloqueios ativos da denúncia (D85): só para a Gestora, com o motivo decifrado (nulo na autodeclaração sem motivo). */
export const accessBlockListSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        user: person,
        createdBy: person,
        createdAt: z.iso.datetime(),
        self: z.boolean(),
        reason: z.string().max(2000).nullable(),
      }),
    )
    .max(1000),
});
export type AccessBlockList = z.infer<typeof accessBlockListSchema>;

/** Nota interna (CASE-06): autor, instante exato e o texto decifrado. Nunca visível ao denunciante. */
export const internalNoteSchema = z.strictObject({
  id: z.uuid(),
  author: person,
  createdAt: z.iso.datetime(),
  body: z.string().max(5000),
});
export type InternalNoteView = z.infer<typeof internalNoteSchema>;
export const internalNotePageSchema = z.strictObject({
  items: z.array(internalNoteSchema).max(100),
  nextCursor: z.string().nullable(),
});
export type InternalNotePage = z.infer<typeof internalNotePageSchema>;

/** Autor de um evento: pessoa da equipe (com nome), denunciante ou sistema (sem dado de pessoa). */
const actorSchema = z.union([
  z.strictObject({ type: z.literal('STAFF'), user: person }),
  z.strictObject({ type: z.literal('REPORTER') }),
  z.strictObject({ type: z.literal('SYSTEM') }),
]);
const at = z.iso.datetime();

/** Evento da linha do tempo (CASE-07, research R8): nunca o motivo do bloqueio nem dado do denunciante. */
export const historyEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('STATUS_CHANGED'),
    at,
    actor: actorSchema,
    from: z.enum(ReportStatus).nullable(),
    to: z.enum(ReportStatus),
    outcome: z.enum(ReportOutcome).nullable(),
    justification: z.string().max(2000).nullable(),
  }),
  z.strictObject({ type: z.literal('ASSIGNED'), at, actor: actorSchema, user: person }),
  z.strictObject({ type: z.literal('UNASSIGNED'), at, actor: actorSchema, user: person }),
  z.strictObject({ type: z.literal('ACCESS_BLOCKED'), at, actor: actorSchema, user: person, self: z.boolean() }),
  z.strictObject({ type: z.literal('ACCESS_UNBLOCKED'), at, actor: actorSchema, user: person }),
]);
export type HistoryEvent = z.infer<typeof historyEventSchema>;
export const historySchema = z.strictObject({ items: z.array(historyEventSchema).max(1000) });
export type CaseHistory = z.infer<typeof historySchema>;
