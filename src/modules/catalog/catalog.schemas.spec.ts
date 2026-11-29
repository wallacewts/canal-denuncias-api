import {
  categoryIdParam,
  createCategorySchema,
  settingKeyParam,
  updateCategorySchema,
  updateSettingSchema,
} from './catalog.schemas.js';

const messages = (result: { success: boolean; error?: { issues: Array<{ message: string }> } }) =>
  JSON.stringify(result.error?.issues.map((i) => i.message) ?? []);

describe('Entrada do catálogo (CAT-02, CAT-03)', () => {
  it('criação: código no formato, nome, descrição opcional e ordem', () => {
    expect(createCategorySchema.safeParse({ code: 'NOVA_CAT', name: 'Nova', sortOrder: 4 }).success).toBe(true);
    expect(
      createCategorySchema.safeParse({ code: 'NOVA_CAT', name: 'Nova', description: 'Texto', sortOrder: 0 }).success,
    ).toBe(true);
  });

  it.each([
    ['código minúsculo', { code: 'nova', name: 'N', sortOrder: 1 }],
    ['código com hífen', { code: 'XQZ-1', name: 'N', sortOrder: 1 }],
    ['código longo', { code: 'A'.repeat(41), name: 'N', sortOrder: 1 }],
    ['código de 1 caractere', { code: 'A', name: 'N', sortOrder: 1 }],
    ['nome vazio', { code: 'NOVA', name: '   ', sortOrder: 1 }],
    ['nome longo', { code: 'NOVA', name: 'n'.repeat(81), sortOrder: 1 }],
    ['descrição longa', { code: 'NOVA', name: 'N', description: 'd'.repeat(501), sortOrder: 1 }],
    ['ordem negativa', { code: 'NOVA', name: 'N', sortOrder: -1 }],
    ['ordem decimal', { code: 'NOVA', name: 'N', sortOrder: 1.5 }],
    ['sem ordem', { code: 'NOVA', name: 'N' }],
    ['campo extra', { code: 'NOVA', name: 'N', sortOrder: 1, active: false }],
  ])('criação recusa %s, sem ecoar o valor', (_label, body) => {
    const result = createCategorySchema.safeParse(body);
    expect(result.success).toBe(false);
    expect(messages(result)).not.toContain('XQZ');
  });

  it('edição: ao menos um campo; descrição aceita null; code recusado', () => {
    expect(updateCategorySchema.safeParse({ active: false }).success).toBe(true);
    expect(updateCategorySchema.safeParse({ description: null }).success).toBe(true);
    expect(updateCategorySchema.safeParse({ name: 'X', sortOrder: 2 }).success).toBe(true);
    expect(updateCategorySchema.safeParse({}).success).toBe(false);
    expect(updateCategorySchema.safeParse({ code: 'OUTRO' }).success).toBe(false);
    expect(updateCategorySchema.safeParse({ name: 'X', code: 'OUTRO' }).success).toBe(false);
  });

  it('parâmetros de caminho: id UUID; chave só no formato (o catálogo decide o 404)', () => {
    expect(categoryIdParam.safeParse('XQZ').success).toBe(false);
    expect(settingKeyParam.safeParse('sla.triageHours').success).toBe(true);
    expect(settingKeyParam.safeParse('chave.que.nao.existe').success).toBe(true);
    expect(settingKeyParam.safeParse('com espaço').success).toBe(false);
    expect(settingKeyParam.safeParse('a'.repeat(81)).success).toBe(false);
  });

  it('alteração de parâmetro: só { value } numérico', () => {
    expect(updateSettingSchema.safeParse({ value: 48 }).success).toBe(true);
    expect(updateSettingSchema.safeParse({ value: 'XQZ' }).success).toBe(false);
    expect(updateSettingSchema.safeParse({ value: 1.5 }).success).toBe(false);
    expect(updateSettingSchema.safeParse({ value: 48, extra: 1 }).success).toBe(false);
    expect(updateSettingSchema.safeParse({}).success).toBe(false);
  });
});

describe('Código da categoria (feature 017, TRV-13)', () => {
  it('1 caractere: too_small (mínimo coerente com a regex); 2 caracteres aceitos', () => {
    const one = createCategorySchema.safeParse({ code: 'A', name: 'N', sortOrder: 1 });
    expect(one.error?.issues.map((i) => i.code)).toContain('too_small');
    expect(createCategorySchema.safeParse({ code: 'AB', name: 'N', sortOrder: 1 }).success).toBe(true);
  });
});
