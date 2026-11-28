import { z } from 'zod';
import { ActorType } from '../../common/enums/actor-type.enum.js';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { MAX_PAGE_SIZE } from '../../common/pagination/page.schema.js';
import { AuditAction, AuditResourceType } from './audit-action.enum.js';
import { AUDIT_RESOURCE_ID } from './audit-metadata.schemas.js';

/**
 * Respostas da trilha (contracts/admin-audit-api.md): fonte do schema publicado no OpenAPI. Objetos fechados, no
 * formato exato de `AuditLogView` (audit-query.service) e de `VerificationResult` (audit-verifier.service).
 */

/** Id do registro na trilha: o bigint da coluna, em texto (o driver pg devolve bigint como string). */
const auditLogId = () => z.string().regex(/^\d{1,19}$/);

const primitive = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/**
 * Metadata validada pelo schema da ação (audit-metadata.schemas): valores primitivos (UUID, enum, inteiro, data ISO,
 * booleano, código), listas de códigos (perfis, campos) ou um objeto de filtros com valores primitivos. Nunca texto livre.
 */
const auditMetadataSchema = z.record(
  z.string(),
  z.union([primitive, z.array(primitive), z.record(z.string(), primitive)]),
);

/**
 * Um registro da trilha. `ip` e `userAgent` só existem para ator `STAFF` (denunciante e sistema nunca têm IP, CHECK
 * `audit_ip_only_for_staff`); `actorUserId` é nulo fora da equipe; `resourceId` e `metadata` são opcionais na ação.
 */
export const auditLogViewSchema = z.strictObject({
  id: auditLogId(),
  occurredAt: z.iso.datetime(),
  actorType: z.enum(ActorType),
  actorUserId: z.uuid().nullable(),
  action: z.enum(AuditAction),
  resourceType: z.enum(AuditResourceType),
  resourceId: AUDIT_RESOURCE_ID.nullable(),
  result: z.enum(AuditResult),
  ip: z.string().max(64).nullable(),
  userAgent: z.string().max(255).nullable(),
  metadata: auditMetadataSchema.nullable(),
});
export type AuditLogViewResponse = z.infer<typeof auditLogViewSchema>;

/** Página da consulta (AUDIT-06): ordem decrescente de id; `nextCursor` nulo na última página. */
export const auditLogPageSchema = z.strictObject({
  items: z.array(auditLogViewSchema).max(MAX_PAGE_SIZE),
  nextCursor: z.string().nullable(),
});

/**
 * Resultado da verificação da cadeia (AUDIT-07). `firstBrokenId`: id do primeiro registro quebrado (nulo se `ok`);
 * `anchoredAt`: id do registro-âncora quando a cadeia começa depois de um expurgo (nulo sem âncora).
 */
export const verificationResultSchema = z.strictObject({
  ok: z.boolean(),
  checked: z.int().nonnegative(),
  firstBrokenId: auditLogId().nullable(),
  anchoredAt: auditLogId().nullable(),
});
