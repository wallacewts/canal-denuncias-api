import { z } from 'zod';
import { uuid } from '../../common/validation/schemas.js';
import { invalidUpload } from './attachment-upload.interceptor.js';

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

/**
 * Campos de texto do multipart validados aqui (e não no `@Body({ schema })`, que trocaria o corpo documentado no OpenAPI
 * pelo schema sem o arquivo): fora do formato ou campo extra → 400 `ATTACHMENT_UPLOAD_INVALID`, sem ecoar nada.
 */
export function parseUploadFields<S extends z.ZodType>(schema: S, fields: unknown): z.infer<S> {
  const parsed = schema.safeParse(fields ?? {});
  if (!parsed.success) throw invalidUpload();
  return parsed.data;
}
