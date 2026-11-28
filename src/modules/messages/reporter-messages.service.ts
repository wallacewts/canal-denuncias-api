import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ActorType } from '../../common/enums/actor-type.enum.js';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import { DOMAIN_EVENTS, publishDomainEvent } from '../../common/events/domain-events.js';
import { toReporterDate } from '../../common/time/reporter-date.js';
import { HMAC_KEYS, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { lockReport } from '../case-management/case-locks.js';
import { CaseTextCipher } from '../case-management/case-text-cipher.js';
import { CaseTransitions } from '../case-management/case-transitions.js';
import { newRecordId } from '../crypto/record-id.js';
import { reporterCanReply, toPublicStatus } from '../public-tracking/public-status.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { messagePublicId } from './message-public-id.js';
import { insertMessage, reportClosed } from './message-writer.js';
import type { PublicMessage, PublicMessageList } from './messages.responses.js';
import { PUBLIC_READ_CAP, REPORTER_MESSAGE_CAP } from './messages-policy.js';

export const BODY_FIELD = 'messages.body_enc';

/**
 * Mensagens do denunciante (MSG-01, MSG-02; research R1, R3, R4; D87, D88). A denúncia vem só da credencial. O texto é
 * cifrado com a DEK da denúncia antes da transação; na transação, a denúncia travada serializa o envio com as
 * transições da equipe. Nada do texto vai para log, trilha ou erro; a resposta tem só a data e um id opaco.
 */
@Injectable()
export class ReporterMessagesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly cipher: CaseTextCipher,
    private readonly transitions: CaseTransitions,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
    private readonly events: EventEmitter2,
  ) {}

  async send(reportId: string, body: string): Promise<PublicMessage> {
    const id = newRecordId();
    const bodyEnc = await this.cipher.seal(reportId, BODY_FIELD, id, body);
    const createdAt = await this.ds.transaction(async (m) => {
      const report = await lockReport(m, reportId);
      // Mesma regra do `canReply` do andamento (D77): encerrada não aceita mensagem.
      if (!reporterCanReply(toPublicStatus(report.status, report.outcome))) throw reportClosed();
      const [{ count }] = (await m.query(
        `SELECT count(*)::int AS count FROM messages WHERE report_id = $1 AND author_type = 'REPORTER'`,
        [reportId],
      )) as Array<{ count: number }>;
      if (count >= REPORTER_MESSAGE_CAP) {
        throw new DomainConflictError('MESSAGE_LIMIT_REACHED', 'Esta denúncia atingiu o limite de mensagens.');
      }
      // Lido depois da trava (L1): a ordem das mensagens acompanha a das transições.
      const now = this.clock.now();
      await insertMessage(m, this.audit, {
        id,
        reportId,
        authorType: ActorType.REPORTER,
        authorUserId: null,
        bodyEnc,
        createdAt: now,
      });
      if (report.status === ReportStatus.AWAITING_REPORTER) {
        await this.transitions.apply(m, {
          reportId,
          from: ReportStatus.AWAITING_REPORTER,
          to: ReportStatus.UNDER_INVESTIGATION,
          actor: { type: 'REPORTER' },
        });
      }
      return now;
    });
    // Depois do commit (D109, D110): o aviso à responsável (MSG-05) nunca leva o texto nem muda a resposta.
    publishDomainEvent(this.events, DOMAIN_EVENTS.reporterMessageSent, { reportId, messageId: id });
    return { id: messagePublicId(this.keys, id), author: 'REPORTER', body, sentOn: toReporterDate(createdAt) };
  }

  /**
   * Conversa inteira em ordem cronológica (D87): sem paginação, com teto (acima, erro genérico antes de decifrar). A
   * página é aberta com uma chamada ao cofre, fora da transação; na transação, as mensagens da equipe ainda não lidas
   * ficam lidas e o `MESSAGES_VIEWED` é gravado antes da resposta (D91).
   */
  async list(reportId: string): Promise<PublicMessageList> {
    const rows = (await this.ds.query(
      `SELECT id::text AS id, author_type::text AS author_type, body_enc, created_at
         FROM messages WHERE report_id = $1 ORDER BY created_at, id LIMIT $2`,
      [reportId, PUBLIC_READ_CAP + 1],
    )) as Array<{ id: string; author_type: ActorType; body_enc: Buffer; created_at: Date }>;
    if (rows.length > PUBLIC_READ_CAP) throw new InternalServerErrorException('Conversa indisponível.');
    const bodies = await this.cipher.openMany(
      reportId,
      rows.map((r) => ({ field: BODY_FIELD, recordId: r.id, sealed: r.body_enc })),
    );
    await this.ds.transaction(async (m) => {
      const [, marked] = (await m.query(
        `UPDATE messages SET read_at = now() WHERE report_id = $1 AND author_type = 'STAFF' AND read_at IS NULL`,
        [reportId],
      )) as [unknown, number];
      await this.audit.record(
        {
          action: AuditAction.MESSAGES_VIEWED,
          resourceType: AuditResourceType.REPORT,
          resourceId: reportId,
          result: AuditResult.SUCCESS,
          metadata: { count: rows.length, marked },
        },
        m,
      );
    });
    return {
      items: rows.map((r, i) => ({
        id: messagePublicId(this.keys, r.id),
        author: r.author_type === ActorType.STAFF ? 'TEAM' : 'REPORTER',
        body: bodies[i],
        sentOn: toReporterDate(r.created_at),
      })),
    };
  }
}
