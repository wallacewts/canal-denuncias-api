import { Inject, Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import { DOMAIN_EVENTS, publishDomainEvent } from '../../common/events/domain-events.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { IdentityRevealPolicy } from '../access-control/policies/identity-reveal.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { SettingsService } from '../catalog/settings.service.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import type { RevealRequestSummary } from './identity-vault.responses.js';
import { RevealRequestLoader } from './reveal-request-loader.js';
import { toSummary } from './reveal-summary.js';

const MINUTE_MS = 60_000;

const alreadyDecided = () =>
  new DomainConflictError('REVEAL_ALREADY_DECIDED', 'Este pedido de revelação já foi decidido.');

/**
 * Decisão do DPO (IDV-04, D103, D104): pedido → `resolve` da denúncia com `identity.approve` (bloqueio por conflito)
 * → `authorize(decide)` (quem pediu nunca decide; o CHECK `reveal_four_eyes` garante no banco) → gravação condicionada
 * ao status `PENDING` (409 se outra decisão chegou antes). A aprovação grava o fim da janela pelo
 * `identityReveal.windowMinutes` lido agora; o valor gravado não é recalculado (D65).
 */
@Injectable()
export class RevealDecisionsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly loader: RevealRequestLoader,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
    private readonly events: EventEmitter2,
  ) {}

  approve(user: StaffUser, requestId: string): Promise<RevealRequestSummary> {
    return this.decide(user, requestId, RevealStatus.APPROVED);
  }

  reject(user: StaffUser, requestId: string): Promise<RevealRequestSummary> {
    return this.decide(user, requestId, RevealStatus.REJECTED);
  }

  private async decide(
    user: StaffUser,
    requestId: string,
    to: RevealStatus.APPROVED | RevealStatus.REJECTED,
  ): Promise<RevealRequestSummary> {
    const request = await this.loader.load(user, requestId, 'identity.approve');
    const facts = await this.access.resolve(user, request.reportId, 'identity.approve', { content: true });
    await this.authorization.authorize(IdentityRevealPolicy, 'decide', user, facts, {
      requestedById: request.requestedById,
    });
    if (request.status !== RevealStatus.PENDING) throw alreadyDecided();

    const decidedAt = this.clock.now();
    const expiresAt =
      to === RevealStatus.APPROVED
        ? new Date(decidedAt.getTime() + (await this.settings.get('identityReveal.windowMinutes')) * MINUTE_MS)
        : null;

    await this.ds.transaction(async (m) => {
      const result = (await m.query(
        `UPDATE identity_reveal_requests
            SET status = $2::reveal_status, decided_by_id = $3, decided_at = $4, expires_at = $5
          WHERE id = $1 AND status = 'PENDING' AND requested_by_id <> $3`,
        [requestId, to, user.id, decidedAt, expiresAt],
      )) as [unknown[], number];
      if (result[1] !== 1) throw alreadyDecided();
      await this.audit.record(
        {
          action:
            to === RevealStatus.APPROVED ? AuditAction.IDENTITY_REVEAL_APPROVED : AuditAction.IDENTITY_REVEAL_REJECTED,
          resourceType: AuditResourceType.IDENTITY,
          resourceId: requestId,
          result: AuditResult.SUCCESS,
          metadata: { reportId: request.reportId, ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}) },
        },
        m,
      );
    });
    // Aviso a quem pediu (NOT-02, feature 015): depois do commit.
    publishDomainEvent(this.events, DOMAIN_EVENTS.identityRevealDecided, {
      reportId: request.reportId,
      requestId,
      requestedById: request.requestedById,
      decidedById: user.id,
    });
    return toSummary({ ...request, status: to, decidedAt, expiresAt }, user.id, decidedAt);
  }
}
