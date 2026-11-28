import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { DomainConflictError, DomainError } from '../../common/http/domain-error.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { newRecordId } from '../crypto/record-id.js';
import { CASE_STATE_READER, type CaseStateReader } from './case-state.reader.js';
import { CaseStateService } from './case-state.service.js';
import { CaseTransitions, REPORT_CHANGED_MESSAGE } from './case-transitions.js';
import type { ReportCaseState } from './case.responses.js';
import type { TransitionInput } from './case.schemas.js';
import { CaseTextCipher } from './case-text-cipher.js';
import { transitionRule } from './report-state-machine.js';

/**
 * Transição pedida pela equipe (CASE-02, research R1 e R2, D80, D81). Ordem: `resolve` (404 fora do escopo; 410 se
 * expurgada e há justificativa) → `from` (409) → tabela (409 `INVALID_TRANSITION`) → habilidade da transição (403) →
 * requisitos do pedido e do estado (400) → justificativa cifrada fora da transação → gravação condicionada (409
 * `REPORT_CHANGED`). Nenhum texto do pedido vai para log, trilha ou erro.
 */
@Injectable()
export class TransitionService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    @Inject(CASE_STATE_READER) private readonly reader: CaseStateReader,
    private readonly transitions: CaseTransitions,
    private readonly cipher: CaseTextCipher,
    private readonly states: CaseStateService,
  ) {}

  async transition(user: StaffUser, id: string, input: TransitionInput): Promise<ReportCaseState> {
    const facts = await this.access.resolve(user, id, 'reports.treat', { content: input.justification !== undefined });
    const row = await this.reader.read(id);
    if (!row) throw new InternalServerErrorException('Denúncia indisponível.');
    if (input.from && input.from !== row.status)
      throw new DomainConflictError('REPORT_CHANGED', REPORT_CHANGED_MESSAGE);

    const rule = transitionRule(row.status, input.to);
    if (!rule) {
      throw new DomainConflictError('INVALID_TRANSITION', 'Essa mudança de status não é permitida a partir do atual.', {
        from: row.status,
        to: input.to,
      });
    }
    await this.authorization.authorize(
      ReportsPolicy,
      rule.ability === 'reports.triage' ? 'triage' : 'treat',
      user,
      facts,
    );

    if (rule.requires.includes('OUTCOME') && !input.outcome) {
      throw new DomainError(400, 'OUTCOME_REQUIRED', 'Informe o desfecho para concluir.');
    }
    if (!rule.requires.includes('OUTCOME') && input.outcome) {
      throw new DomainError(400, 'OUTCOME_NOT_ALLOWED', 'Desfecho só ao concluir a denúncia.');
    }
    if (rule.requires.includes('JUSTIFICATION') && input.justification === undefined) {
      throw new DomainError(400, 'JUSTIFICATION_REQUIRED', 'Informe a justificativa desta mudança de status.');
    }
    if (rule.preconditions.includes('ASSIGNEE') && row.assigned_to_id === null) {
      throw new DomainError(400, 'ASSIGNEE_REQUIRED', 'Atribua um responsável antes de iniciar a investigação.');
    }
    if (rule.preconditions.includes('REPORTER_MESSAGE') && !row.reporter_message) {
      throw new DomainError(
        400,
        'REPORTER_MESSAGE_REQUIRED',
        'Escreva ao denunciante antes de aguardar a resposta dele.',
      );
    }

    let justification: { historyId: string; sealed: Buffer } | undefined;
    if (input.justification !== undefined) {
      const historyId = newRecordId();
      const sealed = await this.cipher.seal(
        id,
        'report_status_history.justification_enc',
        historyId,
        input.justification,
      );
      justification = { historyId, sealed };
    }

    await this.ds.transaction((m) =>
      this.transitions.apply(m, {
        reportId: id,
        from: row.status,
        to: input.to,
        actor: { type: 'STAFF', user },
        outcome: input.outcome,
        justification,
      }),
    );
    return this.states.state(user, id);
  }
}
