import { encodeDueCursor } from '../../common/pagination/cursor-due.js';
import { legalHoldSchema, upcomingQuerySchema } from './retention.schemas.js';

const ID = '0190a6e2-7c1b-7d3e-9f00-1a2b3c4d5e6f';

describe('schemas da retenção (feature 016, D115, D116)', () => {
  it('legal hold: estado booleano e justificativa obrigatória até 2.000, não em branco', () => {
    expect(legalHoldSchema.parse({ legalHold: true, justification: 'Processo em andamento' })).toEqual({
      legalHold: true,
      justification: 'Processo em andamento',
    });
    for (const body of [
      { legalHold: true },
      { legalHold: true, justification: '' },
      { legalHold: true, justification: '   ' },
      { legalHold: true, justification: 'x'.repeat(2001) },
      { legalHold: 'true', justification: 'ok' },
      { legalHold: true, justification: 'ok', extra: 'XQZ' },
    ]) {
      const result = legalHoldSchema.safeParse(body);
      expect(result.success, JSON.stringify(body).slice(0, 60)).toBe(false);
      expect(JSON.stringify(result.error?.issues)).not.toContain('XQZ');
    }
  });

  it('próximos expurgos: days 1..365 (padrão 30), limit e cursor composto', () => {
    expect(upcomingQuerySchema.parse({})).toEqual({ days: 30, limit: 20 });
    expect(upcomingQuerySchema.parse({ days: '365', limit: '100' })).toMatchObject({ days: 365, limit: 100 });
    const after = encodeDueCursor({ due: '1764639000123456', id: ID });
    expect(upcomingQuerySchema.parse({ after }).after).toEqual({ due: '1764639000123456', id: ID });
    for (const query of [{ days: '0' }, { days: '366' }, { days: '1.5' }, { after: 'XQZ' }, { status: 'x' }]) {
      expect(upcomingQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });
});
