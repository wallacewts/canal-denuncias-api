import { Inject, Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { QueryFailedError, type DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import { DOMAIN_EVENTS, publishDomainEvent } from '../../common/events/domain-events.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import { paginate } from '../../common/pagination/cursor.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { IdentityRevealPolicy } from '../access-control/policies/identity-reveal.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { scopePredicateSql } from '../access-control/report-scope.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { CaseTextCipher } from '../case-management/case-text-cipher.js';
import { newRecordId } from '../crypto/record-id.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { IdentityRevealRequest } from './entities/identity-reveal-request.entity.js';
import type { DecisionQueueQuery } from './identity-vault.schemas.js';
import type {
  DecisionQueuePage,
  ReportRevealRequests,
  RevealRequestForDecision,
  RevealRequestSummary,
} from './identity-vault.responses.js';
import { effectiveStatus } from './reveal-status.js';
import { toSummary } from './reveal-summary.js';

const JUSTIFICATION_FIELD = 'identity_reveal_requests.justification_enc';
const PENDING_UNIQUE = 'UQ_identity_reveal_pending';
const REPORT_REQUESTS_MAX = 100;

function isPendingConflict(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as { code?: string; constraint?: string } | undefined;
  return driver?.code === '23505' && driver.constraint === PENDING_UNIQUE;
}

const pendingConflict = () =>
  new DomainConflictError('REVEAL_REQUEST_PENDING', 'Já existe um pedido de revelação pendente para esta denúncia.');

/**
 * Pedido de revelação (IDV-02), pedidos da denúncia para quem pede e fila do DPO (IDV-03), D103 e D104. A
 * justificativa é cifrada com a DEK da denúncia antes da transação (AAD pelo id do pedido); a fila decifra uma vez
 * por denúncia e grava a leitura na trilha antes da resposta (princípio V).
 */
@Injectable()
export class RevealRequestsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly cipher: CaseTextCipher,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
    private readonly events: EventEmitter2,
  ) {}

  async create(user: StaffUser, reportId: string, justification: string): Promise<RevealRequestSummary> {
    const facts = await this.access.resolve(user, reportId, 'identity.request', { content: true });
    await this.authorization.authorize(IdentityRevealPolicy, 'request', user, facts);
    const [report] = (await this.ds.query(`SELECT has_identity FROM reports WHERE id = $1`, [reportId])) as Array<{
      has_identity: boolean;
    }>;
    if (!report?.has_identity) {
      throw new DomainConflictError('REPORT_WITHOUT_IDENTITY', 'Esta denúncia não tem identificação.');
    }
    // Pré-checagem sem trava (evita gastar o Vault); o índice único parcial decide de verdade.
    const [pending] = (await this.ds.query(
      `SELECT 1 FROM identity_reveal_requests WHERE report_id = $1 AND status = 'PENDING' LIMIT 1`,
      [reportId],
    )) as unknown[];
    if (pending) throw pendingConflict();

    const id = newRecordId();
    const justificationEnc = await this.cipher.seal(reportId, JUSTIFICATION_FIELD, id, justification);
    const createdAt = this.clock.now();
    try {
      await this.ds.transaction(async (m) => {
        await m.insert(IdentityRevealRequest, { id, reportId, requestedById: user.id, justificationEnc, createdAt });
        await this.audit.record(
          {
            action: AuditAction.IDENTITY_REVEAL_REQUESTED,
            resourceType: AuditResourceType.IDENTITY,
            resourceId: id,
            result: AuditResult.SUCCESS,
            metadata: { reportId },
          },
          m,
        );
      });
    } catch (error) {
      if (isPendingConflict(error)) throw pendingConflict();
      throw error;
    }
    // Aviso aos DPOs (NOT-02, feature 015, D109, D110): depois do commit; nunca atrasa nem derruba o pedido.
    publishDomainEvent(this.events, DOMAIN_EVENTS.identityRevealRequested, {
      reportId,
      requestId: id,
      requestedById: user.id,
    });
    return toSummary(
      { id, requestedById: user.id, status: RevealStatus.PENDING, createdAt, decidedAt: null, expiresAt: null },
      user.id,
      createdAt,
    );
  }

  async listForReport(user: StaffUser, reportId: string): Promise<ReportRevealRequests> {
    const facts = await this.access.resolve(user, reportId, 'identity.request', { content: true });
    await this.authorization.authorize(IdentityRevealPolicy, 'request', user, facts);
    const rows = await this.ds.getRepository(IdentityRevealRequest).find({
      select: { id: true, requestedById: true, status: true, createdAt: true, decidedAt: true, expiresAt: true },
      where: { reportId },
      order: { id: 'DESC' },
      take: REPORT_REQUESTS_MAX,
    });
    const now = this.clock.now();
    return { items: rows.map((r) => toSummary(r, user.id, now)) };
  }

  async listForDecision(user: StaffUser, query: DecisionQueueQuery): Promise<DecisionQueuePage> {
    const now = this.clock.now();
    const qb = this.ds
      .getRepository(IdentityRevealRequest)
      .createQueryBuilder('q')
      .innerJoin('q.report', 'rep')
      .addSelect(['rep.id', 'rep.protocol', 'rep.shreddedAt'])
      .innerJoin('rep.category', 'cat')
      .addSelect(['cat.code', 'cat.name'])
      .innerJoin('q.requestedBy', 'rb')
      .addSelect(['rb.id', 'rb.name'])
      .leftJoin('q.decidedBy', 'db')
      .addSelect(['db.id', 'db.name']);
    // Escopo do DPO (bloqueio por conflito) no WHERE da própria consulta (princípio IV, D103).
    const scope = scopePredicateSql(user, 'identity.approve', 'rep');
    qb.andWhere(scope.sql, scope.params);
    switch (query.status) {
      case RevealStatus.APPROVED:
        qb.andWhere(`q.status = 'APPROVED' AND q.expires_at > :now`, { now });
        break;
      case RevealStatus.EXPIRED:
        qb.andWhere(`(q.status = 'EXPIRED' OR (q.status = 'APPROVED' AND q.expires_at <= :now))`, { now });
        break;
      case RevealStatus.PENDING:
      case RevealStatus.REJECTED:
        qb.andWhere('q.status = :status', { status: query.status });
        break;
      default:
        break;
    }
    const page = await paginate(qb, { limit: query.limit, after: query.after });
    const justifications = await this.openJustifications(page.items);

    await this.audit.record({
      action: AuditAction.IDENTITY_REVEAL_REQUESTS_VIEWED,
      resourceType: AuditResourceType.IDENTITY,
      result: AuditResult.SUCCESS,
      metadata: { count: page.items.length, ...(query.status ? { status: query.status } : {}) },
    });

    const items: RevealRequestForDecision[] = page.items.map((q) => {
      const status = effectiveStatus(q.status, q.expiresAt, now);
      return {
        id: q.id,
        status,
        report: {
          id: q.report.id,
          protocol: q.report.protocol,
          category: { code: q.report.category.code, name: q.report.category.name },
        },
        requestedBy: { id: q.requestedBy.id, name: q.requestedBy.name },
        createdAt: q.createdAt.toISOString(),
        justification: justifications.get(q.id) ?? null,
        decidedBy: q.decidedBy ? { id: q.decidedBy.id, name: q.decidedBy.name } : null,
        decidedAt: q.decidedAt?.toISOString() ?? null,
        expiresAt: q.expiresAt?.toISOString() ?? null,
        canDecide: status === RevealStatus.PENDING && q.requestedById.toLowerCase() !== user.id.toLowerCase(),
      };
    });
    return { items, nextCursor: page.nextCursor };
  }

  /** Uma chamada ao Vault por denúncia da página; denúncia expurgada fica sem justificativa. */
  private async openJustifications(items: IdentityRevealRequest[]): Promise<Map<string, string>> {
    const byReport = new Map<string, IdentityRevealRequest[]>();
    for (const item of items) {
      if (item.report.shreddedAt) continue;
      byReport.set(item.reportId, [...(byReport.get(item.reportId) ?? []), item]);
    }
    const out = new Map<string, string>();
    for (const [reportId, group] of byReport) {
      const texts = await this.cipher.openMany(
        reportId,
        group.map((g) => ({ field: JUSTIFICATION_FIELD, recordId: g.id, sealed: g.justificationEnc })),
      );
      group.forEach((g, i) => out.set(g.id, texts[i]));
    }
    return out;
  }
}
