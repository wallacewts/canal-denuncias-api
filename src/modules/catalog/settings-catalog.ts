import { z } from 'zod';

/**
 * Catálogo fechado dos parâmetros do sistema (CAT-03, research R2, D65): unidade, limites e quem edita cada chave.
 * `edit` é o método da `SettingsPolicy` que permite alterar (`sla` = `settings.sla`, do ADMIN; `retention` =
 * `retention.manage`, do DPO). Chave nova só aqui (e com CHECK no banco quando decidir expurgo). A API nunca cria chave.
 */
export type SettingUnit = 'HOURS' | 'DAYS' | 'MINUTES' | 'COUNT';

export interface SettingDefinition {
  readonly unit: SettingUnit;
  readonly min: number;
  readonly max: number;
  readonly edit: 'sla' | 'retention';
}

export const SETTINGS_CATALOG = {
  'sla.triageHours': { unit: 'HOURS', min: 1, max: 720, edit: 'sla' },
  'sla.investigationDays': { unit: 'DAYS', min: 1, max: 365, edit: 'sla' },
  'reporter.replyDeadlineDays': { unit: 'DAYS', min: 1, max: 180, edit: 'sla' },
  'identityReveal.windowMinutes': { unit: 'MINUTES', min: 5, max: 1440, edit: 'sla' },
  'retention.invalidDays': { unit: 'DAYS', min: 30, max: 3650, edit: 'retention' },
  'retention.unsubstantiatedDays': { unit: 'DAYS', min: 30, max: 3650, edit: 'retention' },
  'retention.substantiatedDays': { unit: 'DAYS', min: 30, max: 3650, edit: 'retention' },
  // Quantidade de anexos do denunciante por denúncia (feature 013, D97).
  'attachments.reporterMaxFiles': { unit: 'COUNT', min: 1, max: 20, edit: 'sla' },
} as const satisfies Record<string, SettingDefinition>;

export type SettingKey = keyof typeof SETTINGS_CATALOG;

export const SETTING_KEYS = Object.keys(SETTINGS_CATALOG) as [SettingKey, ...SettingKey[]];

/** Todos os parâmetros, já validados. */
export type SettingsSnapshot = Readonly<Record<SettingKey, number>>;

/** O recorte que o cálculo do SLA usa (CAT-04). */
export interface SlaSettings {
  readonly triageHours: number;
  readonly investigationDays: number;
  readonly replyDeadlineDays: number;
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS_CATALOG, key);
}

/** Valor inteiro dentro dos limites da chave. Mensagens fixas, sem o valor recebido. */
export function settingValueSchema(key: SettingKey) {
  const { min, max } = SETTINGS_CATALOG[key];
  return z.int({ error: 'Valor inteiro obrigatório' }).min(min, 'Abaixo do mínimo').max(max, 'Acima do máximo');
}

export function slaSettings(snapshot: SettingsSnapshot): SlaSettings {
  return {
    triageHours: snapshot['sla.triageHours'],
    investigationDays: snapshot['sla.investigationDays'],
    replyDeadlineDays: snapshot['reporter.replyDeadlineDays'],
  };
}
