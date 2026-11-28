import { z } from 'zod';
import { Priority } from '../../common/enums/priority.enum.js';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';

/** Respostas da gestão do caso (contracts/gestao-caso-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

const person = z.strictObject({ id: z.uuid(), name: z.string().max(120) });

/**
 * Transição que a pessoa pode pedir agora (research R7): o que o pedido exige e o que falta no estado (vazio = pode
 * pedir). A MSG-03 acrescenta `REPORTER_MESSAGE` a `unmet` (D82).
 */
export const caseTransitionSchema = z.strictObject({
  to: z.enum(ReportStatus),
  requires: z.array(z.enum(['JUSTIFICATION', 'OUTCOME'])).max(2),
  unmet: z.array(z.enum(['ASSIGNEE'])).max(1),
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
