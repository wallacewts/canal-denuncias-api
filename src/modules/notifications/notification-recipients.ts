import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { Role } from '../../common/enums/role.enum.js';

/**
 * Quem recebe cada aviso (D111), resolvido no ouvinte. Só pessoas `ACTIVE`; com denúncia, sem bloqueio ativo por
 * conflito nela. A situação é conferida de novo no envio (o job pode rodar depois de uma desativação).
 */
@Injectable()
export class NotificationRecipients {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Pessoas ativas com o perfil, sem bloqueio ativo na denúncia, menos `except`. */
  async withRole(role: Role, reportId: string, except: string | null = null): Promise<string[]> {
    const rows = (await this.ds.query(
      `SELECT u.id::text AS id
         FROM users u
        WHERE u.status = 'ACTIVE'
          AND EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = $1::role)
          AND NOT EXISTS (SELECT 1 FROM report_access_blocks b
                           WHERE b.report_id = $2 AND b.user_id = u.id AND b.released_at IS NULL)
          AND ($3::uuid IS NULL OR u.id <> $3::uuid)
        ORDER BY u.id`,
      [role, reportId, except],
    )) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  /** A própria pessoa, se ativa e diferente de `except` (quem fez a ação não recebe aviso dela). */
  async activeUser(userId: string, except: string | null = null): Promise<string[]> {
    if (userId === except) return [];
    const rows = (await this.ds.query(`SELECT id::text AS id FROM users WHERE id = $1 AND status = 'ACTIVE'`, [
      userId,
    ])) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  /** Mensagem do denunciante: a responsável, se ativa; sem responsável ativa, as Gestoras sem bloqueio na denúncia. */
  async forReporterMessage(reportId: string): Promise<string[]> {
    const [report] = (await this.ds.query(`SELECT assigned_to_id::text AS assignee FROM reports WHERE id = $1`, [
      reportId,
    ])) as Array<{ assignee: string | null }>;
    if (!report) return [];
    const assignee = report.assignee ? await this.activeUser(report.assignee) : [];
    return assignee.length ? assignee : this.withRole(Role.COMPLIANCE_MANAGER, reportId);
  }
}
