import type { EntityManager } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import type { ActorType } from '../../common/enums/actor-type.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import type { AuditService } from '../audit/audit.service.js';
import { Message } from './entities/message.entity.js';

export const REPORT_CLOSED_MESSAGE = 'A denúncia está encerrada e não aceita novas mensagens.';

/** Recusa única de denúncia encerrada, para o denunciante e para a equipe (D88). */
export function reportClosed(): DomainConflictError {
  return new DomainConflictError('REPORT_CLOSED', REPORT_CLOSED_MESSAGE);
}

/** Grava a mensagem já cifrada e o `MESSAGE_SENT` na transação de quem chama (ator da trilha pelo contexto, D46). */
export async function insertMessage(
  manager: EntityManager,
  audit: AuditService,
  input: {
    id: string;
    reportId: string;
    authorType: ActorType;
    authorUserId: string | null;
    bodyEnc: Buffer;
    createdAt: Date;
  },
): Promise<void> {
  await manager.insert(Message, {
    id: input.id,
    reportId: input.reportId,
    authorType: input.authorType,
    authorUserId: input.authorUserId,
    bodyEnc: input.bodyEnc,
    createdAt: input.createdAt,
  });
  await audit.record(
    {
      action: AuditAction.MESSAGE_SENT,
      resourceType: AuditResourceType.MESSAGE,
      resourceId: input.id,
      result: AuditResult.SUCCESS,
      metadata: { reportId: input.reportId },
    },
    manager,
  );
}
