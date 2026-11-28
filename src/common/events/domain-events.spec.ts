import { Logger } from '@nestjs/common';
import { DOMAIN_EVENTS, publishDomainEvent } from './domain-events.js';

const REPORT = '0190a6e2-7c1b-7d3e-9f00-1a2b3c4d5e6f';

describe('eventos de domínio (D109)', () => {
  it('catálogo com nomes únicos e estáveis', () => {
    expect(DOMAIN_EVENTS).toEqual({
      reportCreated: 'report.created',
      reportAssigned: 'report.assigned',
      reporterMessageSent: 'message.reporter-sent',
      identityRevealRequested: 'identity-reveal.requested',
      identityRevealDecided: 'identity-reveal.decided',
    });
  });

  it('publica com emit, sem esperar os ouvintes', () => {
    const emit = vi.fn(() => true);
    publishDomainEvent({ emit } as never, DOMAIN_EVENTS.reportCreated, { reportId: REPORT });
    expect(emit).toHaveBeenCalledWith('report.created', { reportId: REPORT });
  });

  it('nunca lança: erro do emissor vai para o log sem os dados do evento', () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const emit = vi.fn(() => {
      throw new Error(`falhou com ${REPORT} XQZ`);
    });
    expect(() =>
      publishDomainEvent({ emit } as never, DOMAIN_EVENTS.reportCreated, { reportId: REPORT }),
    ).not.toThrow();
    expect(error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(error.mock.calls[0]);
    expect(logged).toContain('report.created');
    expect(logged).not.toContain(REPORT);
    expect(logged).not.toContain('XQZ');
    error.mockRestore();
  });
});
