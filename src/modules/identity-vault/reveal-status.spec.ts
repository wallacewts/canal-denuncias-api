import { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import { effectiveStatus } from './reveal-status.js';

describe('Status efetivo do pedido (D103)', () => {
  const now = new Date('2026-11-28T12:00:00.000Z');
  const at = (ms: number) => new Date(now.getTime() + ms);

  it('aprovado dentro da janela continua aprovado; no fim exato ou depois, expirado', () => {
    expect(effectiveStatus(RevealStatus.APPROVED, at(1), now)).toBe(RevealStatus.APPROVED);
    expect(effectiveStatus(RevealStatus.APPROVED, at(0), now)).toBe(RevealStatus.EXPIRED);
    expect(effectiveStatus(RevealStatus.APPROVED, at(-60_000), now)).toBe(RevealStatus.EXPIRED);
  });

  it.each([RevealStatus.PENDING, RevealStatus.REJECTED, RevealStatus.EXPIRED])('%s não muda', (status) => {
    expect(effectiveStatus(status, null, now)).toBe(status);
    expect(effectiveStatus(status, at(-1), now)).toBe(status);
  });
});
