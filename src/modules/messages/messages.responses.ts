import { z } from 'zod';
import { MESSAGE_MAX, PUBLIC_READ_CAP } from './messages-policy.js';

/** Respostas das mensagens (contracts/mensagens-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

/**
 * Mensagem para o denunciante (MSG-02, D87): id opaco (não o UUID v7, que embute o instante), autor em código (o rótulo
 * "Equipe de apuração" fica no front), o texto e só a data. Exatamente o que o `toTrackingMessage` do portal valida.
 */
export const publicMessageSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  author: z.enum(['REPORTER', 'TEAM']),
  body: z.string().max(MESSAGE_MAX),
  sentOn: z.iso.date(),
});
export type PublicMessage = z.infer<typeof publicMessageSchema>;

/** Conversa inteira para o denunciante, em ordem cronológica, sem paginação (teto de 2.000, D87). */
export const publicMessageListSchema = z.strictObject({ items: z.array(publicMessageSchema).max(PUBLIC_READ_CAP) });
export type PublicMessageList = z.infer<typeof publicMessageListSchema>;

const person = z.strictObject({ id: z.uuid(), name: z.string().max(120) });

/**
 * Mensagem para a equipe (MSG-04, D87, D91): autor da equipe com nome ou denunciante sem dado, instante exato e se o outro
 * lado já leu (nunca quando).
 */
export const staffMessageSchema = z.strictObject({
  id: z.uuid(),
  author: z.union([
    z.strictObject({ type: z.literal('STAFF'), user: person }),
    z.strictObject({ type: z.literal('REPORTER') }),
  ]),
  body: z.string().max(MESSAGE_MAX),
  createdAt: z.iso.datetime(),
  read: z.boolean(),
});
export type StaffMessage = z.infer<typeof staffMessageSchema>;
export const staffMessagePageSchema = z.strictObject({
  items: z.array(staffMessageSchema).max(100),
  nextCursor: z.string().nullable(),
});
export type StaffMessagePage = z.infer<typeof staffMessagePageSchema>;
