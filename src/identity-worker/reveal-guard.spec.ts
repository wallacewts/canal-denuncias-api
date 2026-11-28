import { revealDenial, type RevealFactsRow } from './reveal-guard.js';

const ANA = '01936f3e-7a6b-7c8d-9e0f-00000000000a';
const DPO = '01936f3e-7a6b-7c8d-9e0f-00000000000d';

const row = (patch: Partial<RevealFactsRow> = {}): RevealFactsRow => ({
  exists: true,
  report_id: '01936f3e-7a6b-7c8d-9e0f-0000000000aa',
  status: 'APPROVED',
  requested_by_id: ANA,
  decided_by_id: DPO,
  expired: false,
  has_identity: true,
  wrapped_dek: Buffer.from('vault:v1:QQ=='),
  payload_enc: Buffer.from('x'),
  ...patch,
});

describe('Checagem própria da revelação no identity-worker (IDV-06, D104)', () => {
  it('permite só pedido aprovado, na janela, decidido por outra pessoa e pedido por quem pede', () => {
    expect(revealDenial(row(), ANA)).toBeNull();
    expect(revealDenial(row(), ANA.toUpperCase())).toBeNull();
  });

  it.each([
    ['inexistente', undefined, ANA, 'NOT_FOUND'],
    ['linha sem pedido', row({ exists: false }), ANA, 'NOT_FOUND'],
    ['outra pessoa', row(), DPO, 'NOT_REQUESTER'],
    ['pendente', row({ status: 'PENDING', decided_by_id: null }), ANA, 'NOT_APPROVED'],
    ['rejeitado', row({ status: 'REJECTED' }), ANA, 'NOT_APPROVED'],
    ['expirado gravado', row({ status: 'EXPIRED' }), ANA, 'EXPIRED'],
    ['janela vencida pelo relógio do banco', row({ expired: true }), ANA, 'EXPIRED'],
    ['decidido por quem pediu', row({ decided_by_id: ANA }), ANA, 'SAME_DECIDER'],
    ['sem decisor', row({ decided_by_id: null }), ANA, 'SAME_DECIDER'],
  ] as const)('recusa %s', (_caso, facts, requester, reason) => {
    expect(revealDenial(facts, requester)).toBe(reason);
  });
});
