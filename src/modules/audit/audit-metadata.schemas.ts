import { z } from 'zod';
import { Priority } from '../../common/enums/priority.enum.js';
import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import { Role } from '../../common/enums/role.enum.js';
import { UserStatus } from '../../common/enums/user-status.enum.js';
import { ABILITY_CATALOG, type Ability } from '../access-control/abilities.js';
import { ATTACHMENT_MIME_TYPES, ATTACHMENT_REJECTION_REASONS } from '../attachments/attachment-codes.js';
import { SETTING_KEYS } from '../catalog/settings-catalog.js';
import { AuditAction, AuditResourceType } from './audit-action.enum.js';
import { AuditEntryRejected, type AuditRejectionReason } from './audit.errors.js';

/*
 * Formatos de metadata por ação (AUDIT-05, D45). Só tipos restritos: UUID, enums, inteiros não negativos, datas ISO,
 * booleanos e códigos fechados. Nunca `text()` nem `z.string()` livre: a trilha é permanente e não pode guardar texto.
 */
const count = () => z.int().nonnegative();
const numericId = () => z.string().regex(/^\d{1,19}$/);
const isoDate = () => z.iso.datetime({ offset: true });
const isoDay = () => z.iso.date();
const none = () => z.strictObject({}).optional();

export const AUDIT_RESOURCE_ID = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);

const auditLogFilters = z.strictObject({
  actorUserId: z.uuid().optional(),
  action: z.enum(AuditAction).optional(),
  resourceType: z.enum(AuditResourceType).optional(),
  resourceId: AUDIT_RESOURCE_ID.optional(),
  from: isoDate().optional(),
  to: isoDate().optional(),
});

const SPECIFIC: Partial<Record<AuditAction, z.ZodType>> = {
  [AuditAction.USER_CREATED]: z.strictObject({ roles: z.array(z.enum(Role)).max(5), forced: z.boolean().optional() }),
  // Só o nome do campo alterado, nunca o valor (feature 005).
  [AuditAction.USER_UPDATED]: z.strictObject({
    fields: z
      .array(z.enum(['name']))
      .min(1)
      .max(1),
  }),
  [AuditAction.USER_ROLES_CHANGED]: z.strictObject({
    before: z.array(z.enum(Role)).max(5),
    after: z.array(z.enum(Role)).max(5),
  }),
  [AuditAction.USER_STATUS_CHANGED]: z.strictObject({ from: z.enum(UserStatus), to: z.enum(UserStatus) }),
  [AuditAction.REPORT_STATUS_CHANGED]: z.strictObject({
    from: z.enum(ReportStatus),
    to: z.enum(ReportStatus),
    outcome: z.enum(ReportOutcome).optional(),
  }),
  [AuditAction.REPORT_PRIORITY_CHANGED]: z.strictObject({ from: z.enum(Priority).optional(), to: z.enum(Priority) }),
  [AuditAction.REPORT_ASSIGNED]: z.strictObject({ userId: z.uuid() }),
  [AuditAction.REPORT_UNASSIGNED]: z.strictObject({ userId: z.uuid() }),
  // Gestão do caso (feature 011): só ids, booleanos e contagens; nunca motivo, nota ou justificativa.
  [AuditAction.REPORT_ACCESS_BLOCKED]: z.strictObject({ userId: z.uuid(), self: z.boolean() }),
  [AuditAction.REPORT_ACCESS_UNBLOCKED]: z.strictObject({ userId: z.uuid() }),
  [AuditAction.REPORT_ACCESS_BLOCKS_VIEWED]: z.strictObject({ count: count() }),
  [AuditAction.INTERNAL_NOTE_CREATED]: z.strictObject({ reportId: z.uuid() }),
  [AuditAction.INTERNAL_NOTES_VIEWED]: z.strictObject({ count: count() }),
  // Mensagens (feature 012, D91): só o id da denúncia e contagens; nunca o texto.
  [AuditAction.MESSAGE_SENT]: z.strictObject({ reportId: z.uuid() }),
  [AuditAction.MESSAGES_VIEWED]: z.strictObject({ count: count(), marked: count() }),
  // Anexos (feature 013, D98): ids, tipo pela lista fechada, tamanho e motivo em código; nunca nome nem conteúdo.
  [AuditAction.ATTACHMENT_UPLOADED]: z.strictObject({
    reportId: z.uuid(),
    messageId: z.uuid().optional(),
    mimeType: z.enum(ATTACHMENT_MIME_TYPES),
    sizeBytes: count(),
  }),
  [AuditAction.ATTACHMENT_REJECTED]: z.strictObject({ reason: z.enum(ATTACHMENT_REJECTION_REASONS) }),
  [AuditAction.ATTACHMENT_DOWNLOADED]: z.strictObject({ reportId: z.uuid() }),
  [AuditAction.ATTACHMENT_INTEGRITY_FAILED]: z.strictObject({ reportId: z.uuid() }),
  [AuditAction.ATTACHMENTS_VIEWED]: z.strictObject({ count: count() }),
  // Cofre de identidade (feature 014, D102, D103): ids, datas e códigos; nunca identificação nem justificativa.
  [AuditAction.REPORT_CREATED]: z.strictObject({ hasIdentity: z.literal(true) }).optional(),
  [AuditAction.IDENTITY_DECRYPTED]: z.union([
    z.strictObject({ requestId: z.uuid(), requestedById: z.uuid() }),
    z.strictObject({
      requestId: z.uuid(),
      reason: z.enum(['NOT_FOUND', 'NOT_APPROVED', 'EXPIRED', 'NOT_REQUESTER', 'SAME_DECIDER']),
    }),
  ]),
  [AuditAction.IDENTITY_REVEAL_REQUESTED]: z.strictObject({ reportId: z.uuid() }),
  [AuditAction.IDENTITY_REVEAL_APPROVED]: z.strictObject({ reportId: z.uuid(), expiresAt: isoDate() }),
  [AuditAction.IDENTITY_REVEAL_REJECTED]: z.strictObject({ reportId: z.uuid() }),
  [AuditAction.IDENTITY_REVEALED]: z.strictObject({ reportId: z.uuid() }),
  [AuditAction.IDENTITY_REVEAL_REQUESTS_VIEWED]: z.strictObject({
    count: count(),
    status: z.enum(RevealStatus).optional(),
  }),
  [AuditAction.REPORT_LIST_VIEWED]: z.strictObject({
    filters: z.strictObject({
      status: z.enum(ReportStatus).optional(),
      categoryId: z.uuid().optional(),
      // Caixa de denúncias (feature 009): prioridade, `assignedTo=me` como booleano e vencidas; nunca texto.
      priority: z.enum(Priority).optional(),
      assignedToId: z.uuid().optional(),
      assignedToMe: z.boolean().optional(),
      overdue: z.boolean().optional(),
    }),
    count: count(),
  }),
  // Catálogo (feature 008): só nomes de campo e o novo `active`, nunca nome ou descrição; parâmetro só com números.
  [AuditAction.CATEGORY_UPDATED]: z.strictObject({
    fields: z
      .array(z.enum(['name', 'description', 'sortOrder', 'active']))
      .min(1)
      .max(4)
      .refine((list) => new Set(list).size === list.length, { message: 'Campos repetidos' }),
    active: z.boolean(),
  }),
  [AuditAction.SETTING_UPDATED]: z.strictObject({ key: z.enum(SETTING_KEYS), before: z.int(), after: z.int() }),
  [AuditAction.AUTH_SIGNED_IN]: z.strictObject({ method: z.enum(['password']) }),
  [AuditAction.AUTH_MFA_FAILED]: z.strictObject({ locked: z.boolean() }).optional(),
  [AuditAction.AUTH_SESSION_REVOKED]: z.strictObject({ scope: z.enum(['all']) }),
  // Login da equipe (feature 006): só motivos codificados e contadores, nunca e-mail, senha ou código.
  [AuditAction.AUTH_LOGIN_FAILED]: z.strictObject({
    reason: z.enum(['UNKNOWN_ACCOUNT', 'BAD_CREDENTIALS', 'TEMPORARILY_LOCKED', 'BLOCKED', 'DISABLED']),
    locked: z.boolean().optional(),
  }),
  [AuditAction.AUTH_MFA_ENROLLED]: z.strictObject({ replaced: z.boolean() }),
  [AuditAction.AUTH_PASSWORD_CHANGE_FAILED]: z.strictObject({
    reason: z.enum(['CURRENT_PASSWORD_INVALID']),
    attempt: z.int().min(1).max(5),
    locked: z.boolean(),
  }),
  // Política e habilidade são nomes de código (classe e método), nunca texto livre nem dado do registro.
  [AuditAction.ACCESS_DENIED]: z
    .strictObject({
      required: z.enum(Role).optional(),
      policy: z
        .string()
        .regex(/^[A-Z][A-Za-z0-9]{0,63}$/)
        .nullable()
        .optional(),
      ability: z
        .string()
        .regex(/^[a-z][A-Za-z0-9-]{0,39}$/)
        .nullable()
        .optional(),
      // Código do catálogo de habilidades (D61) e motivo do 404 de denúncia (D59): só enums fechados.
      code: z.enum(Object.keys(ABILITY_CATALOG) as [Ability, ...Ability[]]).optional(),
      reason: z.enum(['OUT_OF_SCOPE', 'NOT_FOUND']).optional(),
      // Método de política com mais de um código (D66): as habilidades que bastariam.
      codes: z
        .array(z.enum(Object.keys(ABILITY_CATALOG) as [Ability, ...Ability[]]))
        .min(2)
        .max(12)
        .optional(),
    })
    .optional(),
  // Retenção (feature 016, D113 a D117): só contagens e o novo estado do hold; nunca justificativa nem protocolo.
  [AuditAction.REPORT_SHREDDED]: z.strictObject({
    attachments: count(),
    messages: count(),
    notes: count(),
    revealRequests: count(),
    identity: count(),
  }),
  [AuditAction.RETENTION_RUN]: z.strictObject({ shredded: count(), failed: count() }),
  [AuditAction.LEGAL_HOLD_CHANGED]: z.strictObject({ legalHold: z.boolean() }),
  [AuditAction.LEGAL_HOLD_VIEWED]: z.strictObject({ count: count() }),
  [AuditAction.RETENTION_CLEANUP_RUN]: z.strictObject({ sessionsDeleted: count(), revealRequestsExpired: count() }),
  // Indicadores (feature 020, D127): só a visão, as datas do período e a quantidade de meses; nunca contagens.
  [AuditAction.REPORTING_VIEWED]: z.discriminatedUnion('view', [
    z.strictObject({ view: z.literal('SUMMARY'), from: isoDay(), to: isoDay() }),
    z.strictObject({ view: z.literal('MONTHLY'), months: z.int().min(1).max(24) }),
  ]),
  [AuditAction.REPORTING_EXPORTED]: z.strictObject({ from: isoDay(), to: isoDay() }),
  [AuditAction.KEYS_REWRAPPED]: z.strictObject({
    latestVersion: count(),
    batch: count(),
    rewrapped: count(),
    skipped: count(),
  }),
  [AuditAction.KEYS_REWRAP_RUN]: z.strictObject({
    latestVersion: count(),
    batches: count(),
    rewrapped: count(),
    skipped: count(),
    failed: count(),
  }),
  [AuditAction.AUDIT_LOG_VIEWED]: z.strictObject({ filters: auditLogFilters, count: count() }),
  [AuditAction.AUDIT_CHAIN_VERIFIED]: z.strictObject({
    ok: z.boolean(),
    checked: count(),
    firstBrokenId: numericId().optional(),
    anchored: z.boolean(),
  }),
  [AuditAction.AUDIT_LOG_PURGED]: z.strictObject({
    partition: z.string().regex(/^audit_logs_\d{4}_\d{2}$/),
    purgedThrough: isoDate(),
    rowsRemoved: count(),
    anchorAuditId: numericId().optional(),
  }),
};

/** Schema de cada ação. Ação sem formato próprio não aceita nenhum campo (até a feature dela definir um). */
export const AUDIT_METADATA_SCHEMAS = Object.fromEntries(
  Object.values(AuditAction).map((action) => [action, SPECIFIC[action] ?? none()]),
) as Record<AuditAction, z.ZodType>;

export type AuditMetadata = Record<string, unknown>;

/** Converte as issues do zod em motivos sem valor nem nome de chave recebida (como na feature 001). */
export function toRejectionReasons(issues: readonly z.core.$ZodIssue[]): AuditRejectionReason[] {
  return issues.map((issue) => ({
    code: issue.code,
    path: issue.code === 'unrecognized_keys' ? issue.path.join('.') : issue.path.map(String).join('.'),
  }));
}

/** Valida a metadata pelo schema da ação. Lança `AuditEntryRejected` sem ecoar nada do que foi recebido. */
export function validateAuditMetadata(action: AuditAction, metadata: unknown): AuditMetadata | null {
  const result = AUDIT_METADATA_SCHEMAS[action].safeParse(metadata);
  if (!result.success) throw new AuditEntryRejected(toRejectionReasons(result.error.issues));
  return (result.data as AuditMetadata | undefined) ?? null;
}
