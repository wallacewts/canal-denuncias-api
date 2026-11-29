import { addDays, defaultPeriod, eachDay, monthWindow, periodDays } from './reporting-period.js';

describe('período dos indicadores (D125)', () => {
  it('padrão: os últimos 30 dias até hoje no fuso de São Paulo', () => {
    // 01:30 UTC de 01/12 ainda é 30/11 em São Paulo.
    expect(defaultPeriod(new Date('2026-12-01T01:30:00Z'))).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(defaultPeriod(new Date('2026-12-01T03:30:00Z'))).toEqual({ from: '2026-11-02', to: '2026-12-01' });
  });

  it('soma de dias atravessa meses e anos bissextos', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(periodDays({ from: '2026-01-01', to: '2026-12-31' })).toBe(365);
    expect(periodDays({ from: '2026-11-29', to: '2026-11-29' })).toBe(1);
  });

  it('dias do período, inclusive', () => {
    expect(eachDay({ from: '2026-02-27', to: '2026-03-02' })).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
  });

  it('janela de meses contando o atual, na virada do ano e no fuso de São Paulo', () => {
    expect(monthWindow(new Date('2027-02-10T12:00:00Z'), 3)).toEqual({
      first: '2026-12-01',
      last: '2027-02-01',
      months: ['2026-12', '2027-01', '2027-02'],
    });
    // 02:00 UTC de 01/01 ainda é dezembro em São Paulo.
    expect(monthWindow(new Date('2027-01-01T02:00:00Z'), 1).months).toEqual(['2026-12']);
    expect(monthWindow(new Date('2026-11-29T12:00:00Z'), 24).months).toHaveLength(24);
  });
});
