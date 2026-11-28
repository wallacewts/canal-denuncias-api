import { Logger } from '@nestjs/common';
import type { EventEmitter2 } from '@nestjs/event-emitter';

/**
 * Catálogo único dos eventos de domínio (feature 015, D109). Payload só com ids: nada de texto, nome, protocolo ou
 * categoria. Quem publica depende só deste arquivo e do `EventEmitter2`, nunca do módulo que ouve.
 */
export const DOMAIN_EVENTS = {
  reportCreated: 'report.created',
  reportAssigned: 'report.assigned',
  reporterMessageSent: 'message.reporter-sent',
  identityRevealRequested: 'identity-reveal.requested',
  identityRevealDecided: 'identity-reveal.decided',
} as const;

export interface DomainEventPayloads {
  'report.created': { reportId: string };
  'report.assigned': { reportId: string; assignmentId: string; assigneeId: string; assignedById: string };
  'message.reporter-sent': { reportId: string; messageId: string };
  'identity-reveal.requested': { reportId: string; requestId: string; requestedById: string };
  'identity-reveal.decided': { reportId: string; requestId: string; requestedById: string; decidedById: string };
}

export type DomainEventName = keyof DomainEventPayloads;

const logger = new Logger('DomainEvents');

/**
 * Publica um evento DEPOIS do commit da operação (chame fora do callback da transação). Usa `emit`, que não espera os
 * ouvintes: a operação já gravada não fica mais lenta nem falha por causa de um aviso (D110). Erro do emissor vai para o
 * log só com o nome do evento e o nome do erro.
 */
export function publishDomainEvent<N extends DomainEventName>(
  emitter: Pick<EventEmitter2, 'emit'>,
  name: N,
  payload: DomainEventPayloads[N],
): void {
  try {
    emitter.emit(name, payload);
  } catch (error) {
    logger.error({ event: name, error: errorName(error) }, 'Falha ao publicar evento de domínio');
  }
}

/** Só o nome da classe do erro: a mensagem pode carregar dados. */
export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}
