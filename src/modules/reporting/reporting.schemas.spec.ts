import { monthlyQuerySchema, periodQuerySchema } from './reporting.schemas.js';

describe('entradas dos indicadores (D125)', () => {
  it('período: datas juntas, from <= to, até 366 dias; ausentes ficam para o padrão', () => {
    expect(periodQuerySchema.parse({})).toEqual({});
    expect(periodQuerySchema.parse({ from: '2026-11-01', to: '2026-11-29' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-29',
    });
    expect(periodQuerySchema.parse({ from: '2028-01-01', to: '2028-12-31' })).toMatchObject({ to: '2028-12-31' });
    for (const query of [
      { from: '2026-11-01' },
      { to: '2026-11-01' },
      { from: '2026-11-30', to: '2026-11-29' },
      { from: '2026-01-01', to: '2027-01-02' },
      { from: '2026-02-30', to: '2026-03-01' },
      { from: 'XQZ', to: '2026-11-29' },
      { from: '2026-11-01T00:00:00Z', to: '2026-11-29' },
      { from: '2026-11-01', to: '2026-11-29', extra: 'XQZ' },
    ]) {
      const result = periodQuerySchema.safeParse(query);
      expect(result.success, JSON.stringify(query)).toBe(false);
      expect(JSON.stringify(result.error?.issues)).not.toContain('XQZ');
    }
  });

  it('série: months de 1 a 24, padrão 12', () => {
    expect(monthlyQuerySchema.parse({})).toEqual({ months: 12 });
    expect(monthlyQuerySchema.parse({ months: '24' })).toEqual({ months: 24 });
    for (const query of [{ months: '0' }, { months: '25' }, { months: '1.5' }, { months: 'XQZ' }, { other: '1' }]) {
      const result = monthlyQuerySchema.safeParse(query);
      expect(result.success, JSON.stringify(query)).toBe(false);
      expect(JSON.stringify(result.error?.issues)).not.toContain('XQZ');
    }
  });
});
