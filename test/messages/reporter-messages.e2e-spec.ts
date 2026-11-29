import request from 'supertest';
import { vi } from 'vitest';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { ReporterSessions } from '../../src/modules/public-tracking/reporter-sessions.js';
import {
  auditFor,
  caseReport,
  DAY,
  historyRows,
  reportRow,
  settingsSnapshot,
  type CaseApp,
} from '../case-management/support.js';
import {
  createMessagesApp,
  ME_MESSAGES,
  ME_REPORT,
  messageRows,
  openBody,
  reporterToken,
  sendAsReporter,
} from './support.js';
import { markShredded } from '../support/factories.js';

const NO_STORE = /no-store/;

/**
 * Envio pelo denunciante (US1, MSG-01, research R1, D88): texto cifrado com a chave da denúncia, volta de
 * `AWAITING_REPORTER` com ator denunciante na mesma transação, recusa em encerrada pela `reporterCanReply`, trilha sem IP
 * nem user-agent e nada do texto fora da coluna cifrada.
 */
describe('POST /api/public/v1/me/messages (e2e)', () => {
  let t: CaseApp;

  beforeAll(async () => {
    t = await createMessagesApp();
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION'])(
    'em %s: 201 no formato público, texto só cifrado, status sem mudança, trilha do denunciante sem IP',
    async (status) => {
      const id = await caseReport(t, { status });
      const token = await reporterToken(t, id);
      const res = await sendAsReporter(t, token, { body: 'Sistema afetado: folha de pagamento XQZ' })
        .set('X-Forwarded-For', '203.0.113.9')
        .set('User-Agent', 'Navegador-XQZ')
        .set('Cookie', 'rastreio=XQZ')
        .expect(201);
      expect(res.headers['cache-control']).toMatch(NO_STORE);
      expect(Object.keys(res.body).sort()).toEqual(['author', 'body', 'id', 'sentOn']);
      expect(res.body).toMatchObject({ author: 'REPORTER', body: 'Sistema afetado: folha de pagamento XQZ' });
      expect(res.body.sentOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.body.id).toMatch(/^[A-Za-z0-9_-]{22}$/);

      const [row] = await messageRows(t, id);
      expect(row).toMatchObject({ author_type: 'REPORTER', author_user_id: null, read_at: null });
      expect(row.body_enc.toString('latin1')).not.toContain('XQZ');
      expect(await openBody(t, id, row.id, row.body_enc)).toBe('Sistema afetado: folha de pagamento XQZ');
      expect(res.body.id).not.toBe(row.id);
      expect((await reportRow(t, id)).status).toBe(status);

      const [audit] = await auditFor(t, row.id, ['MESSAGE_SENT']);
      expect(audit).toMatchObject({
        resource_type: 'message',
        actor_type: 'REPORTER',
        actor_user_id: null,
        ip: null,
        user_agent: null,
        metadata: { reportId: id },
      });
    },
  );

  it('em AWAITING_REPORTER: mensagem e volta para investigação na mesma transação, com ator denunciante', async () => {
    const id = await caseReport(t, { status: 'AWAITING_REPORTER' });
    const token = await reporterToken(t, id);
    const snap = await settingsSnapshot(t);
    await sendAsReporter(t, token, { body: 'Resposta ao pedido da equipe' }).expect(201);

    const row = await reportRow(t, id);
    expect(row.status).toBe('UNDER_INVESTIGATION');
    expect(row.reply_due_at).toBeNull();
    expect(row.due_at!.toISOString()).toBe(
      new Date(t.reportsClock.now().getTime() + snap['sla.investigationDays'] * DAY).toISOString(),
    );
    const [history] = await historyRows(t, id);
    expect(history).toMatchObject({
      from_status: 'AWAITING_REPORTER',
      to_status: 'UNDER_INVESTIGATION',
      actor_type: 'REPORTER',
      actor_user_id: null,
    });
    const [changed] = await auditFor(t, id, ['REPORT_STATUS_CHANGED']);
    expect(changed).toMatchObject({ actor_type: 'REPORTER', ip: null, user_agent: null });

    const report = await request(t.app.getHttpServer())
      .get(ME_REPORT)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(report.body).toMatchObject({ status: 'IN_REVIEW', canReply: true });

    // Segunda mensagem: só gravada, sem nova mudança de status.
    await sendAsReporter(t, token, { body: 'Mais um detalhe' }).expect(201);
    expect(await historyRows(t, id)).toHaveLength(1);
    expect(await messageRows(t, id)).toHaveLength(2);
  });

  it.each(['CONCLUDED', 'INVALID', 'ARCHIVED'])('em %s: 409 REPORT_CLOSED sem gravar nem auditar', async (status) => {
    const id = await caseReport(t, { status });
    const token = await reporterToken(t, id);
    const res = await sendAsReporter(t, token, { body: 'Tarde demais XQZ' }).expect(409);
    expect(res.body.code).toBe('REPORT_CLOSED');
    expect(res.headers['cache-control']).toMatch(NO_STORE);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(await messageRows(t, id)).toHaveLength(0);
    const [{ count }] = (await t.ds.query(
      `SELECT count(*)::int AS count FROM audit_logs WHERE action = 'MESSAGE_SENT' AND metadata->>'reportId' = $1`,
      [id],
    )) as Array<{ count: number }>;
    expect(count).toBe(0);
  });

  it.each([
    ['vazio', { body: '' }],
    ['só espaços', { body: '   \n ' }],
    ['5.001 caracteres', { body: 'a'.repeat(5001) }],
    ['5.001 caracteres com vários bytes', { body: `${'é'.repeat(5000)}😀` }],
    ['sem o campo', {}],
    ['campo a mais', { body: 'ok', extra: 'XQZ' }],
    ['tipo errado', { body: 123 }],
  ])('400 sem eco: %s', async (_name, body) => {
    const id = await caseReport(t);
    const token = await reporterToken(t, id);
    const res = await sendAsReporter(t, token, body).expect(400);
    expect(res.headers['cache-control']).toMatch(NO_STORE);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(JSON.stringify(res.body)).not.toContain('éé');
    expect(await messageRows(t, id)).toHaveLength(0);
  });

  it('aceita 5.000 caracteres com vários bytes (o limite conta caracteres; o portal, mais estrito, conta UTF-16)', async () => {
    const id = await caseReport(t);
    const token = await reporterToken(t, id);
    const body = `${'ã'.repeat(4999)}😀`;
    expect(Array.from(body)).toHaveLength(5000);
    await sendAsReporter(t, token, { body }).expect(201);
  });

  it('401 igual sem credencial, desconhecida, encerrada ou de denúncia expurgada', async () => {
    const id = await caseReport(t);
    const sessions = t.app.get(ReporterSessions);
    const revoked = await sessions.issue(id);
    await sessions.revoke((await sessions.resolve(revoked.token))!.tokenKey);
    const shredded = await caseReport(t, { status: 'ARCHIVED' });
    const shreddedToken = await reporterToken(t, shredded);
    await markShredded(t.ds, shredded);

    const bodies = [];
    for (const auth of [undefined, `Bearer ${'A'.repeat(43)}`, `Bearer ${revoked.token}`, `Bearer ${shreddedToken}`]) {
      const req = request(t.app.getHttpServer()).post(ME_MESSAGES);
      if (auth) req.set('Authorization', auth);
      const res = await req.send({ body: 'XQZ' }).expect(401);
      expect(res.headers['cache-control']).toMatch(NO_STORE);
      bodies.push({ code: res.body.code, message: res.body.message });
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(bodies[0].code).toBe('REPORTER_UNAUTHORIZED');
  });

  it('cofre indisponível: 503 sem gravar; trilha falhando desfaz mensagem e transição', async () => {
    const id = await caseReport(t, { status: 'AWAITING_REPORTER' });
    const token = await reporterToken(t, id);
    vi.spyOn(t.app.get<KeyService>(KEY_SERVICE), 'decryptDataKey').mockRejectedValueOnce(
      new KeyServiceUnavailableError('unreachable'),
    );
    await sendAsReporter(t, token, { body: 'Cofre fora XQZ' }).expect(503);
    expect(await messageRows(t, id)).toHaveLength(0);

    const audit = t.app.get(AuditService);
    const original = audit.record.bind(audit);
    vi.spyOn(audit, 'record').mockImplementation(async (entry, manager) => {
      if (entry.action === 'MESSAGE_SENT') throw new Error('falha forçada da trilha');
      return original(entry, manager);
    });
    await sendAsReporter(t, token, { body: 'Trilha fora XQZ' }).expect(500);
    expect(await messageRows(t, id)).toHaveLength(0);
    expect((await reportRow(t, id)).status).toBe('AWAITING_REPORTER');
    expect(await historyRows(t, id)).toHaveLength(0);
  });
});
