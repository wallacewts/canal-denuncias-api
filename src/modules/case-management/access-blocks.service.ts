import { Inject, Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ABILITY_CATALOG } from '../access-control/abilities.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { newRecordId } from '../crypto/record-id.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { lockReport, releaseAssignment } from './case-locks.js';
import { CaseStateService } from './case-state.service.js';
import { CaseTextCipher } from './case-text-cipher.js';
import type { AccessBlockList, BlockableUsers, ReportCaseState } from './case.responses.js';

const REASON_FIELD = 'report_access_blocks.reason_enc';

/** Perfis que leem denúncias, pelo catálogo (D55): quem pode ter conflito de interesse numa denúncia (D93, D119). */
const READER_ROLES: readonly string[] = ABILITY_CATALOG['reports.read'].roles;

interface BlockRow {
  id: string;
  user_id: string;
  user_name: string;
  created_by_id: string;
  created_by_name: string;
  created_at: Date;
  reason_enc: Buffer | null;
}

/**
 * Conflito de interesse (CASE-05, research R6, D85). Motivo cifrado com a DEK da denúncia antes da transação (AAD pelo
 * id do bloqueio); a transação trava a denúncia, confere a pessoa e o bloqueio ativo, desfaz a atribuição se a pessoa é
 * a responsável e grava a trilha (sem motivo). Desbloquear encerra o registro. O `resolve` já nega quem está bloqueado:
 * uma Gestora bloqueada recebe 404 e não desbloqueia (FR-019).
 */
@Injectable()
export class AccessBlocksService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly cipher: CaseTextCipher,
    private readonly states: CaseStateService,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  /** Bloqueio pela Gestora. Devolve o estado, ou `null` quando a pessoa bloqueou a si mesma (ela perde o acesso). */
  async block(user: StaffUser, id: string, userId: string, reason: string): Promise<ReportCaseState | null> {
    const facts = await this.access.resolve(user, id, 'reports.triage', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'triage', user, facts);
    await this.create(user, id, userId, reason);
    return userId === user.id ? null : this.states.state(user, id);
  }

  /** Autodeclaração (qualquer pessoa que lê a denúncia): perde o acesso na hora. */
  async blockSelf(user: StaffUser, id: string, reason: string | undefined): Promise<void> {
    const facts = await this.access.resolve(user, id, 'reports.read', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'read', user, facts);
    await this.create(user, id, user.id, reason);
  }

  async unblock(user: StaffUser, id: string, userId: string): Promise<ReportCaseState> {
    const facts = await this.access.resolve(user, id, 'reports.triage');
    await this.authorization.authorize(ReportsPolicy, 'triage', user, facts);
    await this.ds.transaction(async (m) => {
      await lockReport(m, id);
      const [rows] = (await m.query(
        `UPDATE report_access_blocks SET released_at = $3, released_by_id = $4
          WHERE report_id = $1 AND user_id = $2 AND released_at IS NULL RETURNING id`,
        [id, userId, this.clock.now(), user.id],
      )) as [unknown[], number];
      if (rows.length === 0) throw new DomainConflictError('NOT_BLOCKED', 'Não há bloqueio ativo para esta pessoa.');
      await this.record(m, AuditAction.REPORT_ACCESS_UNBLOCKED, id, { userId });
    });
    return this.states.state(user, id);
  }

  /** Bloqueios ativos com o motivo decifrado; a leitura vai para a trilha antes da resposta. */
  async list(user: StaffUser, id: string): Promise<AccessBlockList> {
    const facts = await this.access.resolve(user, id, 'reports.triage', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'triage', user, facts);
    const rows = (await this.ds.query(
      `SELECT b.id::text AS id, b.user_id::text AS user_id, u.name AS user_name, b.created_by_id::text AS created_by_id,
              c.name AS created_by_name, b.created_at, b.reason_enc
         FROM report_access_blocks b
         JOIN users u ON u.id = b.user_id
         JOIN users c ON c.id = b.created_by_id
        WHERE b.report_id = $1 AND b.released_at IS NULL
        ORDER BY b.created_at, b.id
        LIMIT 1000`,
      [id],
    )) as BlockRow[];
    const sealed = rows.filter((r) => r.reason_enc !== null);
    const opened = await this.cipher.openMany(
      id,
      sealed.map((r) => ({ field: REASON_FIELD, recordId: r.id, sealed: r.reason_enc! })),
    );
    const reasons = new Map(sealed.map((r, i) => [r.id, opened[i]]));
    await this.audit.record({
      action: AuditAction.REPORT_ACCESS_BLOCKS_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: id,
      result: AuditResult.SUCCESS,
      metadata: { count: rows.length },
    });
    return {
      items: rows.map((r) => ({
        user: { id: r.user_id, name: r.user_name },
        createdBy: { id: r.created_by_id, name: r.created_by_name },
        createdAt: r.created_at.toISOString(),
        self: r.user_id === r.created_by_id,
        reason: reasons.get(r.id) ?? null,
      })),
    };
  }

  /**
   * Quem a Gestora pode bloquear (CASE-09, D93): ativas, com perfil que lê denúncias, sem bloqueio ativo; por nome, até
   * 500. Mesmo escopo e mesma trilha da lista dos bloqueios: a lista revela, por exclusão, quem está bloqueado, então
   * grava `REPORT_ACCESS_BLOCKS_VIEWED` com a contagem dos bloqueios ativos antes da resposta.
   */
  async blockable(user: StaffUser, id: string): Promise<BlockableUsers> {
    const facts = await this.access.resolve(user, id, 'reports.triage', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'triage', user, facts);
    const items = (await this.ds.query(
      `SELECT u.id::text AS id, u.name, array_agg(ur.role::text ORDER BY ur.role) AS roles
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id AND ur.role::text = ANY($2::text[])
        WHERE u.status = 'ACTIVE'
          AND NOT EXISTS (SELECT 1 FROM report_access_blocks b
                           WHERE b.report_id = $1 AND b.user_id = u.id AND b.released_at IS NULL)
        GROUP BY u.id
        ORDER BY lower(u.name), u.id
        LIMIT 500`,
      [id, READER_ROLES],
    )) as BlockableUsers['items'];
    const [{ count }] = (await this.ds.query(
      `SELECT count(*)::int AS count FROM report_access_blocks WHERE report_id = $1 AND released_at IS NULL`,
      [id],
    )) as Array<{ count: number }>;
    await this.audit.record({
      action: AuditAction.REPORT_ACCESS_BLOCKS_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: id,
      result: AuditResult.SUCCESS,
      metadata: { count },
    });
    return { items };
  }

  private async create(user: StaffUser, id: string, userId: string, reason: string | undefined): Promise<void> {
    const blockId = newRecordId();
    const reasonEnc = reason === undefined ? null : await this.cipher.seal(id, REASON_FIELD, blockId, reason);
    await this.ds.transaction(async (m) => {
      const report = await lockReport(m, id);
      // Só quem poderia ler a denúncia (D119): ativa e com perfil de `reports.read`, a mesma regra do `blockable`.
      const [target] = (await m.query(
        `SELECT EXISTS (SELECT 1 FROM users u
                         WHERE u.id = $2 AND u.status = 'ACTIVE'
                           AND EXISTS (SELECT 1 FROM user_roles ur
                                        WHERE ur.user_id = u.id AND ur.role::text = ANY($3::text[]))) AS eligible,
                EXISTS (SELECT 1 FROM report_access_blocks
                         WHERE report_id = $1 AND user_id = $2 AND released_at IS NULL) AS blocked`,
        [id, userId, READER_ROLES],
      )) as Array<{ eligible: boolean; blocked: boolean }>;
      if (!target.eligible) {
        throw new DomainConflictError('BLOCK_TARGET_INVALID', 'Esta pessoa não pode ser bloqueada nesta denúncia.');
      }
      if (target.blocked)
        throw new DomainConflictError('ALREADY_BLOCKED', 'A pessoa já está bloqueada nesta denúncia.');
      const now = this.clock.now();
      await m.query(
        `INSERT INTO report_access_blocks (id, report_id, user_id, reason_enc, created_by_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [blockId, id, userId, reasonEnc, user.id, now],
      );
      if (report.assigned_to_id === userId) {
        await releaseAssignment(m, id, user.id, now);
        await this.record(m, AuditAction.REPORT_UNASSIGNED, id, { userId });
      }
      await this.record(m, AuditAction.REPORT_ACCESS_BLOCKED, id, { userId, self: userId === user.id });
    });
  }

  private record(m: EntityManager, action: AuditAction, reportId: string, metadata: Record<string, unknown>) {
    return this.audit.record(
      { action, resourceType: AuditResourceType.REPORT, resourceId: reportId, result: AuditResult.SUCCESS, metadata },
      m,
    );
  }
}
