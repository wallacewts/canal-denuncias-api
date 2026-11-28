import type { OnApplicationShutdown } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { deliveryErrorCode, MailDeliveryError, type MailTransport, type OutgoingMail } from './mail-transport.js';

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  user?: string;
  password?: string;
  from: string;
}

interface SmtpClient {
  sendMail(message: object): Promise<unknown>;
  close(): void;
}

type ClientFactory = (options: object) => SmtpClient;

/**
 * Envio pelo `nodemailer` (D108). Sem acesso a arquivo ou URL (nada é anexado nem buscado), tempos limitados e sem log
 * do pacote. Toda falha vira `MailDeliveryError` com só o código: endereço, assunto e corpo nunca saem daqui.
 */
export class SmtpMailTransport implements MailTransport, OnApplicationShutdown {
  private readonly client: SmtpClient;

  constructor(
    private readonly settings: SmtpSettings,
    factory: ClientFactory = nodemailer.createTransport as unknown as ClientFactory,
  ) {
    this.client = factory({
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      requireTLS: settings.requireTLS,
      ...(settings.user ? { auth: { user: settings.user, pass: settings.password } } : {}),
      disableFileAccess: true,
      disableUrlAccess: true,
      logger: false,
      debug: false,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(mail: OutgoingMail): Promise<void> {
    try {
      await this.client.sendMail({ from: this.settings.from, to: mail.to, subject: mail.subject, text: mail.text });
    } catch (error) {
      throw new MailDeliveryError(deliveryErrorCode(error));
    }
  }

  onApplicationShutdown(): void {
    this.client.close();
  }
}
