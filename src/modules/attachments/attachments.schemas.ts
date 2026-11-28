import { z } from 'zod';
import { uuid } from '../../common/validation/schemas.js';

/**
 * Campos de texto do multipart (contracts/anexos-api.md). O arquivo vem no campo `file`, tratado pelo interceptor; aqui
 * só o `messageId` opcional, com formato fechado (nada de texto livre). Campos extras dão 400.
 */
export const reporterUploadSchema = z.strictObject({
  messageId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{22}$/, 'Id de mensagem inválido')
    .optional(),
});
export type ReporterUploadInput = z.infer<typeof reporterUploadSchema>;

export const staffUploadSchema = z.strictObject({ messageId: uuid().optional() });
export type StaffUploadInput = z.infer<typeof staffUploadSchema>;
