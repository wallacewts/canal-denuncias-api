/** Porta do envio de e-mail (feature 015, D108): SMTP em produção e desenvolvimento, memória nos testes. */
export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
}

export interface MailTransport {
  send(mail: OutgoingMail): Promise<void>;
}

/**
 * Falha de entrega só com o código (`ECONNECTION`, `EAUTH`, `EENVELOPE`... ou `UNKNOWN`). A mensagem é fixa: o erro do
 * servidor costuma citar o endereço, e este erro vai para o log e para o `failedReason` do job no Redis.
 */
export class MailDeliveryError extends Error {
  override readonly name = 'MailDeliveryError';

  constructor(readonly code: string) {
    super(`Falha na entrega do e-mail (${code})`);
  }
}

/** Código do erro do transporte, só se tiver o formato esperado (maiúsculas e `_`). */
export function deliveryErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,31}$/.test(code) ? code : 'UNKNOWN';
}
