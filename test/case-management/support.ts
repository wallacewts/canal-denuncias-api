import request from 'supertest';
import type { DataSource } from 'typeorm';
import type { Role } from '../../src/common/enums/role.enum.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { REPORTS_CLOCK, type ReportsClock } from '../../src/modules/reports/reports-clock.js';
import { SettingsService } from '../../src/modules/catalog/settings.service.js';
import type { TestClock } from '../support/auth-clock.js';
import { createEncryptedReport, createMessage, cryptoDeps } from '../support/factories.js';
import type { CreateTestAppOptions, TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';

export const ADMIN_REPORTS = '/api/admin/v1/reports';
export const DESCRIPTION =
  'Relato de teste da gestão do caso, com o tamanho mínimo exigido pelo formulário. XQZ '.repeat(2);
export const DAY = 86_400_000;
export const HOUR = 3_600_000;

/** Relógio das denúncias controlado pelo teste (prazos, encerramento e expurgo). */
export class MutableReportsClock implements ReportsClock {
  current = new Date('2026-11-28T12:00:00.000Z');
  now(): Date {
    return new Date(this.current);
  }
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export type CaseApp = TestApp & { clock: TestClock; reportsClock: MutableReportsClock; ds: DataSource };

/** App da gestão do caso: sessões reais (feature 006), Vault com o AppRole da API e relógio das denúncias controlado. */
export async function createCaseApp(
  extra: Pick<CreateTestAppOptions, 'imports' | 'overrides' | 'database'> = {},
): Promise<CaseApp> {
  const reportsClock = new MutableReportsClock();
  const t = await createUsersApp(undefined, {
    imports: extra.imports,
    database: extra.database,
    overrides: [{ provide: REPORTS_CLOCK, useValue: reportsClock }, ...(extra.overrides ?? [])],
  });
  const { DataSource: DS } = await import('typeorm');
  return Object.assign(t, { reportsClock, ds: t.app.get(DS) });
}

export const session = (t: CaseApp, ...roles: Role[]): Promise<StaffSession> => staffWithSession(t, ...roles);

/** Denúncia cifrada como a API grava, levada a um status coerente com os CHECKs (D78, D83). */
export async function caseReport(
  t: CaseApp,
  options: { status?: string; assignedToId?: string | null; outcome?: string | null; priority?: string | null } = {},
): Promise<string> {
  const { report } = await createEncryptedReport(t.ds, cryptoDeps(t.app), { v: 1, description: DESCRIPTION });
  const status = options.status ?? 'RECEIVED';
  const closed = ['CONCLUDED', 'INVALID', 'ARCHIVED'].includes(status);
  const open = ['RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION'].includes(status);
  await t.ds.query(
    `UPDATE reports SET status = $2::report_status, outcome = $3::report_outcome, priority = $4::priority,
            due_at = CASE WHEN $5::boolean THEN due_at END,
            reply_due_at = CASE WHEN $2::text = 'AWAITING_REPORTER' THEN now() + interval '15 days' END,
            closed_at = CASE WHEN $6::boolean THEN now() END,
            retention_until = CASE WHEN $6::boolean THEN now() + interval '365 days' END
      WHERE id = $1`,
    [
      report.id,
      status,
      options.outcome ?? (status === 'CONCLUDED' ? 'SUBSTANTIATED' : null),
      options.priority ?? null,
      open,
      closed,
    ],
  );
  if (options.assignedToId) {
    await t.ds.query(`INSERT INTO report_assignments (report_id, user_id, assigned_by_id) VALUES ($1, $2, $2)`, [
      report.id,
      options.assignedToId,
    ]);
    await t.ds.query(`UPDATE reports SET assigned_to_id = $2 WHERE id = $1`, [report.id, options.assignedToId]);
  }
  return report.id;
}

/**
 * Mensagem da equipe logo depois do instante atual do relógio das denúncias: atende à exigência para aguardar o
 * denunciante (D82, D89), que pede mensagem posterior à última entrada em investigação.
 */
export async function teamMessage(t: CaseApp, reportId: string, userId: string): Promise<void> {
  await createMessage(t.ds, {
    reportId,
    authorType: 'STAFF',
    authorUserId: userId,
    createdAt: new Date(t.reportsClock.now().getTime() + 1),
  });
}

export const transition = (t: CaseApp, who: StaffSession, id: string, body: object) =>
  request(t.app.getHttpServer()).post(`${ADMIN_REPORTS}/${id}/transitions`).set('Cookie', who.cookie).send(body);

export interface ReportDbRow {
  status: string;
  outcome: string | null;
  assigned_to_id: string | null;
  priority: string | null;
  due_at: Date | null;
  reply_due_at: Date | null;
  closed_at: Date | null;
  retention_until: Date | null;
}

export async function reportRow(t: CaseApp, id: string): Promise<ReportDbRow> {
  const [row] = (await t.ds.query(
    `SELECT status::text, outcome::text, assigned_to_id::text, priority::text, due_at, reply_due_at, closed_at,
            retention_until
       FROM reports WHERE id = $1`,
    [id],
  )) as ReportDbRow[];
  return row;
}

export interface AuditRow {
  action: string;
  resource_type: string;
  resource_id: string | null;
  actor_type: string;
  actor_user_id: string | null;
  ip: string | null;
  user_agent: string | null;
  metadata: Record<string, unknown> | null;
}

export async function auditFor(t: CaseApp, resourceId: string, actions?: string[]): Promise<AuditRow[]> {
  return (await t.ds.query(
    `SELECT action, resource_type::text, resource_id, actor_type::text, actor_user_id::text, ip::text, user_agent,
            metadata
       FROM audit_logs WHERE resource_id = $1 AND ($2::text[] IS NULL OR action = ANY($2)) ORDER BY id`,
    [resourceId, actions ?? null],
  )) as AuditRow[];
}

export async function historyRows(t: CaseApp, id: string) {
  return (await t.ds.query(
    `SELECT id::text, from_status::text, to_status::text, outcome::text, actor_type::text,
            actor_user_id::text, justification_enc, created_at
       FROM report_status_history WHERE report_id = $1 ORDER BY created_at, id`,
    [id],
  )) as Array<{
    id: string;
    from_status: string | null;
    to_status: string;
    outcome: string | null;
    actor_type: string;
    actor_user_id: string | null;
    justification_enc: Buffer | null;
    created_at: Date;
  }>;
}

/** Abre a justificativa gravada com a DEK da denúncia (prova da cifragem com a AAD do histórico). */
export async function openJustification(t: CaseApp, reportId: string, historyId: string, sealed: Buffer) {
  const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
    reportId,
  ])) as Array<{ wrapped: Buffer }>;
  const deps = cryptoDeps(t.app);
  return deps.dataKeys.withReportKey(wrapped.toString('utf8'), (dek) =>
    deps.records.openText(dek, encryptionContext('report_status_history.justification_enc', historyId), sealed),
  );
}

/** Parâmetros vigentes (lidos como a API lê). */
export async function settingsSnapshot(t: CaseApp) {
  const settings = t.app.get(SettingsService);
  settings.invalidate();
  return settings.snapshot();
}
