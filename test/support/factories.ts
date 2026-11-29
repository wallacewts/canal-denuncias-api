import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { ReporterType } from '../../src/common/enums/reporter-type.enum.js';
import type { Role } from '../../src/common/enums/role.enum.js';
import { DataKeyService } from '../../src/modules/crypto/data-key.service.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { RecordCipher } from '../../src/modules/crypto/record-cipher.service.js';
import { newRecordId } from '../../src/modules/crypto/record-id.js';
import { Category } from '../../src/modules/catalog/entities/category.entity.js';
import type { ReportContentV1 } from '../../src/modules/reports/report-content.js';
import { Report } from '../../src/modules/reports/entities/report.entity.js';
import { User } from '../../src/modules/users/entities/user.entity.js';

let sequence = 0;
const unique = () => `${Date.now().toString(36)}${(sequence++).toString(36)}${randomBytes(2).toString('hex')}`;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Status encerrados: com `closed_at` e `retention_until` obrigatórios (CHECKs da feature 011, D83). */
const CLOSED_STATUSES = ['CONCLUDED', 'INVALID', 'ARCHIVED'];

/** Protocolo válido para o CHECK do banco (`DV-XXXXX-XXXXX`, Crockford), sorteado: só para dados de teste. */
export function testProtocol(): string {
  const part = () => Array.from(randomBytes(5), (b) => CROCKFORD[b % 32]).join('');
  return `DV-${part()}-${part()}`;
}

/**
 * Hash argon2id fixo (formato PHC) de uma chave que nenhum teste usa: cumpre o CHECK `$argon2id$` sem gastar um hash
 * por denúncia de teste. Nenhuma chave real confere com ele.
 */
export const TEST_ACCESS_KEY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$8n8si5TeaPdG4myFfEI18Q$askEkd0wIgJC1pQdLjPm3iWvrAT4x9pWGXjPRtHfx0o';

/** Usuário da equipe com perfis. O hash é um marcador: o login real chega com a feature de auth. */
export async function createUser(
  ds: DataSource,
  options: { roles: Role[]; name?: string; email?: string } = { roles: [] },
): Promise<User> {
  const repo = ds.getRepository(User);
  const id = unique();
  const saved = await repo.save(
    repo.create({
      name: options.name ?? `Usuário ${id}`,
      email: options.email ?? `usuario.${id}@teste.local`,
      passwordHash: '$test$sem-login',
      roles: options.roles.map((role) => ({ role })),
    }),
  );
  return repo.findOneOrFail({ where: { id: saved.id }, relations: { roles: true } });
}

export async function createCategory(ds: DataSource, overrides: Partial<Category> = {}): Promise<Category> {
  const repo = ds.getRepository(Category);
  const code = `TESTE_${unique()}`.toUpperCase().slice(0, 40);
  return repo.save(repo.create({ code, name: `Categoria ${code}`, ...overrides }));
}

/** Serviços do CryptoModule usados pelas factories (a mesma camada que os módulos usam). */
export interface CryptoDeps {
  dataKeys: DataKeyService;
  records: RecordCipher;
}

export function cryptoDeps(app: INestApplication): CryptoDeps {
  return { dataKeys: app.get(DataKeyService), records: app.get(RecordCipher) };
}

/**
 * Denúncia com o relato cifrado exatamente como a API vai gravar (pendência I3 da 001, resolvida na 002): id gerado
 * na aplicação, DEK nova da report-kek, conteúdo selado pelo `RecordCipher` com o contexto `reports.content_enc:<id>`
 * e só a DEK protegida em `wrapped_dek`. O Vault é chamado antes da gravação, nunca dentro de transação.
 */
export async function createEncryptedReport(
  ds: DataSource,
  crypto: CryptoDeps,
  content: ReportContentV1,
  overrides: Partial<Pick<Report, 'reporterType' | 'categoryId' | 'status'>> = {},
): Promise<{ report: Report }> {
  const id = newRecordId();
  const categoryId = overrides.categoryId ?? (await createCategory(ds)).id;
  const ctx = encryptionContext('reports.content_enc', id);
  const { result: contentEnc, wrapped } = await crypto.dataKeys.createReportKey((dek) =>
    crypto.records.sealJson(dek, ctx, content),
  );
  const repo = ds.getRepository(Report);
  await repo.insert({
    id,
    protocol: testProtocol(),
    accessKeyHash: TEST_ACCESS_KEY_HASH,
    reporterType: overrides.reporterType ?? ReporterType.EMPLOYEE,
    categoryId,
    ...(overrides.status ? { status: overrides.status } : {}),
    // CHECK de equivalência (feature 010, D78): aguardando o denunciante sempre com prazo de resposta.
    ...(overrides.status === 'AWAITING_REPORTER' ? { replyDueAt: defaultReplyDueAt() } : {}),
    wrappedDek: Buffer.from(wrapped, 'utf8'),
    contentEnc,
  });
  return { report: await repo.findOneByOrFail({ id }) };
}

/**
 * Simula o expurgo de uma denúncia já gravada (feature 016, D113, D118), coerente com os CHECKs: relato e chave de dados
 * nulos (crypto-shredding), hash da chave trocado pelo marcador e `shredded_at` preenchido, numa só instrução. As linhas
 * filhas (mensagens, anexos...) ficam como estão: quem precisa do expurgo completo usa o `RetentionPurgeService`.
 */
export async function markShredded(ds: DataSource, reportId: string, at: Date = new Date()): Promise<void> {
  await ds.query(
    `UPDATE reports SET shredded_at = $2, content_enc = NULL, wrapped_dek = NULL, access_key_hash = 'SHREDDED'
      WHERE id = $1`,
    [reportId, at],
  );
}

/**
 * Denúncia SEM conteúdo cifrado, só com o que as regras de acesso leem (feature 007): atribuição e expurgo. As
 * políticas nunca leem o relato, então o teste não precisa do Vault.
 */
export async function createBareReport(
  ds: DataSource,
  options: {
    assignedToId?: string | null;
    shreddedAt?: Date | null;
    categoryId?: string;
    /** Caixa de denúncias (feature 009): prazo, status e prioridade preparados. */
    dueAt?: Date | null;
    status?: string;
    priority?: string | null;
    /** Acompanhamento (feature 010): desfecho, prazo de resposta e recebimento preparados. */
    outcome?: string | null;
    replyDueAt?: Date | null;
    receivedAt?: Date;
    /** Gestão do caso (feature 011, D83): encerramento e expurgo; preenchidos sozinhos nos status encerrados. */
    closedAt?: Date | null;
    retentionUntil?: Date | null;
  } = {},
): Promise<{ id: string }> {
  const categoryId = options.categoryId ?? (await createCategory(ds)).id;
  // CHECK de equivalência (D78): em AWAITING_REPORTER, o prazo de resposta é obrigatório.
  const replyDueAt =
    options.replyDueAt !== undefined
      ? options.replyDueAt
      : options.status === 'AWAITING_REPORTER'
        ? defaultReplyDueAt()
        : null;
  // CHECKs da feature 011 (D83): encerrada sempre com `closed_at` e `retention_until`.
  const closed = CLOSED_STATUSES.includes(options.status ?? '');
  const closedAt = options.closedAt !== undefined ? options.closedAt : closed ? new Date() : null;
  const retentionUntil =
    options.retentionUntil !== undefined
      ? options.retentionUntil
      : closed
        ? new Date((closedAt ?? new Date()).getTime() + 365 * 86_400_000)
        : null;
  const [row] = (await ds.query(
    `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, assigned_to_id, shredded_at, due_at,
                          status, priority, outcome, reply_due_at, received_at, closed_at, retention_until)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::report_status, 'RECEIVED'), $9::priority, $10::report_outcome,
             $11, COALESCE($12::timestamptz, now()), $13, $14)
     RETURNING id::text AS id`,
    [
      testProtocol(),
      TEST_ACCESS_KEY_HASH,
      ReporterType.EMPLOYEE,
      categoryId,
      options.assignedToId ?? null,
      options.shreddedAt ?? null,
      options.dueAt ?? null,
      options.status ?? null,
      options.priority ?? null,
      options.outcome ?? null,
      replyDueAt,
      options.receivedAt ?? null,
      closedAt,
      retentionUntil,
    ],
  )) as Array<{ id: string }>;
  return { id: row.id };
}

/** Prazo de resposta padrão dos dados de teste: daqui a 30 dias. */
function defaultReplyDueAt(): Date {
  return new Date(Date.now() + 30 * 86_400_000);
}

/**
 * Linhas de histórico de status preparadas direto no banco (feature 010: linha do tempo do denunciante). Ator `SYSTEM`
 * (sem usuário), que cumpre o CHECK de consistência do ator.
 */
export async function addStatusHistory(
  ds: DataSource,
  reportId: string,
  entries: ReadonlyArray<{ to: string; at: Date; from?: string | null }>,
): Promise<void> {
  for (const entry of entries) {
    await ds.query(
      `INSERT INTO report_status_history (report_id, from_status, to_status, actor_type, created_at)
       VALUES ($1, $2::report_status, $3::report_status, 'SYSTEM', $4)`,
      [reportId, entry.from ?? null, entry.to, entry.at],
    );
  }
}

/**
 * Conflito de interesse: a pessoa fica impedida de acessar a denúncia (quem marca é a própria pessoa no teste). Com
 * `releasedAt`, o bloqueio já nasce encerrado (D85: encerrado não nega). Devolve o id do bloqueio.
 */
export async function blockReport(
  ds: DataSource,
  reportId: string,
  userId: string,
  createdById = userId,
  options: { releasedAt?: Date; releasedById?: string; reasonEnc?: Buffer; createdAt?: Date } = {},
): Promise<string> {
  const [row] = (await ds.query(
    `INSERT INTO report_access_blocks (report_id, user_id, created_by_id, released_at, released_by_id, reason_enc,
                                       created_at)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now())) RETURNING id::text AS id`,
    [
      reportId,
      userId,
      createdById,
      options.releasedAt ?? null,
      options.releasedAt ? (options.releasedById ?? createdById) : null,
      options.reasonEnc ?? null,
      options.createdAt ?? null,
    ],
  )) as Array<{ id: string }>;
  return row.id;
}

/** Atribuição aberta preparada direto no banco (feature 011): linha em `report_assignments` e `assigned_to_id`. */
export async function assignReport(
  ds: DataSource,
  reportId: string,
  userId: string,
  assignedById: string,
): Promise<void> {
  await ds.query(`INSERT INTO report_assignments (report_id, user_id, assigned_by_id) VALUES ($1, $2, $3)`, [
    reportId,
    userId,
    assignedById,
  ]);
  await ds.query(`UPDATE reports SET assigned_to_id = $2 WHERE id = $1`, [reportId, userId]);
}

/**
 * Mensagem preparada direto no banco (feature 012). Sem `sealed`, o corpo é um marcador de bytes (só a existência
 * importa, como na exigência da D82); com `sealed`, o teste já cifrou com a DEK e a AAD da mensagem (`id` informado).
 * Devolve o id.
 */
export async function createMessage(
  ds: DataSource,
  options: {
    reportId: string;
    authorType: 'REPORTER' | 'STAFF';
    authorUserId?: string | null;
    createdAt?: Date;
    readAt?: Date | null;
    id?: string;
    sealed?: Buffer;
  },
): Promise<string> {
  const id = options.id ?? newRecordId();
  await ds.query(
    `INSERT INTO messages (id, report_id, author_type, author_user_id, body_enc, read_at, created_at)
     VALUES ($1, $2, $3::actor_type, $4, $5, $6, COALESCE($7::timestamptz, now()))`,
    [
      id,
      options.reportId,
      options.authorType,
      options.authorType === 'STAFF' ? (options.authorUserId ?? null) : null,
      options.sealed ?? Buffer.from('marcador-de-teste'),
      options.readAt ?? null,
      options.createdAt ?? null,
    ],
  );
  return id;
}
