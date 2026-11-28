import { Inject, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ActorType } from '../../common/enums/actor-type.enum.js';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import type { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { scopePredicateSql } from '../access-control/report-scope.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { slaSettings } from '../catalog/settings-catalog.js';
import { SettingsService } from '../catalog/settings.service.js';
import { computeDeadlines } from '../catalog/sla.js';
import { newRecordId } from '../crypto/record-id.js';
import { Report } from '../reports/entities/report.entity.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { retentionSettings, retentionUntil } from '../retention/retention-policy.js';
import { staffMessageSinceInvestigationSql } from './case-state.js';
import { ReportStatusHistory } from './entities/report-status-history.entity.js';
import { transitionRule } from './report-state-machine.js';

export type TransitionActor = { type: 'REPORTER' } | { type: 'STAFF'; user: StaffUser };

export interface ApplyTransitionInput {
  reportId: string;
  /** Status lido por quem pede: a gravação só pega se ele ainda for o atual. */
  from: ReportStatus;
  to: ReportStatus;
  actor: TransitionActor;
  outcome?: ReportOutcome;
  /** Justificativa já cifrada fora da transação, com o id do histórico que entrou na AAD. */
  justification?: { historyId: string; sealed: Buffer };
}

export const REPORT_CHANGED_MESSAGE = 'A denúncia mudou enquanto você trabalhava. Atualize e tente de novo.';

/**
 * Gravação da transição de status dentro de uma unidade de trabalho existente (CASE-01, research R2 e R10, D81). Uma
 * instrução condicionada ao status lido, ao escopo de quem pede (mesma função única do acesso) e às pré-condições do
 * estado; nenhuma linha → 409 `REPORT_CHANGED` e nada é gravado. Na mesma transação: prazos (`computeDeadlines`),
 * encerramento e expurgo (RET-01), histórico e trilha. A validação do pedido (habilidade, requisitos) é de quem chama;
 * aqui só se confere que o par está na tabela. Ator denunciante (MSG-01): só a volta de `AWAITING_REPORTER`, sem escopo
 * (a guarda do denunciante já prendeu a denúncia); a trilha herda o ator do contexto (D46).
 */
@Injectable()
export class CaseTransitions {
  constructor(
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async apply(manager: EntityManager, input: ApplyTransitionInput): Promise<void> {
    const rule = transitionRule(input.from, input.to);
    if (!rule) throw new Error('Transição fora da tabela');
    if (input.actor.type === 'REPORTER' && !rule.reporterAllowed) {
      throw new Error('Transição não permitida ao denunciante');
    }
    const now = this.clock.now();
    const snapshot = await this.settings.snapshot();
    const { dueAt, reporterReplyDueAt } = computeDeadlines({
      status: input.to,
      since: now,
      settings: slaSettings(snapshot),
    });
    const closing = input.to === ReportStatus.CONCLUDED || input.to === ReportStatus.INVALID;
    const outcome = input.to === ReportStatus.CONCLUDED ? (input.outcome ?? null) : null;

    const set: Record<string, unknown> = { status: input.to, dueAt, replyDueAt: reporterReplyDueAt };
    if (input.to === ReportStatus.CONCLUDED) set.outcome = outcome;
    if (closing) {
      set.closedAt = now;
      set.retentionUntil = retentionUntil({
        closedAt: now,
        status: input.to,
        outcome,
        settings: retentionSettings(snapshot),
      });
    }

    const qb = manager
      .createQueryBuilder()
      .update(Report)
      .set(set)
      .where('id = :ctId', { ctId: input.reportId })
      .andWhere('status = :ctFrom', { ctFrom: input.from });
    if (input.actor.type === 'STAFF') {
      const scope = scopePredicateSql(input.actor.user, rule.ability, 'reports', 'ct_actor');
      qb.andWhere(scope.sql, scope.params);
    }
    if (rule.preconditions.includes('ASSIGNEE')) qb.andWhere('assigned_to_id IS NOT NULL');
    if (rule.preconditions.includes('REPORTER_MESSAGE')) qb.andWhere(staffMessageSinceInvestigationSql('reports'));
    const result = await qb.execute();
    if (result.affected !== 1) throw new DomainConflictError('REPORT_CHANGED', REPORT_CHANGED_MESSAGE);

    await manager.insert(ReportStatusHistory, {
      id: input.justification?.historyId ?? newRecordId(),
      reportId: input.reportId,
      fromStatus: input.from,
      toStatus: input.to,
      outcome,
      actorType: input.actor.type === 'STAFF' ? ActorType.STAFF : ActorType.REPORTER,
      actorUserId: input.actor.type === 'STAFF' ? input.actor.user.id : null,
      justificationEnc: input.justification?.sealed ?? null,
      createdAt: now,
    });
    await this.audit.record(
      {
        action: AuditAction.REPORT_STATUS_CHANGED,
        resourceType: AuditResourceType.REPORT,
        resourceId: input.reportId,
        result: AuditResult.SUCCESS,
        metadata: { from: input.from, to: input.to, ...(outcome ? { outcome } : {}) },
      },
      manager,
    );
  }
}
