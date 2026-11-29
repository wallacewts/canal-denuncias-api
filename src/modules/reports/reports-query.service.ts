import { Inject, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, SelectQueryBuilder } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import type { Priority } from '../../common/enums/priority.enum.js';
import type { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import type { ReportStatus } from '../../common/enums/report-status.enum.js';
import type { ReporterType } from '../../common/enums/reporter-type.enum.js';
import { paginateByDue } from '../../common/pagination/cursor-due.js';
import type { Page } from '../../common/pagination/page.schema.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { scopeReportsFor } from '../access-control/report-scope.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { allowedTransitions, staffMessageSinceInvestigationSql } from '../case-management/case-state.js';
import { ContentUnavailableError } from '../crypto/crypto.errors.js';
import { DataKeyService } from '../crypto/data-key.service.js';
import { encryptionContext } from '../crypto/encryption-context.js';
import { RecordCipher } from '../crypto/record-cipher.service.js';
import { Report } from './entities/report.entity.js';
import { ReportContentV1Schema } from './report-content.js';
import type { ReportListQuery } from './report-list.schema.js';
import { REPORTS_CLOCK, type ReportsClock } from './reports-clock.js';
import type { ReportDetail, ReportSummary } from './reports.responses.js';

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
  legal_hold: boolean;
}

/** Linha do detalhe: os metadados, o encerramento e o material para abrir o relato (que nunca sai daqui em claro). */
interface DetailRow extends SummaryRow {
  has_identity: boolean;
  outcome: ReportOutcome | null;
  closed_at: Date | null;
  reply_due_at: Date | null;
  retention_until: Date | null;
  reporter_message: boolean;
  wrapped_dek: Buffer | null;
  content_enc: Buffer | null;
}

/**
 * Leitura das denúncias pela equipe (REP-03, REP-04). A caixa aplica o escopo no `WHERE` antes de qualquer filtro
 * (`scopeReportsFor`, princípio IV) e nunca decifra nada.
 */
@Injectable()
export class ReportsQueryService {
  private readonly logger = new Logger(ReportsQueryService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly dataKeys: DataKeyService,
    private readonly records: RecordCipher,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  /** Caixa (R7): escopo, filtros, ordem por prazo com cursor composto (D71) e `REPORT_LIST_VIEWED`. */
  async list(user: StaffUser, query: ReportListQuery): Promise<Page<ReportSummary>> {
    const qb = this.summaryQuery(this.clock.now());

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

  /**
   * Detalhe com o relato (R9): `resolve` antes de qualquer outra consulta (404 igual fora do escopo e inexistente,
   * 410 expurgada no escopo), a operação pela política, o relato aberto com a DEK da denúncia e o `REPORT_VIEWED`
   * gravado antes de devolver: sem o registro, sem relato.
   */
  async detail(user: StaffUser, id: string): Promise<ReportDetail> {
    const facts = await this.access.resolve(user, id, 'reports.read', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'read', user, facts);

    const row = await this.summaryQuery(this.clock.now())
      .addSelect('r.has_identity', 'has_identity')
      .addSelect('r.outcome', 'outcome')
      .addSelect('r.closed_at', 'closed_at')
      .addSelect('r.reply_due_at', 'reply_due_at')
      .addSelect('r.retention_until', 'retention_until')
      // Mesma pré-condição da gravação condicionada (D89): o detalhe mostra o que a transição aceita.
      .addSelect(staffMessageSinceInvestigationSql('r'), 'reporter_message')
      .addSelect('r.wrapped_dek', 'wrapped_dek')
      .addSelect('r.content_enc', 'content_enc')
      .where('r.id = :id', { id })
      .getRawOne<DetailRow>();
    // Removida entre o `resolve` e a leitura: erro genérico, sem 404 próprio.
    if (!row?.content_enc) throw new InternalServerErrorException('Denúncia indisponível.');

    const content = await this.openContent(id, row.wrapped_dek, row.content_enc);
    await this.audit.record({
      action: AuditAction.REPORT_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: id,
      result: AuditResult.SUCCESS,
    });
    const { v: _version, ...rest } = content;
    return {
      ...toSummary(row),
      hasIdentity: row.has_identity,
      outcome: row.outcome,
      closedAt: row.closed_at ? row.closed_at.toISOString() : null,
      replyDueAt: row.reply_due_at ? row.reply_due_at.toISOString() : null,
      retentionUntil: row.retention_until ? row.retention_until.toISOString() : null,
      allowedTransitions: allowedTransitions(
        user,
        {
          id: row.id,
          status: row.status,
          outcome: row.outcome,
          priority: row.priority,
          assigned_to_id: row.assignee_id,
          assignee_name: row.assignee_name,
          due_at: row.due_at,
          reply_due_at: row.reply_due_at,
          closed_at: row.closed_at,
          retention_until: row.retention_until,
          reporter_message: row.reporter_message,
        },
        facts.blockedForUser,
      ),
      content: rest,
    };
  }

  private async openContent(id: string, wrapped: Buffer | null, sealed: Buffer) {
    try {
      return await this.dataKeys.withReportKey(wrapped?.toString('utf8'), (dek) =>
        this.records.openJson(dek, encryptionContext('reports.content_enc', id), sealed, { 1: ReportContentV1Schema }),
      );
    } catch (error) {
      if (!(error instanceof ContentUnavailableError)) throw error;
      // O expurgo legítimo já deu 410 no `resolve`: aqui é estado inconsistente. Só o id e o tipo vão para o log.
      this.logger.error({ reportId: id, err: { type: error.name } }, 'Denúncia sem chave de dados e sem expurgo');
      throw new InternalServerErrorException('Denúncia indisponível.');
    }
  }

  /** Metadados de uma denúncia (caixa e detalhe), nunca o conteúdo; `overdue` com o instante informado. */
  private summaryQuery(now: Date): SelectQueryBuilder<Report> {
    return (
      this.ds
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
        // Selo do legal hold (feature 016, D115): para todos do escopo, sem a justificativa.
        .addSelect('r.legal_hold', 'legal_hold')
        .innerJoin('r.category', 'c')
        .leftJoin('r.assignedTo', 'u')
        .setParameter('now', now)
    );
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
    legalHold: row.legal_hold,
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
