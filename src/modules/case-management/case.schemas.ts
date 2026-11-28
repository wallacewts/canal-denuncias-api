import { z } from 'zod';
import { Priority } from '../../common/enums/priority.enum.js';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { pageQueryShape } from '../../common/pagination/page.schema.js';
import { strictObject, text } from '../../common/validation/schemas.js';

/** Entradas da gestão do caso (contracts/gestao-caso-api.md): fonte do schema publicado no OpenAPI. */

const notBlank = (value: string) => value.trim().length > 0;
/** Texto obrigatório, limitado e que não seja só espaços (mensagem fixa, sem o valor). */
export const requiredText = (max: number) => text({ min: 1, max }).refine(notBlank, { message: 'Campo obrigatório' });

/** Limites (spec, Assumptions): justificativa e motivo 2.000; nota 5.000 (CASE-06). */
export const JUSTIFICATION_MAX = 2000;
export const REASON_MAX = 2000;
export const NOTE_MAX = 5000;

/** Pedido de transição (CASE-02, D81): `from` opcional é o status que a tela mostrava. */
export const transitionSchema = strictObject({
  to: z.enum(ReportStatus),
  outcome: z.enum(ReportOutcome).optional(),
  justification: requiredText(JUSTIFICATION_MAX).optional(),
  from: z.enum(ReportStatus).optional(),
});
export type TransitionInput = z.infer<typeof transitionSchema>;

/** Atribuição (CASE-03). */
export const assigneeSchema = strictObject({ userId: z.uuid() });
export type AssigneeInput = z.infer<typeof assigneeSchema>;

/** Bloqueio por conflito (CASE-05): motivo obrigatório quando a Gestora bloqueia; opcional na autodeclaração. */
export const accessBlockSchema = strictObject({ userId: z.uuid(), reason: requiredText(REASON_MAX) });
export type AccessBlockInput = z.infer<typeof accessBlockSchema>;
export const selfBlockSchema = strictObject({ reason: requiredText(REASON_MAX).optional() });
export type SelfBlockInput = z.infer<typeof selfBlockSchema>;

/** Prioridade (CASE-04). */
export const prioritySchema = strictObject({ priority: z.enum(Priority) });
export type PriorityInput = z.infer<typeof prioritySchema>;

/** Nota interna (CASE-06): 1 a 5.000 caracteres, não só espaços. */
export const noteSchema = strictObject({ body: requiredText(NOTE_MAX) });
export type NoteInput = z.infer<typeof noteSchema>;
/** Página de notas (cursor, em ordem de criação). */
export const notesQuerySchema = strictObject({ ...pageQueryShape });
export type NotesQuery = z.infer<typeof notesQuerySchema>;
