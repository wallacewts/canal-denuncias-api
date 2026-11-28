import { MailDeliveryError, type MailTransport, type OutgoingMail } from './mail-transport.js';

/**
 * Caixa em memória (D108), só com `NODE_ENV=test` (`MAIL_TRANSPORT=memory`, recusado fora dos testes pelo schema do
 * ambiente). Os testes leem `sent` pelo token `MAIL_TRANSPORT` e simulam falhas de entrega com `failNext`.
 */
export class InMemoryMailTransport implements MailTransport {
  readonly sent: OutgoingMail[] = [];
  private failures: string[] = [];

  async send(mail: OutgoingMail): Promise<void> {
    const failure = this.failures.shift();
    if (failure) throw new MailDeliveryError(failure);
    this.sent.push({ ...mail });
  }

  failNext(times: number, code = 'ECONNECTION'): void {
    this.failures.push(...Array.from({ length: times }, () => code));
  }

  clear(): void {
    this.sent.length = 0;
    this.failures = [];
  }
}
