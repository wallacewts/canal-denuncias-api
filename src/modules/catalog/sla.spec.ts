import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { computeDeadlines } from './sla.js';

const settings = { triageHours: 72, investigationDays: 30, replyDeadlineDays: 15 } as const;
const H = 3_600_000;
const D = 24 * H;
const at = (iso: string) => new Date(iso);

/** Cálculo dos prazos (CAT-04, research R8, D23): tempo corrido, intervalos fixos em UTC, sem estado. */
describe('computeDeadlines', () => {
  const since = at('2026-11-28T10:00:00.000Z');

  it.each([ReportStatus.RECEIVED, ReportStatus.IN_TRIAGE])(
    '%s: since mais triageHours; sem prazo do denunciante',
    (status) => {
      expect(computeDeadlines({ status, since, settings })).toEqual({
        dueAt: new Date(since.getTime() + 72 * H),
        reporterReplyDueAt: null,
      });
    },
  );

  it('UNDER_INVESTIGATION: since mais investigationDays × 24 h', () => {
    expect(computeDeadlines({ status: ReportStatus.UNDER_INVESTIGATION, since, settings })).toEqual({
      dueAt: new Date(since.getTime() + 30 * D),
      reporterReplyDueAt: null,
    });
  });

  it('AWAITING_REPORTER: prazo da equipe suspenso e prazo do denunciante ativo (D23)', () => {
    expect(computeDeadlines({ status: ReportStatus.AWAITING_REPORTER, since, settings })).toEqual({
      dueAt: null,
      reporterReplyDueAt: new Date(since.getTime() + 15 * D),
    });
  });

  it('retomada: ao sair de AWAITING_REPORTER em r, o prazo da equipe recomeça de r com o SLA do novo status', () => {
    const resumedAt = at('2026-12-20T08:30:00.000Z');
    expect(computeDeadlines({ status: ReportStatus.UNDER_INVESTIGATION, since: resumedAt, settings })).toEqual({
      dueAt: new Date(resumedAt.getTime() + 30 * D),
      reporterReplyDueAt: null,
    });
  });

  it.each([ReportStatus.CONCLUDED, ReportStatus.INVALID, ReportStatus.ARCHIVED])(
    '%s: os dois prazos nulos',
    (status) => {
      expect(computeDeadlines({ status, since, settings })).toEqual({ dueAt: null, reporterReplyDueAt: null });
    },
  );

  it('todo status do enum tem regra (nenhum cai num padrão silencioso)', () => {
    for (const status of Object.values(ReportStatus)) {
      expect(() => computeDeadlines({ status, since, settings }), status).not.toThrow();
    }
    expect(() => computeDeadlines({ status: 'XQZ' as ReportStatus, since, settings })).toThrow();
  });

  it('fim de mês e horário de verão: intervalos fixos, sem aritmética de calendário local', () => {
    const endOfMonth = at('2026-01-31T23:00:00.000Z');
    expect(computeDeadlines({ status: ReportStatus.UNDER_INVESTIGATION, since: endOfMonth, settings }).dueAt).toEqual(
      at('2026-03-02T23:00:00.000Z'),
    );
    // Véspera da mudança de horário nos EUA (8/3/2026): continua 72 h exatas.
    const dst = at('2026-03-07T12:00:00.000Z');
    expect(computeDeadlines({ status: ReportStatus.RECEIVED, since: dst, settings }).dueAt).toEqual(
      at('2026-03-10T12:00:00.000Z'),
    );
  });

  it('não altera a data de entrada', () => {
    const input = at('2026-11-28T10:00:00.000Z');
    computeDeadlines({ status: ReportStatus.RECEIVED, since: input, settings });
    expect(input.toISOString()).toBe('2026-11-28T10:00:00.000Z');
  });
});
