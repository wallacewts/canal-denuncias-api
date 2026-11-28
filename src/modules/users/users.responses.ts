import { z } from 'zod';
import { Role } from '../../common/enums/role.enum.js';
import { UserStatus } from '../../common/enums/user-status.enum.js';

/**
 * Respostas das rotas de equipe (USERS-02 a USERS-06, contracts/users-api.md): fonte do schema publicado no
 * `openapi/admin.json`, que o cliente gerado do front usa. Objetos fechados: nunca hash, segredo de MFA ou códigos.
 */
export const staffUserResponseSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().max(120),
  email: z.string().max(254),
  roles: z.array(z.enum(Role)).max(5),
  status: z.enum(UserStatus),
  mfaEnabled: z.boolean(),
  passwordChangeRequired: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

/** `Page<StaffUser>`: paginação por cursor existente (TRV-08). */
export const staffUserPageResponseSchema = z.strictObject({
  items: z.array(staffUserResponseSchema).max(100),
  nextCursor: z.string().nullable(),
});

/** Cadastro: a senha provisória aparece só nesta resposta, uma única vez. */
export const createdUserResponseSchema = z.strictObject({
  user: staffUserResponseSchema,
  temporaryPassword: z.string().length(20),
});
