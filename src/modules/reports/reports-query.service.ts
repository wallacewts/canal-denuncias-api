import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import type { Priority } from '../../common/enums/priority.enum.js';
import type { ReportStatus } from '../../common/enums/report-status.enum.js';
import type { ReporterType } from '../../common/enums/reporter-type.enum.js';
import { paginateByDue } from '../../common/pagination/cursor-due.js';
import type { Page } from '../../common/pagination/page.schema.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { scopeReportsFor } from '../access-control/report-scope.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { Report } from './entities/report.entity.js';
import type { ReportListQuery } from './report-list.schema.js';
import { REPORTS_CLOCK, type ReportsClock } from './reports-clock.js';
import type { ReportSummary } from './reports.responses.js';

/** Linha em bruto da caixa: só metadados (nunca `content_enc`, `wrapped_dek`, `access_key_hash`). */
interface SummaryRow {
  id: string;
  protocol: string;
  reporter_type: ReporterType;
  status: ReportStatus;
  priority: Priority | null;
  received_at: Date;
  due_at: Date | null;
  overdue: boolean;
  category_id: string;
  category_code: string;
  category_name: string;
  assignee_id: string | null;
  assignee_name: string | null;
}

/**
 * Leitura das denúncias pela equipe (REP-03, REP-04). A caixa aplica o escopo no `WHERE` antes de qualquer filtro
 * (`scopeReportsFor`, princípio IV) e nunca decifra nada.
 */
@Injectable()
export class ReportsQueryService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  /** Caixa (R7): escopo, filtros, ordem por prazo com cursor composto (D71) e `REPORT_LIST_VIEWED`. */
  async list(user: StaffUser, query: ReportListQuery): Promise<Page<ReportSummary>> {
    const now = this.clock.now();
    const qb = this.ds
      .getRepository(Report)
      .createQueryBuilder('r')
      .select('r.id', 'id')
      .addSelect('r.protocol', 'protocol')
      .addSelect('r.reporter_type', 'reporter_type')
      .addSelect('r.status', 'status')
      .addSelect('r.priority', 'priority')
      .addSelect('r.received_at', 'received_at')
      .addSelect('r.due_at', 'due_at')
      // O mesmo instante do filtro `overdue`: nenhum item marcado vencido fora do filtro.
      .addSelect('COALESCE(r.due_at < :now, false)', 'overdue')
      .addSelect('c.id', 'category_id')
      .addSelect('c.code', 'category_code')
      .addSelect('c.name', 'category_name')
      .addSelect('u.id', 'assignee_id')
      .addSelect('u.name', 'assignee_name')
      .innerJoin('r.category', 'c')
      .leftJoin('r.assignedTo', 'u')
      .setParameter('now', now);

    scopeReportsFor(user, qb, 'r');
    if (query.status) qb.andWhere('r.status = :status', { status: query.status });
    if (query.categoryId) qb.andWhere('r.category_id = :categoryId', { categoryId: query.categoryId });
    if (query.priority) qb.andWhere('r.priority = :priority', { priority: query.priority });
    if (query.assignedTo) {
      qb.andWhere('r.assigned_to_id = :assignedTo', {
        assignedTo: query.assignedTo === 'me' ? user.id : query.assignedTo,
      });
    }
    if (query.overdue === true) qb.andWhere('r.due_at < :now');
    if (query.overdue === false) qb.andWhere('(r.due_at IS NULL OR r.due_at >= :now)');

    const page = await paginateByDue<SummaryRow>(qb, { limit: query.limit, after: query.after }, 'r');
    const items = page.items.map(toSummary);

    await this.audit.record({
      action: AuditAction.REPORT_LIST_VIEWED,
      resourceType: AuditResourceType.REPORT,
      result: AuditResult.SUCCESS,
      metadata: { filters: auditFilters(query), count: items.length },
    });
    return { items, nextCursor: page.nextCursor };
  }
}

function toSummary(row: SummaryRow): ReportSummary {
  return {
    id: row.id,
    protocol: row.protocol,
    category: { id: row.category_id, code: row.category_code, name: row.category_name },
    reporterType: row.reporter_type,
    status: row.status,
    priority: row.priority,
    assignedTo: row.assignee_id ? { id: row.assignee_id, name: row.assignee_name ?? '' } : null,
    receivedAt: row.received_at.toISOString(),
    dueAt: row.due_at ? row.due_at.toISOString() : null,
    overdue: row.overdue,
  };
}

/** Filtros da trilha: só enums, ids e booleanos (`me` vira `assignedToMe`), nunca texto. */
function auditFilters(query: ReportListQuery): Record<string, unknown> {
  const { status, categoryId, priority, assignedTo, overdue } = query;
  return {
    ...(status && { status }),
    ...(categoryId && { categoryId }),
    ...(priority && { priority }),
    ...(assignedTo === 'me' ? { assignedToMe: true } : assignedTo ? { assignedToId: assignedTo } : {}),
    ...(overdue !== undefined && { overdue }),
  };
}
