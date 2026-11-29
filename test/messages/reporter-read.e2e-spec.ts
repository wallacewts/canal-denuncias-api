import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { newRecordId } from '../../src/modules/crypto/record-id.js';
import { auditFor, caseReport, HOUR, session, type CaseApp } from '../case-management/support.js';
import { createMessage } from '../support/factories.js';
import { expectNoTimeOfDay } from '../support/reporter-dates.js';
import type { StaffSession } from '../users/support.js';
import { createMessagesApp, messageRows, readAsReporter, reporterToken, sealBody, sendAsReporter } from './support.js';

const NO_STORE = /no-store/;

/**
 * Leitura pelo denunciante (US2, MSG-02, research R3, R4, D87, D91): conversa inteira em ordem, autor em código, só a
 * data, id opaco e estável, marcação das mensagens da equipe como lidas e `MESSAGES_VIEWED` antes da resposta.
 */
describe('GET /api/public/v1/me/messages (e2e)', () => {
  let t: CaseApp;
  let analyst: StaffSession;

  beforeAll(async () => {
    t = await createMessagesApp();
    analyst = await session(t, Role.ANALYST);
    await t.ds.query(`UPDATE users SET name = 'Analista Nome-Marcador XQZ' WHERE id = $1`, [analyst.id]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Mensagem com corpo cifrado de verdade, no instante dado. */
  async function message(reportId: string, author: 'REPORTER' | 'STAFF', text: string, createdAt: Date) {
    const id = newRecordId();
    const sealed = await sealBody(t, reportId, id, text);
    await createMessage(t.ds, {
      id,
      reportId,
      authorType: author,
      authorUserId: author === 'STAFF' ? analyst.id : null,
      createdAt,
      sealed,
    });
    return id;
  }

  it('conversa em ordem, chaves exatas, autor em código, só a data e nenhum horário, nome ou id interno', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const token = await reporterToken(t, id);
    // 02:30 UTC de 29/11 ainda é 28/11 em America/Sao_Paulo.
    const ids = [
      await message(id, 'STAFF', 'Recebemos sua denúncia', new Date('2026-11-27T13:00:00.000Z')),
      await message(id, 'REPORTER', 'Obrigado', new Date('2026-11-28T15:00:00.000Z')),
      await message(id, 'STAFF', 'Qual sistema foi afetado?', new Date('2026-11-29T02:30:00.000Z')),
    ];
    t.reportsClock.current = new Date('2026-11-29T05:00:00.000Z');
    const sent = await sendAsReporter(t, token, { body: 'Folha de pagamento' }).expect(201);
    const res = await readAsReporter(t, token).expect(200);
    expect(res.headers['cache-control']).toMatch(NO_STORE);
    expect(Object.keys(res.body)).toEqual(['items']);
    expect(
      res.body.items.map((m: { author: string; body: string; sentOn: string }) => [m.author, m.body, m.sentOn]),
    ).toEqual([
      ['TEAM', 'Recebemos sua denúncia', '2026-11-27'],
      ['REPORTER', 'Obrigado', '2026-11-28'],
      ['TEAM', 'Qual sistema foi afetado?', '2026-11-28'],
      ['REPORTER', 'Folha de pagamento', sent.body.sentOn],
    ]);
    for (const item of res.body.items) expect(Object.keys(item).sort()).toEqual(['author', 'body', 'id', 'sentOn']);
    expect(res.body.items.at(-1)).toEqual(sent.body);

    // Teste do backlog: só o corpo (o cabeçalho HTTP `Date` fica de fora) e sem nada do qual sair o instante.
    // Datas pelo formato exato e horário procurado só fora dos ids opacos, que são aleatórios (D124).
    for (const body of [res.body, sent.body]) expectNoTimeOfDay(body, { dates: ['sentOn'], ids: ['id'] });
    for (const raw of [JSON.stringify(res.body), JSON.stringify(sent.body)]) {
      expect(raw).not.toContain('Nome-Marcador');
      expect(raw).not.toContain(analyst.id);
      for (const internal of [...ids, ...(await messageRows(t, id)).map((r) => r.id)]) {
        expect(raw).not.toContain(internal);
      }
    }
  });

  it('id igual em duas leituras; marca as da equipe como lidas uma vez, as do denunciante não', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    const token = await reporterToken(t, id);
    await message(id, 'STAFF', 'Pergunta', t.reportsClock.now());
    await message(id, 'REPORTER', 'Resposta', t.reportsClock.now());
    const first = await readAsReporter(t, token).expect(200);
    const rowsAfterFirst = await messageRows(t, id);
    const team = rowsAfterFirst.find((r) => r.author_type === 'STAFF')!;
    const own = rowsAfterFirst.find((r) => r.author_type === 'REPORTER')!;
    expect(team.read_at).not.toBeNull();
    expect(own.read_at).toBeNull();

    const second = await readAsReporter(t, token).expect(200);
    expect(second.body).toEqual(first.body);
    const rowsAfterSecond = await messageRows(t, id);
    expect(rowsAfterSecond.find((r) => r.author_type === 'STAFF')!.read_at).toEqual(team.read_at);

    const viewed = await auditFor(t, id, ['MESSAGES_VIEWED']);
    expect(viewed.map((a) => a.metadata)).toEqual([
      { count: 2, marked: 1 },
      { count: 2, marked: 0 },
    ]);
    expect(viewed[0]).toMatchObject({ actor_type: 'REPORTER', actor_user_id: null, ip: null, user_agent: null });
  });

  it('encerrada: 200 com a conversa; vazia: lista vazia', async () => {
    const closed = await caseReport(t, { status: 'CONCLUDED' });
    await message(closed, 'STAFF', 'Concluímos', t.reportsClock.now());
    const res = await readAsReporter(t, await reporterToken(t, closed)).expect(200);
    expect(res.body.items).toHaveLength(1);

    const empty = await caseReport(t);
    expect((await readAsReporter(t, await reporterToken(t, empty)).expect(200)).body).toEqual({ items: [] });
  });

  it('trilha falhando: nenhuma conversa e nada marcado como lido', async () => {
    const id = await caseReport(t);
    const token = await reporterToken(t, id);
    await message(id, 'STAFF', 'Pergunta XQZ', t.reportsClock.now());
    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada da trilha'));
    const res = await readAsReporter(t, token).expect(500);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect((await messageRows(t, id))[0].read_at).toBeNull();
  });

  it('acima de 2.000 mensagens: erro genérico, sem decifrar', async () => {
    const id = await caseReport(t);
    const token = await reporterToken(t, id);
    await t.ds.query(
      `INSERT INTO messages (report_id, author_type, body_enc, created_at)
       SELECT $1, 'REPORTER', '\\x00'::bytea, now() + make_interval(secs => g) FROM generate_series(1, 2001) g`,
      [id],
    );
    const keys = vi.spyOn(t.app.get<KeyService>(KEY_SERVICE), 'decryptDataKey');
    await readAsReporter(t, token).expect(500);
    expect(keys).not.toHaveBeenCalled();
  });

  it('a mensagem da equipe chega ao denunciante só com o código, mesmo depois de a pessoa mudar de nome', async () => {
    const id = await caseReport(t);
    const token = await reporterToken(t, id);
    t.reportsClock.advance(HOUR);
    await message(id, 'STAFF', 'Oi', t.reportsClock.now());
    const res = await readAsReporter(t, token).expect(200);
    expect(res.body.items[0].author).toBe('TEAM');
  });
});
