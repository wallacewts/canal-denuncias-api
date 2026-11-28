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
    wrappedDek: Buffer.from(wrapped, 'utf8'),
    contentEnc,
  });
  return { report: await repo.findOneByOrFail({ id }) };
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
  } = {},
): Promise<{ id: string }> {
  const categoryId = options.categoryId ?? (await createCategory(ds)).id;
  const [row] = (await ds.query(
    `INSERT INTO reports (protocol, access_key_hash, reporter_type, category_id, assigned_to_id, shredded_at, due_at,
                          status, priority)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::report_status, 'RECEIVED'), $9::priority)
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
    ],
  )) as Array<{ id: string }>;
  return { id: row.id };
}

/** Conflito de interesse: a pessoa fica impedida de acessar a denúncia (quem marca é a própria pessoa no teste). */
export async function blockReport(
  ds: DataSource,
  reportId: string,
  userId: string,
  createdById = userId,
): Promise<void> {
  await ds.query(`INSERT INTO report_access_blocks (report_id, user_id, created_by_id) VALUES ($1, $2, $3)`, [
    reportId,
    userId,
    createdById,
  ]);
}
