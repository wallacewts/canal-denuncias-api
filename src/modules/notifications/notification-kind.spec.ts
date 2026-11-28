import { NotificationKind, notificationJobId, sendNotificationPayload } from './notification-kind.js';

const USER = '0190a6e2-7c1b-7d3e-9f00-1a2b3c4d5e6f';
const EVENT = '0190a6e2-7c1b-7d3e-9f00-aaaaaaaaaaaa';

describe('payload do aviso (D111)', () => {
  it('aceita tipo, pessoa e as contagens do resumo', () => {
    expect(
      sendNotificationPayload.parse({ kind: NotificationKind.SLA_DIGEST, userId: USER, overdue: 2, dueSoon: 0 }),
    ).toEqual({ kind: 'SLA_DIGEST', userId: USER, overdue: 2, dueSoon: 0 });
  });

  it.each([
    ['e-mail no lugar do id', { kind: 'NEW_REPORT', userId: 'pessoa@empresa.com' }],
    ['campo extra com texto', { kind: 'NEW_REPORT', userId: USER, subject: 'XQZ' }],
    ['tipo desconhecido', { kind: 'OTHER', userId: USER }],
    ['contagem negativa', { kind: 'SLA_DIGEST', userId: USER, overdue: -1, dueSoon: 0 }],
    ['contagem fracionária', { kind: 'SLA_DIGEST', userId: USER, overdue: 1.5, dueSoon: 0 }],
  ])('recusa %s', (_caso, data) => {
    expect(sendNotificationPayload.safeParse(data).success).toBe(false);
  });

  it('jobId por tipo, evento e pessoa, sem ":"', () => {
    const id = notificationJobId(NotificationKind.REPORT_ASSIGNED, EVENT, USER);
    expect(id).toBe(`notify.REPORT_ASSIGNED.${EVENT}.${USER}`);
    expect(id).not.toContain(':');
  });
});
