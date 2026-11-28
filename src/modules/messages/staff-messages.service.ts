import { Inject, Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ActorType } from '../../common/enums/actor-type.enum.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import { lockReport } from '../case-management/case-locks.js';
import { CaseTextCipher } from '../case-management/case-text-cipher.js';
import { isOpen } from '../case-management/report-state-machine.js';
import { newRecordId } from '../crypto/record-id.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { User } from '../users/entities/user.entity.js';
import { insertMessage, reportClosed } from './message-writer.js';
import type { StaffMessage } from './messages.responses.js';
import { BODY_FIELD } from './reporter-messages.service.js';

/**
 * Mensagens da equipe (MSG-03, MSG-04; research R2, R4; D88, D91). Escrita com `reports.treat` (Gestora ou Analista
 * atribuída), leitura com `reports.read` (o DPO lê). `resolve` antes de tudo (404/410), `authorize` depois; texto cifrado
 * com a DEK da denúncia antes da transação; denúncia travada na escrita. Nada do texto vai para log, trilha ou erro.
 */
@Injectable()
export class StaffMessagesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly cipher: CaseTextCipher,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async send(user: StaffUser, reportId: string, body: string): Promise<StaffMessage> {
    const facts = await this.access.resolve(user, reportId, 'reports.treat', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'treat', user, facts);
    const id = newRecordId();
    const bodyEnc = await this.cipher.seal(reportId, BODY_FIELD, id, body);
    const createdAt = await this.ds.transaction(async (m) => {
      const report = await lockReport(m, reportId);
      if (!isOpen(report.status)) throw reportClosed();
      // Lido depois da trava (L1): conta para a exigência da D89 na ordem real das transições.
      const now = this.clock.now();
      await insertMessage(m, this.audit, {
        id,
        reportId,
        authorType: ActorType.STAFF,
        authorUserId: user.id,
        bodyEnc,
        createdAt: now,
      });
      return now;
    });
    const author = await this.ds
      .getRepository(User)
      .findOne({ where: { id: user.id }, select: { id: true, name: true } });
    return {
      id,
      author: { type: 'STAFF', user: { id: user.id, name: author?.name ?? '' } },
      body,
      createdAt: createdAt.toISOString(),
      read: false,
    };
  }
}
