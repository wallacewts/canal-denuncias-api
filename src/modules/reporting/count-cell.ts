/**
 * Supressão de contagens pequenas (REPT-01, D126): numa empresa só, um grupo de 1 ou 2 denúncias pode identificar quem
 * denunciou. Toda contagem dos indicadores passa por aqui. O zero sai como número: não há ninguém a identificar.
 */
export const SUPPRESSED = '<3';
export const MIN_VISIBLE_COUNT = 3;

export type CountCell = number | typeof SUPPRESSED;

export function countCell(count: number): CountCell {
  return count === 0 || count >= MIN_VISIBLE_COUNT ? count : SUPPRESSED;
}

export interface MedianCell {
  /** Segundos inteiros; nula quando a amostra tem menos de 3 (a mediana de 1 ou 2 valores revela uma denúncia). */
  medianSeconds: number | null;
  sample: CountCell;
}

export function suppressedMedian(medianSeconds: number | null, sample: number): MedianCell {
  const visible = sample >= MIN_VISIBLE_COUNT && medianSeconds !== null;
  return { medianSeconds: visible ? Math.round(medianSeconds) : null, sample: countCell(sample) };
}
