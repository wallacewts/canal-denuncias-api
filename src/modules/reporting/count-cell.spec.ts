import { countCell, SUPPRESSED, suppressedMedian } from './count-cell.js';

describe('supressão de contagens pequenas (REPT-01, D126)', () => {
  it('0 e a partir de 3 saem como número; 1 e 2 como "<3"', () => {
    expect(countCell(0)).toBe(0);
    expect(countCell(1)).toBe(SUPPRESSED);
    expect(countCell(2)).toBe('<3');
    expect(countCell(3)).toBe(3);
    expect(countCell(1_000_000)).toBe(1_000_000);
  });

  it('mediana só com amostra de pelo menos 3, em segundos inteiros', () => {
    expect(suppressedMedian(null, 0)).toEqual({ medianSeconds: null, sample: 0 });
    expect(suppressedMedian(3600, 2)).toEqual({ medianSeconds: null, sample: '<3' });
    expect(suppressedMedian(9000.4, 4)).toEqual({ medianSeconds: 9000, sample: 4 });
    expect(suppressedMedian(9000.5, 3)).toEqual({ medianSeconds: 9001, sample: 3 });
  });
});
