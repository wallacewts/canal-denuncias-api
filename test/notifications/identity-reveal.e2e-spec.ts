import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Role } from '../../src/common/enums/role.enum.js';
import { DOMAIN_EVENTS, publishDomainEvent } from '../../src/common/events/domain-events.js';
import { blockReport, createBareReport } from '../support/factories.js';
import type { CaseApp } from '../case-management/support.js';
import { createNotificationsApp, drain, expectNoReportData, mailsTo, person, waitForMails } from './support.js';

/**
 * Avisos da revelação de identidade (FR-014, D111): o serviço da revelação (feature 014) publica os eventos; aqui eles são
 * emitidos direto, como a 014 fará depois do commit.
 */
describe('avisos da revelação de identidade (e2e)', () => {
  let t: CaseApp;

  beforeAll(async () => {
    t = await createNotificationsApp();
  });

  afterAll(() => t?.close());

  it('pedido: DPOs ativos sem bloqueio, menos quem pediu; decisão: quem pediu, sem o resultado', async () => {
    const requester = await person(t, [Role.DPO, Role.COMPLIANCE_MANAGER]);
    const dpo = await person(t, [Role.DPO]);
    const dpoBlocked = await person(t, [Role.DPO]);
    const dpoDisabled = await person(t, [Role.DPO], 'DISABLED');
    const decider = await person(t, [Role.DPO]);
    const { id: reportId } = await createBareReport(t.ds, { status: 'UNDER_INVESTIGATION' });
    await blockReport(t.ds, reportId, dpoBlocked.id);
    const requestId = randomUUID();
    const events = t.app.get(EventEmitter2);

    publishDomainEvent(events, DOMAIN_EVENTS.identityRevealRequested, {
      reportId,
      requestId,
      requestedById: requester.id,
    });
    const [mail] = await waitForMails(t, dpo);
    expect(mail.subject).toBe('Canal de Denúncias: pedido de revelação de identidade');
    expectNoReportData(mail, [reportId, requestId]);
    await drain(t);
    for (const who of [requester, dpoBlocked, dpoDisabled]) expect(mailsTo(t, who)).toHaveLength(0);

    publishDomainEvent(events, DOMAIN_EVENTS.identityRevealDecided, {
      reportId,
      requestId,
      requestedById: requester.id,
      decidedById: decider.id,
    });
    const [decided] = await waitForMails(t, requester);
    expect(decided.subject).toBe('Canal de Denúncias: decisão sobre pedido de revelação');
    expect(decided.text).not.toMatch(/aprovad|recusad|negad/i);
    await drain(t);
    expect(mailsTo(t, decider)).toHaveLength(1); // só o aviso do pedido, nenhum da própria decisão
  });
});
