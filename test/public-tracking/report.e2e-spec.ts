import request from 'supertest';
import { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import { addStatusHistory, createBareReport, createCategory, createUser } from '../support/factories.js';
import { expectNoTimeOfDay } from '../support/reporter-dates.js';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, REPORT_URL } from './support.js';

const INTERNAL = /IN_TRIAGE|UNDER_INVESTIGATION|INVALID|ARCHIVED/;
const KEYS = ['canReply', 'category', 'outcome', 'receivedOn', 'replyDeadline', 'status', 'timeline'];
const at = (iso: string) => new Date(iso);

/**
 * Andamento para o denunciante (US3, PUB-03, FR-011 a FR-019, SC-005; D77): status público em código, desfecho só em
 * CONCLUDED, prazo de resposta gravado só em AWAITING_REPORTER, linha do tempo só com datas, `canReply`; nada interno,
 * nenhum horário, nenhum nome; um `REPORTER_REPORT_VIEWED` por consulta.
 */
describe('GET /api/public/v1/me/report (e2e)', () => {
  let t: TestApp;
  let ds: DataSource;
  let sessions: ReporterSessions;
  let category: { id: string; code: string; name: string };

  const get = (token: string) => request(t.app.getHttpServer()).get(REPORT_URL).set('Authorization', `Bearer ${token}`);
  const tokenFor = async (reportId: string) => (await sessions.issue(reportId)).token;
  /** Consulta o andamento com uma credencial nova da denúncia. */
  const view = async (reportId: string, status = 200) => get(await tokenFor(reportId)).expect(status);
  /** Denúncia preparada com histórico (recebida em 18/11, 10h de São Paulo). */
  const prepare = async (options: Parameters<typeof createBareReport>[1], history: Array<{ to: string; at: Date }>) => {
    const { id } = await createBareReport(ds, {
      categoryId: category.id,
      receivedAt: at('2026-11-18T13:00:00Z'),
      ...options,
    });
    await addStatusHistory(ds, id, [{ to: 'RECEIVED', at: at('2026-11-18T13:00:00Z') }, ...history]);
    return id;
  };

  beforeAll(async () => {
    t = await createTrackingApp();
    ds = t.app.get(DataSource);
    sessions = t.app.get(ReporterSessions);
    // Código fixo e sem dígitos: a busca de horário nos valores não depende de valor aleatório (D124).
    category = await createCategory(ds, { code: 'VAZAMENTO_TESTE', name: 'Vazamento de teste' });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recebida: chaves exatas, datas sem hora, categoria e canReply; sem cache', async () => {
    const id = await prepare({}, []);
    const res = await view(id);
    expect(Object.keys(res.body).sort()).toEqual(KEYS);
    expect(res.body).toEqual({
      status: 'RECEIVED',
      outcome: null,
      replyDeadline: null,
      category: { code: category.code, name: 'Vazamento de teste' },
      receivedOn: '2026-11-18',
      timeline: [{ on: '2026-11-18', status: 'RECEIVED' }],
      canReply: true,
    });
    expect(res.headers['cache-control']).toContain('no-store');
  });

  it.each([
    ['IN_TRIAGE', {}, 'IN_REVIEW', null, true],
    ['UNDER_INVESTIGATION', {}, 'IN_REVIEW', null, true],
    ['INVALID', {}, 'CLOSED', null, false],
    ['CONCLUDED', { outcome: 'SUBSTANTIATED' }, 'CONCLUDED', 'SUBSTANTIATED', false],
    ['ARCHIVED', { outcome: 'PARTIALLY_SUBSTANTIATED' }, 'CONCLUDED', 'PARTIALLY_SUBSTANTIATED', false],
    ['ARCHIVED', {}, 'CLOSED', null, false],
  ] as const)('%s %j → %s, desfecho %s, canReply %s', async (status, extra, expected, outcome, canReply) => {
    const id = await prepare({ status, ...extra }, [{ to: status, at: at('2026-11-20T13:00:00Z') }]);
    const res = await view(id);
    expect(res.body).toMatchObject({ status: expected, outcome, replyDeadline: null, canReply });
    expect(JSON.stringify(res.body)).not.toMatch(INTERNAL);
  });

  it('aguardando o denunciante: prazo gravado, só a data (mesmo vencido), canReply verdadeiro', async () => {
    const id = await prepare({ status: 'AWAITING_REPORTER', replyDueAt: at('2026-12-06T01:30:00Z') }, [
      { to: 'IN_TRIAGE', at: at('2026-11-19T13:00:00Z') },
      { to: 'UNDER_INVESTIGATION', at: at('2026-11-20T13:00:00Z') },
      { to: 'AWAITING_REPORTER', at: at('2026-11-25T13:00:00Z') },
    ]);
    const res = await view(id);
    expect(res.body).toMatchObject({
      status: 'AWAITING_REPORTER',
      replyDeadline: '2026-12-05',
      canReply: true,
      timeline: [
        { on: '2026-11-18', status: 'RECEIVED' },
        { on: '2026-11-19', status: 'IN_REVIEW' },
        { on: '2026-11-25', status: 'AWAITING_REPORTER' },
      ],
    });
    const overdue = await prepare({ status: 'AWAITING_REPORTER', replyDueAt: at('2026-11-01T12:00:00Z') }, [
      { to: 'AWAITING_REPORTER', at: at('2026-10-01T12:00:00Z') },
    ]);
    expect((await view(overdue)).body).toMatchObject({ replyDeadline: '2026-11-01', canReply: true });
  });

  it('nenhum horário, protocolo, id, responsável, prioridade ou relato na resposta', async () => {
    const analyst = await createUser(ds, { roles: [], name: 'Analista XQZ Silva' });
    const id = await prepare({ status: 'UNDER_INVESTIGATION', assignedToId: analyst.id, priority: 'HIGH' }, [
      { to: 'UNDER_INVESTIGATION', at: at('2026-11-20T13:00:00Z') },
    ]);
    const [{ protocol }] = (await ds.query(`SELECT protocol FROM reports WHERE id = $1`, [id])) as Array<{
      protocol: string;
    }>;
    const res = await view(id);
    const raw = res.text;
    expectNoTimeOfDay(res.body, { dates: ['receivedOn', 'replyDeadline', 'on'], ids: [] });
    for (const forbidden of [protocol, id, analyst.id, 'XQZ', 'HIGH', 'priority', 'assigned', 'description']) {
      expect(raw).not.toContain(forbidden);
    }
  });

  it('categoria desativada depois do envio continua aparecendo', async () => {
    const inactive = await createCategory(ds, { name: 'Categoria antiga' });
    const { id } = await createBareReport(ds, { categoryId: inactive.id });
    await addStatusHistory(ds, id, [{ to: 'RECEIVED', at: new Date() }]);
    await ds.query(`UPDATE categories SET active = false WHERE id = $1`, [inactive.id]);
    expect((await view(id)).body.category).toEqual({ code: inactive.code, name: 'Categoria antiga' });
  });

  it('cada consulta grava um REPORTER_REPORT_VIEWED (id, denunciante, sem IP nem user-agent)', async () => {
    const id = await prepare({}, []);
    const { token } = await sessions.issue(id);
    for (let i = 0; i < 2; i++) {
      await request(t.app.getHttpServer())
        .get(REPORT_URL)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Forwarded-For', '203.0.113.9')
        .set('User-Agent', 'XQZ/1.0')
        .expect(200);
    }
    const rows = await ds.query(
      `SELECT actor_type, resource_type, resource_id, ip, user_agent, metadata FROM audit_logs
        WHERE action = 'REPORTER_REPORT_VIEWED' AND resource_id = $1`,
      [id],
    );
    expect(rows).toEqual([
      { actor_type: 'REPORTER', resource_type: 'report', resource_id: id, ip: null, user_agent: null, metadata: null },
      { actor_type: 'REPORTER', resource_type: 'report', resource_id: id, ip: null, user_agent: null, metadata: null },
    ]);
  });

  it('falha ao gravar a trilha: 500 genérico, sem andamento', async () => {
    const id = await prepare({}, []);
    const token = await tokenFor(id);
    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada'));
    const res = await get(token).expect(500);
    expect(res.body.statusCode).toBe(500);
    expect(res.body.timeline).toBeUndefined();
  });
});
