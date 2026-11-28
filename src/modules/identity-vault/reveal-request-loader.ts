import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import type { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import type { Ability } from '../access-control/abilities.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';

/** Pedido carregado sem a justificativa (nenhum conteúdo cifrado é lido aqui). */
export interface LoadedRevealRequest {
  id: string;
  reportId: string;
  requestedById: string;
  status: RevealStatus;
  decidedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
}

/** Mesma consulta exista ou não o pedido (a linha de `VALUES` sempre volta). */
const REQUEST_SQL = `
  SELECT r.id::text AS id, r.report_id::text AS report_id, r.requested_by_id::text AS requested_by_id,
         r.status::text AS status, r.decided_at, r.expires_at, r.created_at
    FROM (VALUES ($1::uuid)) AS q(id)
    LEFT JOIN identity_reveal_requests r ON r.id = q.id`;

interface RequestRow {
  id: string | null;
  report_id: string;
  requested_by_id: string;
  status: RevealStatus;
  decided_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
}

/**
 * Rotas com id do pedido (D103, exceção do plano): o pedido vem antes do `resolve` da denúncia, porque o id da denúncia
 * sai dele. Inexistente — e, na abertura, pedido de outra pessoa — responde o mesmo 404, pela mesma consulta e a mesma
 * escrita na trilha (`ACCESS_DENIED`, recurso `identity`, `reason` diferente), sem revelar se o pedido existe.
 */
@Injectable()
export class RevealRequestLoader {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
  ) {}

  async load(user: StaffUser, requestId: string, code: Ability, options: { ownOnly?: boolean } = {}) {
    const [row] = (await this.ds.query(REQUEST_SQL, [requestId])) as RequestRow[];
    const exists = Boolean(row?.id);
    const foreign = exists && options.ownOnly && row.requested_by_id.toLowerCase() !== user.id.toLowerCase();
    if (!exists || foreign) {
      await this.audit.record({
        action: AuditAction.ACCESS_DENIED,
        resourceType: AuditResourceType.IDENTITY,
        resourceId: requestId,
        result: AuditResult.DENIED,
        metadata: { code, reason: exists ? 'OUT_OF_SCOPE' : 'NOT_FOUND' },
      });
      throw new NotFoundException('Pedido não encontrado.');
    }
    const request: LoadedRevealRequest = {
      id: row.id!,
      reportId: row.report_id,
      requestedById: row.requested_by_id,
      status: row.status,
      decidedAt: row.decided_at,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    };
    return request;
  }
}
