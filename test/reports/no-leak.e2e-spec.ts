import request from 'supertest';
import { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { canonicalAccessKey, ReportCredentials } from '../../src/modules/reports/protocol.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';

const PUBLIC_URL = '/api/public/v1/reports';
const ADMIN_URL = '/api/admin/v1/reports';

/** Marcadores curtos: bibliotecas truncam mensagens e escondem vazamento parcial (AGENTS.md). */
const SHORT = ['XQZ', 'QZX7'];
/** Um marcador longo por campo de texto, para saber de onde veio um vazamento. */
const LONG = {
  description: 'MARCADORDESCRICAO8F3K',
  location: 'MARCADORLOCAL8F3K',
  affectedSystems: 'MARCADORSISTEMAS8F3K',
  howKnown: 'MARCADORCOMOSOUBE8F3K',
  evidenceNotes: 'MARCADOREVIDENCIAS8F3K',
  involvedName: 'MARCADORNOMEENVOLVIDO8F3K',
  involvedRole: 'MARCADORPAPELENVOLVIDO8F3K',
};
const LONG_VALUES = Object.values(LONG);
const ALL_MARKERS = [...SHORT, ...LONG_VALUES];
const field = (marker: string) => `${marker} XQZ QZX7 ${marker}`;

const BODY = {
  reporterType: 'EMPLOYEE',
  categoryCode: 'DATA_LEAK',
  description: `${field(LONG.description)} `.repeat(4),
  occurredOn: '2026-11',
  location: field(LONG.location),
  affectedSystems: field(LONG.affectedSystems),
  dataTypes: ['PERSONAL'],
  involved: [{ name: field(LONG.involvedName), role: field(LONG.involvedRole) }, { name: 'XQZ' }],
  howKnown: field(LONG.howKnown),
  evidenceNotes: field(LONG.evidenceNotes),
};

/**
 * Colunas de texto com valores aleatórios codificados (base32 Crockford, base64, PHC): podem conter `XQZ` por acaso.
 * Nelas só os marcadores longos são procurados; o restante do banco é varrido também pelos curtos.
 */
const RANDOM_ENCODED_COLUMN = /(hash|protocol|token|secret|nonce|salt|signature|_enc$|_key$)/;
/** Id da sessão (`@nestjs/authentication`): texto aleatório na coluna `id`. */
const RANDOM_ENCODED_TABLE_COLUMN = new Set(['sessions.id']);
const isRandomEncoded = (table: string, column: string) =>
  RANDOM_ENCODED_COLUMN.test(column) || RANDOM_ENCODED_TABLE_COLUMN.has(`${table}.${column}`);

/** Protocolos forçados para esgotar as tentativas por colisão; vazio = sorteio normal. */
const forced: string[] = [];
const real = new ReportCredentials();
const credentials = { protocol: () => forced.shift() ?? real.protocol(), accessKey: () => real.accessKey() };

/**
 * Prova de que nenhum conteúdo vaza (US5, REP-05, SC-004, R11): o relato e a chave do denunciante não aparecem em log,
 * na trilha, em respostas de erro, na caixa nem em nenhuma coluna em claro do banco; a trilha do denunciante não
 * guarda IP nem user-agent. O único lugar com o relato em claro é a resposta do detalhe para quem está no escopo.
 */
describe('Denúncias: nenhum conteúdo vaza (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let ds: DataSource;
  let manager: StaffSession;
  let accessKey: string;
  let reportId: string;
  const errorBodies: Array<[string, unknown]> = [];
  const send = (body: object) =>
    request(t.app.getHttpServer())
      .post(PUBLIC_URL)
      .set('X-Forwarded-For', '203.0.113.9')
      .set('User-Agent', 'Navegador-XQZ/1.0')
      .set('Cookie', 'sid=XQZ')
      .send(body);
  const expectClean = (label: string, text: string, markers: readonly string[] = ALL_MARKERS) => {
    for (const marker of markers) expect(text, `${label} contém ${marker}`).not.toContain(marker);
  };

  beforeAll(async () => {
    t = await createUsersApp(undefined, { overrides: [{ provide: ReportCredentials, useValue: credentials }] });
    ds = t.app.get(DataSource);
    manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
    t.logs.clear();

    // Envio bem-sucedido, com cabeçalhos que não podem ser registrados.
    const created = await send(BODY).expect(201);
    accessKey = created.body.accessKey as string;
    const [row] = (await ds.query(`SELECT id::text AS id FROM reports WHERE protocol = $1`, [
      created.body.protocol,
    ])) as Array<{ id: string }>;
    reportId = row.id;

    // Erros forçados no envio.
    errorBodies.push([
      'campo extra',
      (await send({ ...BODY, identity: { name: field('XQZ'), cpf: field('XQZ') } }).expect(400)).body,
    ]);
    errorBodies.push([
      'descrição longa demais',
      (await send({ ...BODY, description: field(LONG.description).repeat(400) }).expect(400)).body,
    ]);
    errorBodies.push([
      'envolvido longo demais',
      (await send({ ...BODY, involved: [{ name: 'XQZ'.repeat(70) }] }).expect(400)).body,
    ]);
    errorBodies.push(['categoria inexistente', (await send({ ...BODY, categoryCode: 'XQZ_QZX7' }).expect(400)).body]);
    const keys = t.app.get<KeyService>(KEY_SERVICE);
    vi.spyOn(keys, 'generateDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    errorBodies.push(['cofre fora', (await send(BODY).expect(503)).body]);
    forced.push(created.body.protocol, created.body.protocol, created.body.protocol);
    errorBodies.push(['colisão esgotada', (await send(BODY).expect(409)).body]);
    forced.length = 0;

    // Leitura pela equipe: caixa e detalhe; depois um detalhe com o conteúdo adulterado.
    const second = await send(BODY).expect(201);
    const [tampered] = (await ds.query(`SELECT id::text AS id FROM reports WHERE protocol = $1`, [
      second.body.protocol,
    ])) as Array<{ id: string }>;
    await ds.query(
      `UPDATE reports SET content_enc = set_byte(content_enc, 40, (get_byte(content_enc, 40) + 1) % 256) WHERE id = $1`,
      [tampered.id],
    );
    const server = t.app.getHttpServer();
    errorBodies.push([
      'detalhe adulterado',
      (await request(server).get(`${ADMIN_URL}/${tampered.id}`).set('Cookie', manager.cookie).expect(500)).body,
    ]);
  }, 180_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await t?.close();
  });

  it('o detalhe devolve o relato a quem está no escopo (prova de que os marcadores foram gravados)', async () => {
    const res = await request(t.app.getHttpServer())
      .get(`${ADMIN_URL}/${reportId}`)
      .set('Cookie', manager.cookie)
      .expect(200);
    const text = JSON.stringify(res.body.content);
    for (const marker of ALL_MARKERS) expect(text).toContain(marker);
    expect(JSON.stringify(res.body)).not.toContain(accessKey);
  });

  it('respostas de erro forçado não citam o relato', () => {
    expect(errorBodies.map(([label]) => label)).toHaveLength(7);
    for (const [label, body] of errorBodies) expectClean(label, JSON.stringify(body));
  });

  it('a caixa não traz nada do relato nem a chave', async () => {
    const res = await request(t.app.getHttpServer())
      .get(ADMIN_URL)
      .query({ limit: 100 })
      .set('Cookie', manager.cookie)
      .expect(200);
    expect((res.body.items as Array<{ id: string }>).map((i) => i.id)).toContain(reportId);
    expectClean('caixa', JSON.stringify(res.body), [...ALL_MARKERS, accessKey, canonicalAccessKey(accessKey)]);
  });

  it('nenhuma linha de log tem o relato, a chave, o IP ou o user-agent', () => {
    const logs = t.logs.text();
    expect(logs.length).toBeGreaterThan(0);
    expectClean('logs', logs, [...ALL_MARKERS, accessKey, canonicalAccessKey(accessKey), '203.0.113.9', 'Navegador']);
  });

  it('a trilha inteira (todas as colunas, metadata inclusa) não tem relato nem chave; denunciante sem IP e UA', async () => {
    const rows = (await ds.query(`SELECT row_to_json(a)::text AS row FROM audit_logs a`)) as Array<{ row: string }>;
    expect(rows.length).toBeGreaterThan(0);
    expectClean('audit_logs', rows.map((r) => r.row).join('\n'), [
      ...ALL_MARKERS,
      accessKey,
      canonicalAccessKey(accessKey),
    ]);
    const reporter = (await ds.query(`SELECT ip, user_agent FROM audit_logs WHERE actor_type = 'REPORTER'`)) as Array<{
      ip: string | null;
      user_agent: string | null;
    }>;
    expect(reporter.length).toBeGreaterThan(0);
    for (const row of reporter) expect(row).toEqual({ ip: null, user_agent: null });
  });

  it('nenhuma tabela do schema public guarda relato ou chave em claro (bytea comparado como bytes)', async () => {
    const columns = (await ds.query(
      `SELECT c.table_name, c.column_name, c.data_type
         FROM information_schema.columns c
         JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
        WHERE c.table_schema = 'public' AND tb.table_type = 'BASE TABLE'
          -- O lacre da identificação não é legível pelo app_runtime (feature 014, D102); a varredura dele é a do
          -- test/identity-vault/no-leak.e2e-spec.ts, com outro perfil.
          AND has_column_privilege(format('%I.%I', c.table_schema, c.table_name), c.column_name, 'SELECT')
        ORDER BY c.table_name, c.column_name`,
    )) as Array<{ table_name: string; column_name: string; data_type: string }>;
    expect(columns.some((c) => c.table_name === 'reports' && c.column_name === 'content_enc')).toBe(true);

    const secrets = [accessKey, canonicalAccessKey(accessKey)];
    const found: string[] = [];
    for (const { table_name: table, column_name: column, data_type: type } of columns) {
      const ident = `"${table}"."${column}"`;
      const from = `FROM "${table}"`;
      if (type === 'bytea') {
        // Bytes aleatórios podem formar 3 letras por acaso: em binário, só os marcadores longos e a chave.
        for (const marker of [...LONG_VALUES, ...secrets]) {
          const [hit] = (await ds.query(
            `SELECT count(*)::int AS n ${from} WHERE position(convert_to($1, 'UTF8') IN ${ident}) > 0`,
            [marker],
          )) as Array<{ n: number }>;
          if (hit.n > 0) found.push(`${table}.${column}: ${marker}`);
        }
        continue;
      }
      const markers = isRandomEncoded(table, column) ? [...LONG_VALUES, ...secrets] : [...ALL_MARKERS, ...secrets];
      const [hit] = (await ds.query(
        `SELECT array_agg(m) AS hits FROM unnest($1::text[]) AS m
          WHERE EXISTS (SELECT 1 ${from} WHERE ${ident}::text LIKE '%' || m || '%')`,
        [markers],
      )) as Array<{ hits: string[] | null }>;
      for (const marker of hit.hits ?? []) found.push(`${table}.${column}: ${marker}`);
    }
    // O cookie de teste `sid=XQZ` e o UA nunca chegam ao banco: entram na varredura pelos marcadores curtos.
    expect(found).toEqual([]);
  });
});
