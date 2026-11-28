import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { buildTimeline, publicOutcome, reporterCanReply, toPublicStatus, type PublicStatus } from './public-status.js';

const S = ReportStatus;

describe('Status público do denunciante (feature 010, PUB-03, D77)', () => {
  it.each([
    [S.RECEIVED, null, 'RECEIVED'],
    [S.IN_TRIAGE, null, 'IN_REVIEW'],
    [S.UNDER_INVESTIGATION, null, 'IN_REVIEW'],
    [S.AWAITING_REPORTER, null, 'AWAITING_REPORTER'],
    [S.INVALID, null, 'CLOSED'],
    [S.CONCLUDED, ReportOutcome.SUBSTANTIATED, 'CONCLUDED'],
    [S.ARCHIVED, ReportOutcome.PARTIALLY_SUBSTANTIATED, 'CONCLUDED'],
    [S.ARCHIVED, null, 'CLOSED'],
  ] as const)('%s (desfecho %s) → %s', (status, outcome, expected) => {
    expect(toPublicStatus(status, outcome)).toBe(expected);
  });

  it('desfecho só em CONCLUDED', () => {
    expect(publicOutcome('CONCLUDED', ReportOutcome.UNSUBSTANTIATED)).toBe('UNSUBSTANTIATED');
    for (const status of ['RECEIVED', 'IN_REVIEW', 'AWAITING_REPORTER', 'CLOSED'] as PublicStatus[]) {
      expect(publicOutcome(status, ReportOutcome.SUBSTANTIATED)).toBeNull();
    }
    expect(publicOutcome('CONCLUDED', null)).toBeNull();
  });

  it('canReply: só enquanto a denúncia não está encerrada (regra da MSG-01)', () => {
    expect(reporterCanReply('RECEIVED')).toBe(true);
    expect(reporterCanReply('IN_REVIEW')).toBe(true);
    expect(reporterCanReply('AWAITING_REPORTER')).toBe(true);
    expect(reporterCanReply('CLOSED')).toBe(false);
    expect(reporterCanReply('CONCLUDED')).toBe(false);
  });
});

describe('Linha do tempo do denunciante (D77)', () => {
  const at = (iso: string) => new Date(iso);

  it('só datas e status público, em ordem; triagem seguida de investigação aparece uma vez', () => {
    expect(
      buildTimeline([
        { toStatus: S.RECEIVED, createdAt: at('2026-11-18T13:00:00Z') },
        { toStatus: S.IN_TRIAGE, createdAt: at('2026-11-19T13:00:00Z') },
        { toStatus: S.UNDER_INVESTIGATION, createdAt: at('2026-11-20T13:00:00Z') },
        { toStatus: S.AWAITING_REPORTER, createdAt: at('2026-11-25T13:00:00Z') },
        { toStatus: S.UNDER_INVESTIGATION, createdAt: at('2026-11-26T13:00:00Z') },
      ]),
    ).toEqual([
      { on: '2026-11-18', status: 'RECEIVED' },
      { on: '2026-11-19', status: 'IN_REVIEW' },
      { on: '2026-11-25', status: 'AWAITING_REPORTER' },
      { on: '2026-11-26', status: 'IN_REVIEW' },
    ]);
  });

  it('ARCHIVED herda o status anterior e não acrescenta entrada (depois de CONCLUDED ou de INVALID)', () => {
    const concluded = buildTimeline([
      { toStatus: S.RECEIVED, createdAt: at('2026-11-01T13:00:00Z') },
      { toStatus: S.UNDER_INVESTIGATION, createdAt: at('2026-11-02T13:00:00Z') },
      { toStatus: S.CONCLUDED, createdAt: at('2026-11-10T13:00:00Z') },
      { toStatus: S.ARCHIVED, createdAt: at('2026-11-20T13:00:00Z') },
    ]);
    expect(concluded.at(-1)).toEqual({ on: '2026-11-10', status: 'CONCLUDED' });
    expect(concluded).toHaveLength(3);
    const invalid = buildTimeline([
      { toStatus: S.RECEIVED, createdAt: at('2026-11-01T13:00:00Z') },
      { toStatus: S.IN_TRIAGE, createdAt: at('2026-11-02T13:00:00Z') },
      { toStatus: S.INVALID, createdAt: at('2026-11-03T13:00:00Z') },
      { toStatus: S.ARCHIVED, createdAt: at('2026-11-20T13:00:00Z') },
    ]);
    expect(invalid).toEqual([
      { on: '2026-11-01', status: 'RECEIVED' },
      { on: '2026-11-02', status: 'IN_REVIEW' },
      { on: '2026-11-03', status: 'CLOSED' },
    ]);
  });

  it('datas no fuso de São Paulo perto da meia-noite (01h30Z do dia 29 = dia 28)', () => {
    expect(buildTimeline([{ toStatus: S.RECEIVED, createdAt: at('2026-11-29T01:30:00Z') }])).toEqual([
      { on: '2026-11-28', status: 'RECEIVED' },
    ]);
  });
});
