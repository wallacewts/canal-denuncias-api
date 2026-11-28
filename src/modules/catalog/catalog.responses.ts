import { z } from 'zod';
import { SETTING_KEYS } from './settings-catalog.js';

/** Respostas do catálogo (contracts/catalog-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

/** Item da lista pública: exatamente o que o portal valida (`toCategories`); `description` sempre presente. */
export const publicCategoryResponseSchema = z.strictObject({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(80),
  description: z.string().max(500).nullable(),
});
export const publicCategoryListResponseSchema = z.array(publicCategoryResponseSchema);
export type PublicCategoryView = z.infer<typeof publicCategoryResponseSchema>;

export const categoryResponseSchema = z.strictObject({
  id: z.uuid(),
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(80),
  description: z.string().max(500).nullable(),
  active: z.boolean(),
  sortOrder: z.int().min(0),
});
export const categoryListResponseSchema = z.array(categoryResponseSchema);
export type CategoryView = z.infer<typeof categoryResponseSchema>;

/** Item da lista para os filtros da equipe (CAT-05): sem campos de gestão (ordem, descrição). */
export const reportCategoryResponseSchema = categoryResponseSchema.pick({
  id: true,
  code: true,
  name: true,
  active: true,
});
export const reportCategoryListResponseSchema = z.array(reportCategoryResponseSchema);
export type ReportCategoryView = z.infer<typeof reportCategoryResponseSchema>;

export const settingResponseSchema = z.strictObject({
  key: z.enum(SETTING_KEYS),
  value: z.int(),
  unit: z.enum(['HOURS', 'DAYS', 'MINUTES', 'COUNT']),
  min: z.int(),
  max: z.int(),
  editable: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export const settingListResponseSchema = z.array(settingResponseSchema);
export type SettingView = z.infer<typeof settingResponseSchema>;
