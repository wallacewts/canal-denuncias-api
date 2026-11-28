import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { retentionUntil, type RetentionSettings } from './retention-policy.js';

const D = 86_400_000;
const settings: RetentionSettings = { invalidDays: 30, unsubstantiatedDays: 365, substantiatedDays: 1825 };
const closedAt = new Date('2026-11-28T23:30:00.000Z');

/** Data de expurgo (RET-01, D83): pelo desfecho ou pela invalidação, contada do encerramento, dias corridos em UTC. */
describe('retentionUntil', () => {
  it('INVALID: closedAt + invalidDays', () => {
    expect(retentionUntil({ closedAt, status: ReportStatus.INVALID, outcome: null, settings })).toEqual(
      new Date(closedAt.getTime() + 30 * D),
    );
  });

  it('CONCLUDED improcedente: unsubstantiatedDays', () => {
    expect(
      retentionUntil({ closedAt, status: ReportStatus.CONCLUDED, outcome: ReportOutcome.UNSUBSTANTIATED, settings }),
    ).toEqual(new Date(closedAt.getTime() + 365 * D));
  });

  it.each([ReportOutcome.SUBSTANTIATED, ReportOutcome.PARTIALLY_SUBSTANTIATED])(
    'CONCLUDED %s: substantiatedDays',
    (outcome) => {
      expect(retentionUntil({ closedAt, status: ReportStatus.CONCLUDED, outcome, settings })).toEqual(
        new Date(closedAt.getTime() + 1825 * D),
      );
    },
  );

  it('limites do parâmetro (30 e 3.650 dias) entram como estão', () => {
    const limits = { invalidDays: 3650, unsubstantiatedDays: 30, substantiatedDays: 30 };
    expect(retentionUntil({ closedAt, status: ReportStatus.INVALID, outcome: null, settings: limits })).toEqual(
      new Date(closedAt.getTime() + 3650 * D),
    );
  });

  it('CONCLUDED sem desfecho, ou status que não encerra: erro (nunca uma data inventada)', () => {
    expect(() => retentionUntil({ closedAt, status: ReportStatus.CONCLUDED, outcome: null, settings })).toThrow();
    for (const status of [ReportStatus.RECEIVED, ReportStatus.ARCHIVED, ReportStatus.AWAITING_REPORTER]) {
      expect(() => retentionUntil({ closedAt, status, outcome: null, settings }), status).toThrow();
    }
  });
});
