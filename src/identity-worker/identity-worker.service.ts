import type { DataSource } from 'typeorm';
import { AuditResult } from '../common/enums/audit-result.enum.js';
import { AuditAction, AuditResourceType } from '../modules/audit/audit-action.enum.js';
import { runAsSystem } from '../modules/audit/audit-context.js';
import type { AuditService } from '../modules/audit/audit.service.js';
import type { IdentityInput } from '../modules/identity-vault/identity-payload.js';
import type { RevealRequest, SealRequest } from '../modules/identity-vault/worker-contract.js';
import type { IdentitySealer, SealedIdentity } from './identity-sealer.service.js';
import { REVEAL_FACTS_SQL, revealDenial, type RevealFactsRow } from './reveal-guard.js';

/** Recusa da abertura: o worker não decifrou nada. Sem detalhe (o motivo fica só na trilha). */
export class RevealNotAllowedError extends Error {
  override readonly name = 'RevealNotAllowedError';
  constructor() {
    super('Revelação não permitida');
  }
}

/** Pedido válido, mas a denúncia não tem identificação (expurgada ou estado inconsistente). */
export class IdentityMissingError extends Error {
  override readonly name = 'IdentityMissingError';
  constructor() {
    super('Identificação inexistente');
  }
}

/**
 * Operações do identity-worker (IDV-06, D102, D104). Toda escrita na trilha roda como sistema (`runAsSystem`, D46): o
 * worker não é pessoa da equipe e não aceita da API quem é o ator; quem pediu vai na metadata.
 */
export class IdentityWorkerService {
  constructor(
    private readonly ds: DataSource,
    private readonly sealer: IdentitySealer,
    private readonly audit: AuditService,
  ) {}

  /** Lacra e registra `IDENTITY_SEALED`. Não grava a identificação: a API grava na transação da denúncia. */
  seal(request: SealRequest): Promise<SealedIdentity> {
    return runAsSystem(async () => {
      const sealed = await this.sealer.seal(request.reportId, request.identity);
      await this.audit.record({
        action: AuditAction.IDENTITY_SEALED,
        resourceType: AuditResourceType.IDENTITY,
        resourceId: request.reportId,
        result: AuditResult.SUCCESS,
      });
      return sealed;
    });
  }

  /** Confere as regras no banco, abre e registra `IDENTITY_DECRYPTED`; na recusa, registra o motivo e não abre. */
  reveal(request: RevealRequest): Promise<IdentityInput> {
    return runAsSystem(async () => {
      const [row] = (await this.ds.query(REVEAL_FACTS_SQL, [request.requestId])) as RevealFactsRow[];
      const denial = revealDenial(row, request.requesterId);
      const missing = !denial && !(row?.has_identity && row.wrapped_dek && row.payload_enc);
      if (denial || missing) {
        await this.audit.record({
          action: AuditAction.IDENTITY_DECRYPTED,
          resourceType: AuditResourceType.IDENTITY,
          resourceId: row?.report_id ?? request.requestId,
          result: AuditResult.DENIED,
          metadata: { requestId: request.requestId, reason: denial ?? 'NOT_FOUND' },
        });
        throw denial ? new RevealNotAllowedError() : new IdentityMissingError();
      }
      const reportId = row.report_id!;
      const identity = await this.sealer.open(reportId, row.wrapped_dek!.toString('utf8'), row.payload_enc!);
      await this.audit.record({
        action: AuditAction.IDENTITY_DECRYPTED,
        resourceType: AuditResourceType.IDENTITY,
        resourceId: reportId,
        result: AuditResult.SUCCESS,
        metadata: { requestId: request.requestId, requestedById: row.requested_by_id! },
      });
      return identity;
    });
  }
}
