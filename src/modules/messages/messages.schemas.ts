import type { z } from 'zod';
import { pageQueryShape } from '../../common/pagination/page.schema.js';
import { strictObject } from '../../common/validation/schemas.js';
import { requiredText } from '../case-management/case.schemas.js';
import { MESSAGE_MAX } from './messages-policy.js';

/** Entradas das mensagens (contracts/mensagens-api.md): fonte do schema publicado no OpenAPI. */

/** Mensagem das duas partes (MSG-01, MSG-03): 1 a 5.000 caracteres, não só espaços; erro sem o valor. */
export const messageSchema = strictObject({ body: requiredText(MESSAGE_MAX) });
export type MessageInput = z.infer<typeof messageSchema>;

/** Página da conversa na área administrativa (cursor, em ordem de criação). */
export const staffMessagesQuerySchema = strictObject({ ...pageQueryShape });
export type StaffMessagesQuery = z.infer<typeof staffMessagesQuerySchema>;
