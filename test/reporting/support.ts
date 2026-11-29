import request from 'supertest';
import { createCaseApp, type CaseApp } from '../case-management/support.js';
import { createCategory, TEST_ACCESS_KEY_HASH, testProtocol } from '../support/factories.js';

export { session } from '../case-management/support.js';
export type ReportingApp = CaseApp;

export const REPORTING = '/api/admin/v1/reporting';
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/** App dos indicadores: sessões reais (feature 006) e relógio das denúncias controlado (`REPORTS_CLOCK`). */
export async function createReportingApp(now = '2026-11-29T15:00:00.000Z'): Promise<ReportingApp> {
  const t = await createCaseApp();
  t.reportsClock.current = new Date(now);
  return t;
}

const CLOSED = ['CONCLUDED', 'INVALID', 'ARCHIVED'];
const WITH_DUE = ['RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION'];

export interface ReportSpec {
  receivedAt: Date;
  categoryId: string;
  reporterType?: 'EMPLOYEE' | 'PARTNER' | 'THIRD_PARTY';
  status?: string;
  outcome?: string | null;
  dueAt?: Date | null;
  closedAt?: Date | null;
  /** Primeira entrada em triagem no histórico. */
  triagedAt?: Date | null;
}

/**
 * Denúncia preparada direto no banco só com as colunas em claro que os indicadores leem, coerente com os CHECKs (D78,
 * D83): encerrada com `closed_at` e `retention_until`, `CONCLUDED` com desfecho, aguardando com prazo de resposta e
 * prazo da equipe só nos status com prazo. Os indicadores nunca leem o relato, então não há conteúdo cifrado.
 */
export async function insertReport(t: ReportingApp, spec: ReportSpec): Promise<string> {
  const status = spec.status ?? 'RECEIVED';
  const closed = CLOSED.includes(status);
  const closedAt = closed ? (spec.closedAt ?? new Date(spec.receivedAt.getTime() + DAY)) : null;
  const outcome = spec.outcome !== undefined ? spec.outcome : status === 'CONCLUDED' ? 'SUBSTANTIATED' : null;
  const [row] = (await t.ds.query(
    `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, status, outcome, received_at, due_at,
                          reply_due_at, closed_at, retention_until)
     VALUES ($1, $2, $3::reporter_type, $4, $5::report_status, $6::report_outcome, $7, $8, $9, $10, $11)
     RETURNING id::text AS id`,
    [
      testProtocol(),
      TEST_ACCESS_KEY_HASH,
      spec.reporterType ?? 'EMPLOYEE',
      spec.categoryId,
      status,
      outcome,
      spec.receivedAt,
      WITH_DUE.includes(status) ? (spec.dueAt ?? null) : null,
      status === 'AWAITING_REPORTER' ? new Date(spec.receivedAt.getTime() + 30 * DAY) : null,
      closedAt,
      closedAt ? new Date(closedAt.getTime() + 365 * DAY) : null,
    ],
  )) as Array<{ id: string }>;
  if (spec.triagedAt) {
    await t.ds.query(
      `INSERT INTO report_status_history (report_id, from_status, to_status, actor_type, created_at)
       VALUES ($1, 'RECEIVED', 'IN_TRIAGE', 'SYSTEM', $2)`,
      [row.id, spec.triagedAt],
    );
  }
  return row.id;
}

export async function insertMany(t: ReportingApp, count: number, spec: ReportSpec): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push(await insertReport(t, spec));
  return ids;
}

export const category = (t: ReportingApp, overrides: { name?: string; active?: boolean } = {}) =>
  createCategory(t.ds, overrides);

/** Instante em São Paulo (UTC−3, sem horário de verão desde 2019). */
export const sp = (local: string) => new Date(`${local}-03:00`);

export const get = (t: ReportingApp, who: { cookie: string }, path: string) =>
  request(t.app.getHttpServer()).get(`${REPORTING}${path}`).set('Cookie', who.cookie);

export async function reportingAudit(t: ReportingApp, action: string): Promise<Array<Record<string, unknown>>> {
  return (await t.ds.query(
    `SELECT action, resource_type::text, resource_id, actor_type::text, actor_user_id::text, metadata
       FROM audit_logs WHERE action = $1 ORDER BY id`,
    [action],
  )) as Array<Record<string, unknown>>;
}

/** Negações do usuário nos indicadores, esperando a escrita assíncrona do assinante da trilha assentar (até 3 s). */
export async function deniedCount(t: ReportingApp, userId: string): Promise<number> {
  const count = async () => {
    const [row] = (await t.ds.query(
      `SELECT count(*)::int AS n FROM audit_logs WHERE action = 'ACCESS_DENIED' AND actor_user_id = $1
          AND resource_type = 'reporting' AND metadata->>'code' = 'dashboard.read'`,
      [userId],
    )) as Array<{ n: number }>;
    return row.n;
  };
  let n = await count();
  for (const end = Date.now() + 3_000; n === 0 && Date.now() < end;) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    n = await count();
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  return count();
}
