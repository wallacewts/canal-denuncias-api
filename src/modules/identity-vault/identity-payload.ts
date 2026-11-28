import { z } from 'zod';
import { strictObject, text } from '../../common/validation/schemas.js';

/**
 * Identificação opcional do denunciante (IDV-01, D106): nome obrigatório, cargo e contato opcionais, 200 caracteres cada
 * (minimização, como nome e papel dos envolvidos). Mensagens fixas, nunca com o valor recebido.
 */
export const IDENTITY_FIELD_MAX = 200;

const notBlank = (value: string) => value.trim().length > 0;
const BLANK = { message: 'Texto em branco' };
const field = () => text({ min: 1, max: IDENTITY_FIELD_MAX }).refine(notBlank, BLANK);

/** Entrada do envio e do contrato com o worker: objeto fechado. */
export const identityInputSchema = strictObject({
  name: field(),
  jobTitle: field().optional(),
  contact: field().optional(),
});

export type IdentityInput = z.infer<typeof identityInputSchema>;

/** Conteúdo lacrado, versão 1 (`reporter_identities.payload_enc`). Validado na abertura; nada parcial sai. */
export const IdentityPayloadV1Schema = strictObject({
  v: z.literal(1),
  name: field(),
  jobTitle: field().optional(),
  contact: field().optional(),
});

export type IdentityPayloadV1 = z.infer<typeof IdentityPayloadV1Schema>;

/** Só os campos informados, na ordem do contrato. */
export function toIdentityPayload(input: IdentityInput): IdentityPayloadV1 {
  return {
    v: 1,
    name: input.name,
    ...(input.jobTitle !== undefined ? { jobTitle: input.jobTitle } : {}),
    ...(input.contact !== undefined ? { contact: input.contact } : {}),
  };
}

export function fromIdentityPayload(payload: IdentityPayloadV1): IdentityInput {
  const { v: _v, ...identity } = payload;
  return identity;
}
