import { z } from 'zod';
import { ReporterType } from '../../common/enums/reporter-type.enum.js';
import { strictObject, text } from '../../common/validation/schemas.js';
import { identityInputSchema } from '../identity-vault/identity-payload.js';
import { REPORT_DATA_TYPES } from './report-content.js';

/**
 * Corpo de `POST /api/public/v1/reports` (REP-02, feature 009, research R5). Exatamente o que o `toSubmission` do
 * portal monta: opcionais vazios são omitidos e os textos vão como digitados (não são aparados). A identificação
 * opcional (`identity`, feature 014, D106) é um objeto fechado com nome obrigatório; qualquer outro campo, inclusive
 * anexos, é recusado (`strictObject`). Mensagens fixas, nunca com o valor recebido.
 */
const notBlank = (value: string) => value.trim().length > 0;
const BLANK = { message: 'Texto em branco' };

const optionalText = () => text({ min: 1, max: 2_000 }).refine(notBlank, BLANK).optional();
const involvedText = () => text({ min: 1, max: 200 }).refine(notBlank, BLANK).optional();

/** `AAAA-MM` ou `AAAA-MM-DD`; o dia precisa existir no mês (2026-02-30 não passa). */
const OCCURRED_ON = /^(\d{4})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/;
function isCalendarDate(value: string): boolean {
  const match = OCCURRED_ON.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  if (!day) return true;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
}

export const reportSubmissionSchema = strictObject({
  reporterType: z.enum(ReporterType),
  categoryCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/, { message: 'Código de categoria inválido' }),
  description: text({ min: 100, max: 10_000 }).refine(notBlank, BLANK),
  occurredOn: z.string().max(10).refine(isCalendarDate, { message: 'Data inválida' }).optional(),
  location: optionalText(),
  affectedSystems: optionalText(),
  dataTypes: z
    .array(z.enum(REPORT_DATA_TYPES))
    .max(REPORT_DATA_TYPES.length)
    .refine((list) => new Set(list).size === list.length, { message: 'Tipos de dado repetidos' })
    .optional(),
  involved: z
    .array(
      strictObject({ name: involvedText(), role: involvedText() }).refine(
        (person) => person.name !== undefined || person.role !== undefined,
        { message: 'Informe o nome ou o papel' },
      ),
    )
    .max(20)
    .optional(),
  howKnown: optionalText(),
  evidenceNotes: optionalText(),
  /** Identificação opcional, lacrada pelo identity-worker; nunca entra no relato (D102). */
  identity: identityInputSchema.optional(),
});

export type ReportSubmissionInput = z.infer<typeof reportSubmissionSchema>;
