import { Inject, Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import { DomainError } from '../../common/http/domain-error.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { IdentityRevealPolicy } from '../access-control/policies/identity-reveal.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import type { RevealedIdentity } from './identity-vault.responses.js';
import { RevealRequestLoader } from './reveal-request-loader.js';
import { effectiveStatus } from './reveal-status.js';
import { IdentityWorkerClient } from './worker-client/identity-worker.client.js';

const notApproved = () => new DomainError(403, 'REVEAL_NOT_APPROVED', 'A revelação não está aprovada.');
const expired = () => new DomainError(403, 'REVEAL_EXPIRED', 'A janela de visualização terminou.');

/**
 * Abertura da identidade (IDV-05, D103): só quem pediu (pedido de outra pessoa = 404 auditado), com o escopo vigente de
 * `identity.request` na denúncia, pedido aprovado e dentro da janela; fora dela, o pedido vira `EXPIRED` (gravação
 * condicionada) e 403. A decifragem é do identity-worker, que confere as regras de novo (D104). Cada abertura grava
 * `IDENTITY_REVEALED` antes da resposta; nada da identidade vai para log, trilha ou erro.
 */
@Injectable()
export class IdentityRevealService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly loader: RevealRequestLoader,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly worker: IdentityWorkerClient,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async reveal(user: StaffUser, requestId: string): Promise<RevealedIdentity> {
    const request = await this.loader.load(user, requestId, 'identity.request', { ownOnly: true });
    const facts = await this.access.resolve(user, request.reportId, 'identity.request', { content: true });
    await this.authorization.authorize(IdentityRevealPolicy, 'request', user, facts);

    const now = this.clock.now();
    const status = effectiveStatus(request.status, request.expiresAt, now);
    if (status === RevealStatus.EXPIRED) {
      if (request.status === RevealStatus.APPROVED) {
        await this.ds.query(
          `UPDATE identity_reveal_requests SET status = 'EXPIRED'
            WHERE id = $1 AND status = 'APPROVED' AND expires_at <= $2`,
          [requestId, now],
        );
      }
      throw expired();
    }
    if (status !== RevealStatus.APPROVED || !request.expiresAt) throw notApproved();

    const identity = await this.worker.reveal(requestId, user.id);
    await this.audit.record({
      action: AuditAction.IDENTITY_REVEALED,
      resourceType: AuditResourceType.IDENTITY,
      resourceId: requestId,
      result: AuditResult.SUCCESS,
      metadata: { reportId: request.reportId },
    });
    return {
      name: identity.name,
      ...(identity.jobTitle !== undefined ? { jobTitle: identity.jobTitle } : {}),
      ...(identity.contact !== undefined ? { contact: identity.contact } : {}),
      expiresAt: request.expiresAt.toISOString(),
    };
  }
}
