import { NotificationKind } from './notification-kind.js';

export interface RenderedMail {
  subject: string;
  text: string;
}

export interface RenderInput {
  /** Raiz do backoffice (`BACKOFFICE_URL`): nunca caminho ou parâmetro de denúncia. */
  backofficeUrl: string;
  /** Só no resumo diário. */
  counts?: { overdue: number; dueSoon: number };
}

const FOOTER =
  'Este é um aviso automático do Canal de Denúncias. Por segurança, nenhum dado da denúncia é enviado por e-mail.';

const TEMPLATES: Record<Exclude<NotificationKind, NotificationKind.SLA_DIGEST>, RenderedMail> = {
  [NotificationKind.NEW_REPORT]: {
    subject: 'Canal de Denúncias: nova denúncia recebida',
    text: 'Há uma nova denúncia no canal aguardando triagem.',
  },
  [NotificationKind.REPORT_ASSIGNED]: {
    subject: 'Canal de Denúncias: denúncia atribuída a você',
    text: 'Uma denúncia foi atribuída a você.',
  },
  [NotificationKind.REPORTER_MESSAGE]: {
    subject: 'Canal de Denúncias: nova mensagem do denunciante',
    text: 'O denunciante enviou uma nova mensagem em uma denúncia que você acompanha.',
  },
  [NotificationKind.IDENTITY_REVEAL_REQUESTED]: {
    subject: 'Canal de Denúncias: pedido de revelação de identidade',
    text: 'Há um pedido de revelação de identidade aguardando decisão.',
  },
  [NotificationKind.IDENTITY_REVEAL_DECIDED]: {
    subject: 'Canal de Denúncias: decisão sobre pedido de revelação',
    text: 'Um pedido de revelação de identidade feito por você recebeu uma decisão.',
  },
};

/**
 * Modelos dos avisos (NOT-01, D111): texto puro em português, assunto fixo e o link genérico do backoffice. A entrada
 * não aceita nenhum dado da denúncia (protocolo, relato, categoria, nomes, ids): não há como um modelo vazá-los. A
 * decisão sobre revelação não diz o resultado; o resumo leva só as duas contagens.
 */
export function renderNotification(kind: NotificationKind, input: RenderInput): RenderedMail {
  const body = kind === NotificationKind.SLA_DIGEST ? digest(input) : TEMPLATES[kind];
  return {
    subject: body.subject,
    text: `Olá,\n\n${body.text}\n\nAcesse o backoffice para ver os detalhes:\n${input.backofficeUrl}\n\n${FOOTER}\n`,
  };
}

function digest(input: RenderInput): RenderedMail {
  if (!input.counts) throw new Error('O resumo diário precisa das contagens');
  const { overdue, dueSoon } = input.counts;
  return {
    subject: 'Canal de Denúncias: resumo diário de prazos',
    text:
      'Resumo dos prazos das denúncias sob a sua responsabilidade:\n\n' +
      `Denúncias vencidas: ${overdue}\n` +
      `Denúncias que vencem nas próximas 24 horas: ${dueSoon}`,
  };
}
