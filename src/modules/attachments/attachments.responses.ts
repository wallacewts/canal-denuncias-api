import { z } from 'zod';
import { ATTACHMENT_MIME_TYPES } from './attachment-codes.js';
import { LIST_CAP } from './attachments-policy.js';

/** Respostas dos anexos (contracts/anexos-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

const name = z.string().min(1).max(255);
const sizeBytes = z.int().positive();

/**
 * Anexo para o denunciante (D98): id opaco (não o UUID v7, que embute o instante), nome (`anexo-N.ext` dos anexos dele;
 * nome da equipe nos que ela enviou numa mensagem), autor em código, id público da mensagem ligada e só a data.
 */
export const publicAttachmentSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  name,
  mimeType: z.enum(ATTACHMENT_MIME_TYPES),
  sizeBytes,
  author: z.enum(['REPORTER', 'TEAM']),
  messageId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{22}$/)
    .nullable(),
  sentOn: z.iso.date(),
});
export type PublicAttachment = z.infer<typeof publicAttachmentSchema>;

export const publicAttachmentListSchema = z.strictObject({ items: z.array(publicAttachmentSchema).max(LIST_CAP) });
export type PublicAttachmentList = z.infer<typeof publicAttachmentListSchema>;

const person = z.strictObject({ id: z.uuid(), name: z.string().max(120) });

/** Anexo para a equipe (D98): quem enviou (pessoa com nome ou denunciante), varredura e instante exato. */
export const staffAttachmentSchema = z.strictObject({
  id: z.uuid(),
  name,
  mimeType: z.enum(ATTACHMENT_MIME_TYPES),
  sizeBytes,
  uploadedBy: z.union([
    z.strictObject({ type: z.literal('STAFF'), user: person }),
    z.strictObject({ type: z.literal('REPORTER') }),
  ]),
  messageId: z.uuid().nullable(),
  scanStatus: z.literal('CLEAN'),
  createdAt: z.iso.datetime(),
});
export type StaffAttachment = z.infer<typeof staffAttachmentSchema>;

export const staffAttachmentListSchema = z.strictObject({ items: z.array(staffAttachmentSchema).max(LIST_CAP) });
export type StaffAttachmentList = z.infer<typeof staffAttachmentListSchema>;
