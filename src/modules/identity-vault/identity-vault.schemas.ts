import { z } from 'zod';
import { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import { pageQueryShape } from '../../common/pagination/page.schema.js';
import { strictObject, text } from '../../common/validation/schemas.js';

/** Entradas do fluxo de revelação (contracts/identidade-api.md): fonte do schema publicado no OpenAPI. */

export const JUSTIFICATION_MIN = 50;
export const JUSTIFICATION_MAX = 2000;

const notBlank = (value: string) => value.trim().length > 0;

/** Pedido de revelação (IDV-02): justificativa de 50 a 2.000 caracteres, não só espaços. Mensagens fixas. */
export const revealRequestBodySchema = strictObject({
  justification: text({ min: JUSTIFICATION_MIN, max: JUSTIFICATION_MAX }).refine(notBlank, {
    message: 'Campo obrigatório',
  }),
});
export type RevealRequestBody = z.infer<typeof revealRequestBodySchema>;

/** Fila do DPO (IDV-03): filtro opcional pelo status efetivo e cursor. */
export const decisionQueueQuerySchema = strictObject({
  ...pageQueryShape,
  status: z.enum(RevealStatus).optional(),
});
export type DecisionQueueQuery = z.infer<typeof decisionQueueQuerySchema>;
