import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { Role } from '../../common/enums/role.enum.js';
import {
  DOMAIN_EVENTS,
  errorName,
  type DomainEventName,
  type DomainEventPayloads,
} from '../../common/events/domain-events.js';
import { addValidatedJob } from '../../infra/queue/job-payload.schema.js';
import { QUEUES } from '../../infra/queue/queue.module.js';
import {
  NOTIFICATION_JOBS,
  NotificationKind,
  notificationJobId,
  sendNotificationPayload,
} from './notification-kind.js';
import { NotificationRecipients } from './notification-recipients.js';

/** Teto de cada enfileiramento (D110): o cliente Redis do BullMQ tenta de novo sem limite quando o Redis cai. */
export const ENQUEUE_TIMEOUT_MS = 5_000;

class EnqueueTimeoutError extends Error {
  override readonly name = 'EnqueueTimeoutError';
}

/**
 * Transforma eventos de domínio em jobs de e-mail (NOT-02, D109 a D111). Roda depois do commit de quem publicou e
 * nunca devolve erro a ele: toda falha (consulta, payload, Redis fora ou lento) vai para o log só com o nome do evento e
 * o nome do erro. Um job por pessoa, com `jobId` por evento e pessoa (repetição não duplica).
 */
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger(NotificationsListener.name);

  constructor(
    @InjectQueue(QUEUES.notifications) private readonly queue: Queue,
    private readonly recipients: NotificationRecipients,
  ) {}

  @OnEvent(DOMAIN_EVENTS.reportCreated)
  async onReportCreated(e: DomainEventPayloads['report.created']): Promise<void> {
    await this.handle(DOMAIN_EVENTS.reportCreated, async () =>
      this.enqueue(
        NotificationKind.NEW_REPORT,
        e.reportId,
        await this.recipients.withRole(Role.COMPLIANCE_MANAGER, e.reportId),
      ),
    );
  }

  @OnEvent(DOMAIN_EVENTS.reportAssigned)
  async onReportAssigned(e: DomainEventPayloads['report.assigned']): Promise<void> {
    await this.handle(DOMAIN_EVENTS.reportAssigned, async () =>
      this.enqueue(
        NotificationKind.REPORT_ASSIGNED,
        e.assignmentId,
        await this.recipients.activeUser(e.assigneeId, e.assignedById),
      ),
    );
  }

  @OnEvent(DOMAIN_EVENTS.reporterMessageSent)
  async onReporterMessage(e: DomainEventPayloads['message.reporter-sent']): Promise<void> {
    await this.handle(DOMAIN_EVENTS.reporterMessageSent, async () =>
      this.enqueue(
        NotificationKind.REPORTER_MESSAGE,
        e.messageId,
        await this.recipients.forReporterMessage(e.reportId),
      ),
    );
  }

  @OnEvent(DOMAIN_EVENTS.identityRevealRequested)
  async onRevealRequested(e: DomainEventPayloads['identity-reveal.requested']): Promise<void> {
    await this.handle(DOMAIN_EVENTS.identityRevealRequested, async () =>
      this.enqueue(
        NotificationKind.IDENTITY_REVEAL_REQUESTED,
        e.requestId,
        await this.recipients.withRole(Role.DPO, e.reportId, e.requestedById),
      ),
    );
  }

  @OnEvent(DOMAIN_EVENTS.identityRevealDecided)
  async onRevealDecided(e: DomainEventPayloads['identity-reveal.decided']): Promise<void> {
    await this.handle(DOMAIN_EVENTS.identityRevealDecided, async () =>
      this.enqueue(
        NotificationKind.IDENTITY_REVEAL_DECIDED,
        e.requestId,
        await this.recipients.activeUser(e.requestedById, e.decidedById),
      ),
    );
  }

  private async handle(event: DomainEventName, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error({ event, error: errorName(error) }, 'Falha ao enfileirar aviso por e-mail');
    }
  }

  /** Enfileira para cada pessoa; a falha de uma não impede as outras, e qualquer falha é relançada para o log. */
  private async enqueue(kind: NotificationKind, eventId: string, userIds: string[]): Promise<void> {
    const results = await Promise.allSettled(
      userIds.map((userId) =>
        withTimeout(
          addValidatedJob(
            this.queue,
            NOTIFICATION_JOBS.send,
            sendNotificationPayload,
            { kind, userId },
            { jobId: notificationJobId(kind, eventId, userId) },
          ),
          ENQUEUE_TIMEOUT_MS,
        ),
      ),
    );
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new EnqueueTimeoutError()), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
