import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ActorType } from '../../common/enums/actor-type.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import { toReporterDate } from '../../common/time/reporter-date.js';
import { HMAC_KEYS, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { AuditService } from '../audit/audit.service.js';
import { lockReport } from '../case-management/case-locks.js';
import { CaseTextCipher } from '../case-management/case-text-cipher.js';
import { CaseTransitions } from '../case-management/case-transitions.js';
import { newRecordId } from '../crypto/record-id.js';
import { reporterCanReply, toPublicStatus } from '../public-tracking/public-status.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { messagePublicId } from './message-public-id.js';
import { insertMessage, reportClosed } from './message-writer.js';
import type { PublicMessage } from './messages.responses.js';
import { REPORTER_MESSAGE_CAP } from './messages-policy.js';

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
    return { id: messagePublicId(this.keys, id), author: 'REPORTER', body, sentOn: toReporterDate(createdAt) };
  }
}
