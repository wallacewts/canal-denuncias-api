import { z } from 'zod';
import { strictObject, text, uuid } from '../../common/validation/schemas.js';

/** Entrada das rotas do catálogo (contracts/catalog-api.md). Mensagens fixas, sem valor recebido. */

export const CATEGORY_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

const name = text({ max: 80 }).trim().min(1);
const description = text({ max: 500 }).trim();
const sortOrder = z.int().min(0).max(1_000_000);

export const categoryIdParam = uuid();

export const createCategorySchema = strictObject({
  code: text({ max: 40 }).regex(CATEGORY_CODE_PATTERN, 'Código fora do formato'),
  name,
  description: description.optional(),
  sortOrder,
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

/** Edição: nunca o código (imutável); ao menos um campo. */
export const updateCategorySchema = strictObject({
  name: name.optional(),
  description: description.nullable().optional(),
  sortOrder: sortOrder.optional(),
  active: z.boolean().optional(),
}).refine((body) => Object.keys(body).length > 0, { message: 'Informe ao menos um campo' });
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

/** Só o formato: chave fora do catálogo é 404 no serviço, não 400 aqui. */
export const settingKeyParam = text({ min: 1, max: 80 }).regex(/^[A-Za-z0-9_.]+$/, 'Chave fora do formato');

/** O valor é conferido contra os limites da chave no serviço, depois da permissão. */
export const updateSettingSchema = strictObject({ value: z.number() });
