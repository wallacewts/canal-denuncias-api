import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { DataSource } from 'typeorm';
import type { Role } from '../../common/enums/role.enum.js';
import { toReporterDate } from '../../common/time/reporter-date.js';
import { addValidatedJob } from '../../infra/queue/job-payload.schema.js';
import { QUEUES } from '../../infra/queue/queue.module.js';
import { scopePredicateSql } from '../access-control/report-scope.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import {
  NOTIFICATION_JOBS,
  NotificationKind,
  notificationJobId,
  sendNotificationPayload,
} from './notification-kind.js';

const DAY_MS = 86_400_000;

/**
 * Resumo diário de prazos (NOT-03, D112). Para cada pessoa ativa Analista ou Gestora, conta pelo escopo de
 * `reports.treat` no `WHERE` (Gestora: todas; Analista: as atribuídas; bloqueio ativo exclui) as denúncias vencidas e as
 * que vencem nas próximas 24 h. Só `due_at` não nulo: o CHECK da feature 011 o restringe aos status com prazo correndo
 * (aguardando o denunciante fica fora, D23). Zero nas duas: sem e-mail. Um job por pessoa e dia (São Paulo).
 */
@Injectable()
export class SlaDigestService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectQueue(QUEUES.notifications) private readonly queue: Queue,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async run(now: Date = this.clock.now()): Promise<{ enqueued: number }> {
    const people = (await this.ds.query(
      `SELECT u.id::text AS id, array_agg(ur.role::text ORDER BY ur.role) AS roles
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
        WHERE u.status = 'ACTIVE'
          AND EXISTS (SELECT 1 FROM user_roles t
                       WHERE t.user_id = u.id AND t.role IN ('ANALYST', 'COMPLIANCE_MANAGER'))
        GROUP BY u.id
        ORDER BY u.id`,
    )) as Array<{ id: string; roles: Role[] }>;

    const day = toReporterDate(now);
    let enqueued = 0;
    for (const person of people) {
      const { overdue, dueSoon } = await this.countFor(person, now);
      if (overdue === 0 && dueSoon === 0) continue;
      await addValidatedJob(
        this.queue,
        NOTIFICATION_JOBS.send,
        sendNotificationPayload,
        { kind: NotificationKind.SLA_DIGEST, userId: person.id, overdue, dueSoon },
        { jobId: notificationJobId(NotificationKind.SLA_DIGEST, day, person.id) },
      );
      enqueued++;
    }
    return { enqueued };
  }

  private async countFor(person: { id: string; roles: Role[] }, now: Date) {
    const scope = scopePredicateSql(person, 'reports.treat', 'r');
    const row = (await this.ds
      .createQueryBuilder()
      .select('count(*) FILTER (WHERE r.due_at < :now)::int', 'overdue')
      .addSelect('count(*) FILTER (WHERE r.due_at >= :now AND r.due_at < :soon)::int', 'dueSoon')
      .from('reports', 'r')
      .where('r.due_at IS NOT NULL')
      .andWhere(scope.sql, scope.params)
      .setParameters({ now, soon: new Date(now.getTime() + DAY_MS) })
      .getRawOne()) as { overdue: number; dueSoon: number };
    return row;
  }
}
