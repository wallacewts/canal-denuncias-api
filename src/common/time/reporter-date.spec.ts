import { REPORTER_TIME_ZONE, toReporterDate } from './reporter-date.js';

/** Datas para o denunciante no fuso fixo de São Paulo (feature 009, Q3, D69). */
describe('toReporterDate', () => {
  it('usa o fuso America/Sao_Paulo', () => {
    expect(REPORTER_TIME_ZONE).toBe('America/Sao_Paulo');
  });

  it.each([
    ['2026-11-29T01:30:00Z', '2026-11-28'], // 22h30 em São Paulo: ainda é dia 28
    ['2026-11-28T03:00:00Z', '2026-11-28'], // meia-noite em São Paulo
    ['2026-11-28T02:59:59.999Z', '2026-11-27'],
    ['2026-01-01T02:59:59Z', '2025-12-31'],
    ['2026-06-15T12:00:00Z', '2026-06-15'],
  ])('%s → %s', (instant, expected) => {
    expect(toReporterDate(new Date(instant))).toBe(expected);
  });

  it('sempre no formato AAAA-MM-DD', () => {
    expect(toReporterDate(new Date('2026-03-05T15:00:00Z'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
