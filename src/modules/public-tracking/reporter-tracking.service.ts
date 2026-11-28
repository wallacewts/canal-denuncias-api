import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { toReporterDate } from '../../common/time/reporter-date.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { ReportStatusHistory } from '../case-management/entities/report-status-history.entity.js';
import { Report } from '../reports/entities/report.entity.js';
import { buildTimeline, publicOutcome, reporterCanReply, toPublicStatus } from './public-status.js';
import type { TrackingReport } from './tracking.schemas.js';

/**
 * Andamento da denúncia para o denunciante (PUB-03, research R7, D77). Só metadados em claro: nada é decifrado e o
 * relato não é devolvido (minimização). O `REPORTER_REPORT_VIEWED` é gravado antes da resposta: sem registro, sem
 * andamento. A guarda já recusou denúncia inexistente ou expurgada.
 */
@Injectable()
export class ReporterTrackingService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
  ) {}

  async report(reportId: string): Promise<TrackingReport> {
    const report = await this.ds
      .getRepository(Report)
      .createQueryBuilder('r')
      .innerJoin('r.category', 'c')
      .select(['r.id', 'r.status', 'r.outcome', 'r.replyDueAt', 'r.receivedAt'])
      .addSelect(['c.code', 'c.name'])
      .where('r.id = :id', { id: reportId })
      .getOneOrFail();
    const history = await this.ds.getRepository(ReportStatusHistory).find({
      select: { id: true, toStatus: true, createdAt: true },
      where: { reportId },
      order: { createdAt: 'ASC', id: 'ASC' },
    });

    const status = toPublicStatus(report.status, report.outcome);
    const timeline = buildTimeline(history);
    const response: TrackingReport = {
      status,
      outcome: publicOutcome(status, report.outcome),
      replyDeadline: status === 'AWAITING_REPORTER' && report.replyDueAt ? toReporterDate(report.replyDueAt) : null,
      category: { code: report.category.code, name: report.category.name },
      receivedOn: toReporterDate(report.receivedAt),
      // Denúncia sem histórico (dado antigo ou preparado): a linha do tempo começa no recebimento.
      timeline: timeline.length ? timeline : [{ on: toReporterDate(report.receivedAt), status: 'RECEIVED' }],
      canReply: reporterCanReply(status),
    };

    await this.audit.record({
      action: AuditAction.REPORTER_REPORT_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: reportId,
      result: AuditResult.SUCCESS,
    });
    return response;
  }
}
