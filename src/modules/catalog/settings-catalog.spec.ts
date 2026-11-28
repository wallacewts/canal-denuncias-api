import {
  SETTINGS_CATALOG,
  SETTING_KEYS,
  isSettingKey,
  settingValueSchema,
  slaSettings,
  type SettingsSnapshot,
} from './settings-catalog.js';

/** Valores padrão da migration `SeedCatalog`, copiados à mão (o catálogo precisa aceitá-los). */
const SEED: Record<string, number> = {
  'sla.triageHours': 72,
  'sla.investigationDays': 30,
  'reporter.replyDeadlineDays': 30,
  'identityReveal.windowMinutes': 30,
  'retention.invalidDays': 180,
  'retention.unsubstantiatedDays': 365,
  'retention.substantiatedDays': 1825,
  // Migration `AttachmentsIntake` (feature 013, D97).
  'attachments.reporterMaxFiles': 5,
};

describe('Catálogo de parâmetros (CAT-03, research R2, D65)', () => {
  it('tem exatamente as 8 chaves, com unidade, limites e quem edita', () => {
    expect(SETTINGS_CATALOG).toEqual({
      'sla.triageHours': { unit: 'HOURS', min: 1, max: 720, edit: 'sla' },
      'sla.investigationDays': { unit: 'DAYS', min: 1, max: 365, edit: 'sla' },
      'reporter.replyDeadlineDays': { unit: 'DAYS', min: 1, max: 180, edit: 'sla' },
      'identityReveal.windowMinutes': { unit: 'MINUTES', min: 5, max: 1440, edit: 'sla' },
      'retention.invalidDays': { unit: 'DAYS', min: 30, max: 3650, edit: 'retention' },
      'retention.unsubstantiatedDays': { unit: 'DAYS', min: 30, max: 3650, edit: 'retention' },
      'retention.substantiatedDays': { unit: 'DAYS', min: 30, max: 3650, edit: 'retention' },
      'attachments.reporterMaxFiles': { unit: 'COUNT', min: 1, max: 20, edit: 'sla' },
    });
    expect([...SETTING_KEYS].sort()).toEqual(Object.keys(SEED).sort());
  });

  it('os padrões da SeedCatalog cabem nos limites', () => {
    for (const [key, value] of Object.entries(SEED)) {
      expect(isSettingKey(key), key).toBe(true);
      expect(settingValueSchema(key as never).safeParse(value).success, key).toBe(true);
    }
  });

  it('isSettingKey recusa chave fora do catálogo', () => {
    for (const key of ['XQZ', 'sla', 'sla.triagehours', 'retention.', '__proto__', 'constructor']) {
      expect(isSettingKey(key), key).toBe(false);
    }
  });

  it.each(['XQZ', '72', 1.5, null, true, 0, 721, -1, Number.NaN])(
    'sla.triageHours recusa %j sem ecoar o valor',
    (value) => {
      const result = settingValueSchema('sla.triageHours').safeParse(value);
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues.map((i) => i.message))).not.toContain(String(value));
    },
  );

  it('retenção: 30 e 3650 aceitos; 29 e 3651 recusados', () => {
    const schema = settingValueSchema('retention.substantiatedDays');
    expect(schema.safeParse(30).success).toBe(true);
    expect(schema.safeParse(3650).success).toBe(true);
    expect(schema.safeParse(29).success).toBe(false);
    expect(schema.safeParse(3651).success).toBe(false);
  });

  it('slaSettings recorta do snapshot o que o cálculo do SLA usa', () => {
    expect(slaSettings(SEED as SettingsSnapshot)).toEqual({
      triageHours: 72,
      investigationDays: 30,
      replyDeadlineDays: 30,
    });
  });
});
