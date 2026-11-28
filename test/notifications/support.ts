import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import type { Role } from '../../src/common/enums/role.enum.js';
import { QUEUES } from '../../src/infra/queue/queue.module.js';
import type { InMemoryMailTransport } from '../../src/modules/notifications/in-memory-mail.transport.js';
import { MAIL_TRANSPORT, type OutgoingMail } from '../../src/modules/notifications/mail-transport.js';
import { ADMIN_REPORTS, type CaseApp } from '../case-management/support.js';
import { createStaff, type Staff } from '../contract/auth/example/auth-helpers.js';
import { createMessagesApp } from '../messages/support.js';
import type { CreateTestAppOptions } from '../support/test-app.js';

export const REPORTS_URL = '/api/public/v1/reports';
export const DESCRIPTION = 'Relato de teste das notificações com o tamanho mínimo do formulário. XQZ '.repeat(2);
export const SUBMISSION = { reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: DESCRIPTION };

/**
 * App das notificações: o das mensagens (sessões reais, relógio das denúncias, limite folgado), com a caixa em memória
 * (`MAIL_TRANSPORT=memory`, forçado em `test-env.ts`) e o worker da fila no processo do teste (prefixo `test-<pid>`).
 */
export function createNotificationsApp(
  extra: Pick<CreateTestAppOptions, 'imports' | 'overrides'> = {},
): Promise<CaseApp> {
  return createMessagesApp(extra);
}

export const mailbox = (t: CaseApp): InMemoryMailTransport => t.app.get(MAIL_TRANSPORT);

/** Pessoa da equipe sem sessão (só destinatária), na situação pedida. */
export async function person(t: CaseApp, roles: Role[], status = 'ACTIVE'): Promise<Staff> {
  const staff = await createStaff(t.app, roles, { nowMs: t.clock.now() });
  if (status !== 'ACTIVE')
    await t.ds.query(`UPDATE users SET status = $2::user_status WHERE id = $1`, [staff.id, status]);
  return staff;
}

export const mailsTo = (t: CaseApp, who: { email: string }): OutgoingMail[] =>
  mailbox(t).sent.filter((m) => m.to.toLowerCase() === who.email.toLowerCase());

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera até `who` ter `count` e-mails (o envio passa pelo ouvinte e pela fila). */
export async function waitForMails(t: CaseApp, who: { email: string }, count = 1, timeoutMs = 10_000) {
  const start = Date.now();
  while (mailsTo(t, who).length < count) {
    if (Date.now() - start > timeoutMs) throw new Error(`e-mail não chegou (${mailsTo(t, who).length}/${count})`);
    await sleep(50);
  }
  return mailsTo(t, who);
}

/** Espera o ouvinte e a fila terminarem tudo (para afirmar que algo NÃO foi enviado). */
export async function drain(t: CaseApp, timeoutMs = 10_000): Promise<void> {
  const queue = t.app.get<Queue>(getQueueToken(QUEUES.notifications));
  await sleep(300);
  const start = Date.now();
  for (;;) {
    const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'prioritized');
    if (Object.values(counts).every((n) => n === 0)) break;
    if (Date.now() - start > timeoutMs) throw new Error('a fila de notificações não esvaziou');
    await sleep(50);
  }
  await sleep(100);
}

export const submitReport = (t: CaseApp, body: object = SUBMISSION) =>
  request(t.app.getHttpServer()).post(REPORTS_URL).send(body);

export const assign = (t: CaseApp, who: { cookie: string }, reportId: string, userId: string) =>
  request(t.app.getHttpServer())
    .put(`${ADMIN_REPORTS}/${reportId}/assignee`)
    .set('Cookie', who.cookie)
    .send({ userId });

export const unassign = (t: CaseApp, who: { cookie: string }, reportId: string) =>
  request(t.app.getHttpServer()).delete(`${ADMIN_REPORTS}/${reportId}/assignee`).set('Cookie', who.cookie);

/** Nada da denúncia no e-mail: protocolo, ids, marcador do relato, nome da categoria. */
export function expectNoReportData(mail: OutgoingMail, forbidden: string[] = []): void {
  const whole = `${mail.subject}\n${mail.text}`;
  expect(whole).not.toMatch(/DV-/);
  expect(whole).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  expect(whole).not.toContain('XQZ');
  for (const value of forbidden) expect(whole).not.toContain(value);
}
