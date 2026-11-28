import { z } from 'zod';
import { strictObject } from '../../common/validation/schemas.js';
import { identityInputSchema } from './identity-payload.js';

/**
 * Contrato interno API ↔ identity-worker (D101, `specs/014-identity-vault/contracts/identity-worker.md`). Objetos
 * fechados nos dois sentidos: o worker recusa campo a mais e a API recusa resposta fora do formato.
 */
export const WORKER_PATHS = { seal: '/v1/seal', reveal: '/v1/reveal' } as const;

/** Teto do corpo, nos dois sentidos. */
export const WORKER_MAX_BODY_BYTES = 16 * 1024;

export const sealRequestSchema = strictObject({ reportId: z.uuid(), identity: identityInputSchema });
export type SealRequest = z.infer<typeof sealRequestSchema>;

export const sealResponseSchema = strictObject({
  wrappedDek: z.string().regex(/^vault:v\d+:[A-Za-z0-9+/=]+$/),
  payloadEnc: z.base64().max(WORKER_MAX_BODY_BYTES),
});
export type SealResponse = z.infer<typeof sealResponseSchema>;

export const revealRequestSchema = strictObject({ requestId: z.uuid(), requesterId: z.uuid() });
export type RevealRequest = z.infer<typeof revealRequestSchema>;

export const revealResponseSchema = strictObject({ identity: identityInputSchema });
export type RevealResponse = z.infer<typeof revealResponseSchema>;

/** Códigos de erro do worker: nunca com detalhe nem eco. */
export const WORKER_ERROR_CODES = [
  'CLIENT_NOT_ALLOWED',
  'NOT_FOUND',
  'INVALID_REQUEST',
  'REVEAL_NOT_ALLOWED',
  'IDENTITY_NOT_FOUND',
  'KEY_SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;
export type WorkerErrorCode = (typeof WORKER_ERROR_CODES)[number];

export const workerErrorSchema = strictObject({ code: z.enum(WORKER_ERROR_CODES) });
