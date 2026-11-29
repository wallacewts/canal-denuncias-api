import { randomUUID } from 'node:crypto';
import { Role } from '../../common/enums/role.enum.js';
import { AuditAction } from './audit-action.enum.js';
import { AuditEntryRejected } from './audit.errors.js';
import { validateAuditMetadata } from './audit-metadata.schemas.js';

const SHORT = 'XQZ';
const LONG = 'relato sigiloso '.repeat(40);

function rejection(action: AuditAction, metadata: unknown): AuditEntryRejected {
  try {
    validateAuditMetadata(action, metadata);
  } catch (error) {
    expect(error).toBeInstanceOf(AuditEntryRejected);
    return error as AuditEntryRejected;
  }
  throw new Error('deveria ter recusado');
}

describe('Metadata por ação (AUDIT-05, D45)', () => {
  it('aceita os formatos já gravados hoje (FR-006)', () => {
    expect(() => validateAuditMetadata(AuditAction.USER_CREATED, { roles: [Role.ADMIN], forced: false })).not.toThrow();
    expect(() =>
      validateAuditMetadata(AuditAction.KEYS_REWRAPPED, { latestVersion: 3, batch: 1, rewrapped: 10, skipped: 0 }),
    ).not.toThrow();
    expect(() =>
      validateAuditMetadata(AuditAction.KEYS_REWRAP_RUN, {
        latestVersion: 3,
        batches: 2,
        rewrapped: 10,
        skipped: 1,
        failed: 0,
      }),
    ).not.toThrow();
  });

  it('aceita ação sem metadata quando o formato não prevê campos', () => {
    expect(() => validateAuditMetadata(AuditAction.REPORT_VIEWED, undefined)).not.toThrow();
    expect(() => validateAuditMetadata(AuditAction.REPORT_VIEWED, {})).not.toThrow();
  });

  it.each([
    ['campo não previsto curto', { roles: [Role.ADMIN], forced: false, texto: SHORT }],
    ['campo não previsto longo', { roles: [Role.ADMIN], forced: false, texto: LONG }],
    ['valor de enum desconhecido', { roles: [SHORT], forced: false }],
    ['tipo errado', { roles: [Role.ADMIN], forced: SHORT }],
  ])('recusa %s sem repetir o valor nem o nome da chave recebida', (_caso, metadata) => {
    const error = rejection(AuditAction.USER_CREATED, metadata);
    const serialized = JSON.stringify({ message: error.message, reasons: error.reasons });
    expect(serialized).not.toContain(SHORT);
    expect(serialized).not.toContain('relato sigiloso');
    expect(serialized).not.toContain('texto');
    expect(error.message).toBe('Registro de auditoria recusado.');
    expect(error.cause).toBeUndefined();
  });

  it('recusa texto livre mesmo numa ação sem campos previstos', () => {
    const error = rejection(AuditAction.REPORT_VIEWED, { nota: SHORT });
    expect(JSON.stringify(error.reasons)).not.toContain(SHORT);
  });

  it('recusa UUID inválido onde o formato pede UUID', () => {
    rejection(AuditAction.REPORT_ASSIGNED, { userId: SHORT });
    expect(() => validateAuditMetadata(AuditAction.REPORT_ASSIGNED, { userId: randomUUID() })).not.toThrow();
  });

  describe('ações de autenticação e acesso negado (feature 004, T006)', () => {
    it('aceitam só os formatos do contrato', () => {
      expect(() => validateAuditMetadata(AuditAction.AUTH_SIGNED_IN, { method: 'password' })).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.AUTH_SIGNED_OUT, undefined)).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.AUTH_MFA_FAILED, { locked: false })).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.AUTH_SESSION_REVOKED, { scope: 'all' })).not.toThrow();
      expect(() =>
        validateAuditMetadata(AuditAction.ACCESS_DENIED, { policy: 'ExamplePolicy', ability: 'treat' }),
      ).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.ACCESS_DENIED, { policy: null, ability: null })).not.toThrow();
    });

    it.each([SHORT, LONG])('recusam senha, código, token ou id de sessão na metadata, sem eco (%#)', (secret) => {
      for (const [action, metadata] of [
        [AuditAction.AUTH_SIGNED_IN, { method: 'password', password: secret }],
        [AuditAction.AUTH_SIGNED_IN, { method: secret }],
        [AuditAction.AUTH_MFA_FAILED, { code: secret }],
        [AuditAction.AUTH_SIGNED_OUT, { sessionId: secret }],
        [AuditAction.AUTH_SESSION_REVOKED, { token: secret }],
        [AuditAction.ACCESS_DENIED, { policy: secret.repeat(30), ability: 'read' }],
        [AuditAction.ACCESS_DENIED, { policy: 'ExamplePolicy', ability: 'read', user: secret }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(secret);
        expect(error.message).not.toContain(secret);
      }
    });
  });

  describe('ACCESS_DENIED com código do catálogo e motivo (feature 007, D59, D61)', () => {
    it('aceita code do catálogo e reason do 404, com ou sem política', () => {
      for (const metadata of [
        { policy: 'ReportsPolicy', ability: 'readAny', code: 'reports.read' },
        { code: 'reports.read', reason: 'OUT_OF_SCOPE' },
        { code: 'reports.treat', reason: 'NOT_FOUND' },
        { required: Role.ADMIN, code: 'users.manage' },
      ]) {
        expect(() => validateAuditMetadata(AuditAction.ACCESS_DENIED, metadata)).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa código inventado, motivo fora do enum, campo extra e texto, sem eco (%#)', (s) => {
      for (const metadata of [
        { code: s },
        { code: 'reports.delete' },
        { code: 'reports.read', reason: s },
        { code: 'reports.read', reason: 'FORBIDDEN' },
        { code: 'reports.read', reason: 'NOT_FOUND', reportTitle: s },
      ]) {
        const error = rejection(AuditAction.ACCESS_DENIED, metadata);
        expect(JSON.stringify(error)).not.toContain(s);
        expect(error.message).not.toContain(s);
      }
    });
  });

  describe('catálogo (feature 008, T006)', () => {
    const OTHER = 'reports.read';
    it('aceita os formatos do contrato', () => {
      for (const [action, metadata] of [
        [AuditAction.CATEGORY_CREATED, undefined],
        [AuditAction.CATEGORY_UPDATED, { fields: ['name'], active: true }],
        [AuditAction.CATEGORY_UPDATED, { fields: ['name', 'description', 'sortOrder', 'active'], active: false }],
        [AuditAction.SETTING_UPDATED, { key: 'sla.triageHours', before: 72, after: 48 }],
        [AuditAction.SETTING_UPDATED, { key: 'retention.substantiatedDays', before: 1825, after: 30 }],
        [
          AuditAction.ACCESS_DENIED,
          { policy: 'SettingsPolicy', ability: 'view', codes: ['settings.sla', 'retention.manage'] },
        ],
      ] as const) {
        expect(() => validateAuditMetadata(action, metadata), action).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa texto, chave fora do catálogo e formato errado, sem eco (%#)', (text) => {
      for (const [action, metadata] of [
        [AuditAction.CATEGORY_CREATED, { name: text }],
        [AuditAction.CATEGORY_UPDATED, { fields: [], active: true }],
        [AuditAction.CATEGORY_UPDATED, { fields: ['name', 'name'], active: true }],
        [AuditAction.CATEGORY_UPDATED, { fields: ['code'], active: true }],
        [AuditAction.CATEGORY_UPDATED, { fields: ['name'], active: true, name: text }],
        [AuditAction.CATEGORY_UPDATED, { fields: ['name'] }],
        [AuditAction.SETTING_UPDATED, { key: text, before: 1, after: 2 }],
        [AuditAction.SETTING_UPDATED, { key: 'sla.triageHours', before: text, after: 2 }],
        [AuditAction.SETTING_UPDATED, { key: 'sla.triageHours', before: 1.5, after: 2 }],
        [AuditAction.SETTING_UPDATED, { key: 'sla.triageHours' }],
        [AuditAction.ACCESS_DENIED, { codes: [text, OTHER] }],
        [AuditAction.ACCESS_DENIED, { codes: [OTHER] }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
        expect(error.message).not.toContain(text);
      }
    });
  });

  describe('denúncias (feature 009, T006)', () => {
    it('REPORT_LIST_VIEWED aceita os filtros da caixa (enums, ids e booleanos) e a contagem', () => {
      for (const metadata of [
        { filters: {}, count: 0 },
        {
          filters: {
            status: 'RECEIVED',
            categoryId: randomUUID(),
            priority: 'HIGH',
            assignedToId: randomUUID(),
            overdue: true,
          },
          count: 3,
        },
        { filters: { assignedToMe: true, overdue: false }, count: 20 },
      ]) {
        expect(() => validateAuditMetadata(AuditAction.REPORT_LIST_VIEWED, metadata)).not.toThrow();
      }
    });

    it('REPORT_CREATED e REPORT_VIEWED continuam sem metadata (o envio identificado marca só hasIdentity, D106)', () => {
      expect(() => validateAuditMetadata(AuditAction.REPORT_CREATED, undefined)).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.REPORT_CREATED, { hasIdentity: true })).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.REPORT_CREATED, { hasIdentity: false })).toThrow();
      expect(() => validateAuditMetadata(AuditAction.REPORT_VIEWED, undefined)).not.toThrow();
    });

    it.each([SHORT, LONG])('recusa texto, protocolo e campo desconhecido, sem eco (%#)', (text) => {
      for (const [action, metadata] of [
        [AuditAction.REPORT_LIST_VIEWED, { filters: { priority: text }, count: 1 }],
        [AuditAction.REPORT_LIST_VIEWED, { filters: { assignedToMe: text }, count: 1 }],
        [AuditAction.REPORT_LIST_VIEWED, { filters: { overdue: 'true' }, count: 1 }],
        [AuditAction.REPORT_LIST_VIEWED, { filters: { protocol: text }, count: 1 }],
        [AuditAction.REPORT_LIST_VIEWED, { filters: {}, count: 1, texto: text }],
        [AuditAction.REPORT_CREATED, { protocol: text }],
        [AuditAction.REPORT_CREATED, { description: text }],
        [AuditAction.REPORT_VIEWED, { protocol: text }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
        expect(error.message).not.toContain(text);
      }
    });
  });

  describe('gestão do caso (feature 011, T005)', () => {
    it('aceita os formatos do contrato', () => {
      const userId = randomUUID();
      for (const [action, metadata] of [
        [AuditAction.REPORT_ACCESS_BLOCKED, { userId, self: false }],
        [AuditAction.REPORT_ACCESS_BLOCKED, { userId, self: true }],
        [AuditAction.REPORT_ACCESS_UNBLOCKED, { userId }],
        [AuditAction.REPORT_ACCESS_BLOCKS_VIEWED, { count: 0 }],
        [AuditAction.INTERNAL_NOTE_CREATED, { reportId: randomUUID() }],
        [AuditAction.INTERNAL_NOTES_VIEWED, { count: 12 }],
        [AuditAction.REPORT_STATUS_CHANGED, { from: 'IN_TRIAGE', to: 'INVALID' }],
        [AuditAction.REPORT_STATUS_CHANGED, { from: 'AWAITING_REPORTER', to: 'CONCLUDED', outcome: 'SUBSTANTIATED' }],
        [AuditAction.REPORT_PRIORITY_CHANGED, { to: 'HIGH' }],
        [AuditAction.REPORT_PRIORITY_CHANGED, { from: 'LOW', to: 'HIGH' }],
      ] as const) {
        expect(() => validateAuditMetadata(action, metadata), action).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa motivo, nota, justificativa e campo desconhecido, sem eco (%#)', (text) => {
      const userId = randomUUID();
      for (const [action, metadata] of [
        [AuditAction.REPORT_ACCESS_BLOCKED, { userId, self: false, reason: text }],
        [AuditAction.REPORT_ACCESS_BLOCKED, { userId }],
        [AuditAction.REPORT_ACCESS_UNBLOCKED, { userId, reason: text }],
        [AuditAction.REPORT_ACCESS_BLOCKS_VIEWED, { count: 1, reason: text }],
        [AuditAction.INTERNAL_NOTE_CREATED, { reportId: randomUUID(), body: text }],
        [AuditAction.INTERNAL_NOTE_CREATED, { reportId: text }],
        [AuditAction.INTERNAL_NOTES_VIEWED, { count: -1 }],
        [AuditAction.REPORT_STATUS_CHANGED, { from: 'IN_TRIAGE', to: 'INVALID', justification: text }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
      }
    });
  });

  describe('mensagens (feature 012, T003)', () => {
    it('aceita os formatos do contrato', () => {
      for (const [action, metadata] of [
        [AuditAction.MESSAGE_SENT, { reportId: randomUUID() }],
        [AuditAction.MESSAGES_VIEWED, { count: 0, marked: 0 }],
        [AuditAction.MESSAGES_VIEWED, { count: 12, marked: 3 }],
      ] as const) {
        expect(() => validateAuditMetadata(action, metadata), action).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa texto, campo a mais e negativos, sem eco (%#)', (text) => {
      for (const [action, metadata] of [
        [AuditAction.MESSAGE_SENT, { reportId: randomUUID(), body: text }],
        [AuditAction.MESSAGE_SENT, { reportId: text }],
        [AuditAction.MESSAGE_SENT, undefined],
        [AuditAction.MESSAGES_VIEWED, { count: 1, marked: 0, body: text }],
        [AuditAction.MESSAGES_VIEWED, { count: -1, marked: 0 }],
        [AuditAction.MESSAGES_VIEWED, { count: 1, marked: -1 }],
        [AuditAction.MESSAGES_VIEWED, { count: 1 }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
      }
    });
  });

  describe('anexos (feature 013, T005)', () => {
    it('aceita os formatos do contrato', () => {
      for (const [action, metadata] of [
        [AuditAction.ATTACHMENT_UPLOADED, { reportId: randomUUID(), mimeType: 'image/jpeg', sizeBytes: 1024 }],
        [
          AuditAction.ATTACHMENT_UPLOADED,
          { reportId: randomUUID(), messageId: randomUUID(), mimeType: 'text/plain', sizeBytes: 1 },
        ],
        [AuditAction.ATTACHMENT_REJECTED, { reason: 'INFECTED' }],
        [AuditAction.ATTACHMENT_REJECTED, { reason: 'TOO_LARGE' }],
        [AuditAction.ATTACHMENT_REJECTED, { reason: 'EMPTY' }],
        [AuditAction.ATTACHMENT_DOWNLOADED, { reportId: randomUUID() }],
        [AuditAction.ATTACHMENT_INTEGRITY_FAILED, { reportId: randomUUID() }],
        [AuditAction.ATTACHMENTS_VIEWED, { count: 0 }],
        [AuditAction.ATTACHMENTS_VIEWED, { count: 7 }],
      ] as const) {
        expect(() => validateAuditMetadata(action, metadata), action).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa texto, nome de arquivo, campo a mais e negativos, sem eco (%#)', (text) => {
      for (const [action, metadata] of [
        [AuditAction.ATTACHMENT_UPLOADED, { reportId: randomUUID(), mimeType: 'image/jpeg', sizeBytes: 1, name: text }],
        [AuditAction.ATTACHMENT_UPLOADED, { reportId: randomUUID(), mimeType: text, sizeBytes: 1 }],
        [AuditAction.ATTACHMENT_UPLOADED, { reportId: randomUUID(), mimeType: 'image/gif', sizeBytes: 1 }],
        [AuditAction.ATTACHMENT_UPLOADED, { reportId: randomUUID(), mimeType: 'image/png', sizeBytes: -1 }],
        [AuditAction.ATTACHMENT_REJECTED, { reason: text }],
        [AuditAction.ATTACHMENT_REJECTED, { reason: 'INFECTED', signature: text }],
        [AuditAction.ATTACHMENT_REJECTED, undefined],
        [AuditAction.ATTACHMENT_DOWNLOADED, { reportId: text }],
        [AuditAction.ATTACHMENT_DOWNLOADED, { reportId: randomUUID(), fileName: text }],
        [AuditAction.ATTACHMENT_INTEGRITY_FAILED, { reportId: randomUUID(), hash: text }],
        [AuditAction.ATTACHMENTS_VIEWED, { count: -1 }],
        [AuditAction.ATTACHMENTS_VIEWED, { count: 1, names: text }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
      }
    });
  });

  describe('cofre de identidade (feature 014, T007)', () => {
    it('aceita os formatos do contrato', () => {
      for (const [action, metadata] of [
        [AuditAction.IDENTITY_SEALED, undefined],
        [AuditAction.IDENTITY_DECRYPTED, { requestId: randomUUID(), requestedById: randomUUID() }],
        [AuditAction.IDENTITY_DECRYPTED, { requestId: randomUUID(), reason: 'EXPIRED' }],
        [AuditAction.IDENTITY_DECRYPTED, { requestId: randomUUID(), reason: 'NOT_REQUESTER' }],
        [AuditAction.IDENTITY_REVEAL_REQUESTED, { reportId: randomUUID() }],
        [AuditAction.IDENTITY_REVEAL_APPROVED, { reportId: randomUUID(), expiresAt: '2026-11-28T12:30:00.000Z' }],
        [AuditAction.IDENTITY_REVEAL_REJECTED, { reportId: randomUUID() }],
        [AuditAction.IDENTITY_REVEALED, { reportId: randomUUID() }],
        [AuditAction.IDENTITY_REVEAL_REQUESTS_VIEWED, { count: 3 }],
        [AuditAction.IDENTITY_REVEAL_REQUESTS_VIEWED, { count: 0, status: 'PENDING' }],
      ] as const) {
        expect(() => validateAuditMetadata(action, metadata), action).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa nome, justificativa, contato e campos a mais, sem eco (%#)', (text) => {
      for (const [action, metadata] of [
        [AuditAction.IDENTITY_SEALED, { name: text }],
        [AuditAction.IDENTITY_DECRYPTED, { requestId: randomUUID(), requestedById: randomUUID(), name: text }],
        [AuditAction.IDENTITY_DECRYPTED, { requestId: randomUUID(), reason: text }],
        [AuditAction.IDENTITY_DECRYPTED, { requestId: text, requestedById: randomUUID() }],
        [AuditAction.IDENTITY_REVEAL_REQUESTED, { reportId: randomUUID(), justification: text }],
        [AuditAction.IDENTITY_REVEAL_APPROVED, { reportId: randomUUID() }],
        [AuditAction.IDENTITY_REVEAL_APPROVED, { reportId: randomUUID(), expiresAt: text }],
        [AuditAction.IDENTITY_REVEAL_REJECTED, { reportId: randomUUID(), reason: text }],
        [AuditAction.IDENTITY_REVEALED, { reportId: randomUUID(), contact: text }],
        [AuditAction.IDENTITY_REVEAL_REQUESTS_VIEWED, { count: 1, status: text }],
        [AuditAction.REPORT_CREATED, { hasIdentity: true, name: text }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
      }
    });
  });

  describe('retenção (feature 016, T004)', () => {
    const shredded = { attachments: 2, messages: 3, notes: 1, revealRequests: 1, identity: 1 };
    it('aceita os formatos do contrato', () => {
      for (const [action, metadata] of [
        [AuditAction.REPORT_SHREDDED, shredded],
        [AuditAction.RETENTION_RUN, { shredded: 4, failed: 1 }],
        [AuditAction.LEGAL_HOLD_CHANGED, { legalHold: true }],
        [AuditAction.LEGAL_HOLD_CHANGED, { legalHold: false }],
        [AuditAction.LEGAL_HOLD_VIEWED, { count: 2 }],
        [AuditAction.RETENTION_CLEANUP_RUN, { sessionsDeleted: 10, revealRequestsExpired: 0 }],
      ] as const) {
        expect(() => validateAuditMetadata(action, metadata), action).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa justificativa, texto e campos a mais, sem eco (%#)', (text) => {
      for (const [action, metadata] of [
        [AuditAction.REPORT_SHREDDED, { ...shredded, protocol: text }],
        [AuditAction.REPORT_SHREDDED, { ...shredded, messages: text }],
        [AuditAction.RETENTION_RUN, { shredded: 1, failed: 0, error: text }],
        [AuditAction.RETENTION_RUN, { shredded: -1, failed: 0 }],
        [AuditAction.LEGAL_HOLD_CHANGED, { legalHold: true, justification: text }],
        [AuditAction.LEGAL_HOLD_CHANGED, { legalHold: text }],
        [AuditAction.LEGAL_HOLD_CHANGED, undefined],
        [AuditAction.LEGAL_HOLD_VIEWED, { count: 1, justification: text }],
        [AuditAction.RETENTION_CLEANUP_RUN, { sessionsDeleted: 1, revealRequestsExpired: 0, note: text }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
      }
    });
  });

  describe('indicadores (feature 020, T002)', () => {
    it('aceita os formatos do contrato (D127)', () => {
      for (const [action, metadata] of [
        [AuditAction.REPORTING_VIEWED, { view: 'SUMMARY', from: '2026-11-01', to: '2026-11-29' }],
        [AuditAction.REPORTING_VIEWED, { view: 'MONTHLY', months: 1 }],
        [AuditAction.REPORTING_VIEWED, { view: 'MONTHLY', months: 24 }],
        [AuditAction.REPORTING_EXPORTED, { from: '2026-01-01', to: '2026-12-31' }],
      ] as const) {
        expect(() => validateAuditMetadata(action, metadata), action).not.toThrow();
      }
    });

    it.each([SHORT, LONG])('recusa texto, instante, contagens e campos a mais, sem eco (%#)', (text) => {
      for (const [action, metadata] of [
        [AuditAction.REPORTING_VIEWED, undefined],
        [AuditAction.REPORTING_VIEWED, { view: 'SUMMARY', from: text, to: '2026-11-29' }],
        [AuditAction.REPORTING_VIEWED, { view: 'SUMMARY', from: '2026-11-01T00:00:00Z', to: '2026-11-29' }],
        [AuditAction.REPORTING_VIEWED, { view: 'SUMMARY', from: '2026-11-01', to: '2026-11-29', total: 3 }],
        [AuditAction.REPORTING_VIEWED, { view: 'MONTHLY', months: 0 }],
        [AuditAction.REPORTING_VIEWED, { view: 'MONTHLY', months: 25 }],
        [AuditAction.REPORTING_VIEWED, { view: text, months: 3 }],
        [AuditAction.REPORTING_EXPORTED, { from: '2026-11-01', to: '2026-11-29', note: text }],
        [AuditAction.REPORTING_EXPORTED, { from: '2026-11-01' }],
      ] as const) {
        const error = rejection(action, metadata);
        expect(JSON.stringify(error)).not.toContain(text);
      }
    });
  });

  describe('ações da equipe (feature 005, T009)', () => {
    it('USER_CREATED aceita forced ausente (cadastro pela API) e presente (create-admin)', () => {
      expect(() => validateAuditMetadata(AuditAction.USER_CREATED, { roles: [Role.ANALYST] })).not.toThrow();
      expect(() =>
        validateAuditMetadata(AuditAction.USER_CREATED, { roles: [Role.ADMIN], forced: true }),
      ).not.toThrow();
    });

    it('USER_UPDATED aceita só o nome do campo alterado, nunca o valor', () => {
      expect(() => validateAuditMetadata(AuditAction.USER_UPDATED, { fields: ['name'] })).not.toThrow();
      rejection(AuditAction.USER_UPDATED, { fields: ['name'], name: SHORT });
      rejection(AuditAction.USER_UPDATED, { fields: ['email'] });
      rejection(AuditAction.USER_UPDATED, { fields: [] });
      rejection(AuditAction.USER_UPDATED, undefined);
    });

    it('USER_MFA_RESET não aceita nenhum campo', () => {
      expect(() => validateAuditMetadata(AuditAction.USER_MFA_RESET, undefined)).not.toThrow();
      rejection(AuditAction.USER_MFA_RESET, { secret: SHORT });
    });
  });

  describe('ações do login da equipe (feature 006, T006)', () => {
    it('aceitam só os formatos do contrato', () => {
      for (const reason of ['UNKNOWN_ACCOUNT', 'BAD_CREDENTIALS', 'TEMPORARILY_LOCKED', 'BLOCKED', 'DISABLED']) {
        expect(() => validateAuditMetadata(AuditAction.AUTH_LOGIN_FAILED, { reason })).not.toThrow();
      }
      expect(() =>
        validateAuditMetadata(AuditAction.AUTH_LOGIN_FAILED, { reason: 'BAD_CREDENTIALS', locked: true }),
      ).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.AUTH_MFA_ENROLLED, { replaced: false })).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.AUTH_RECOVERY_CODE_USED, undefined)).not.toThrow();
      expect(() => validateAuditMetadata(AuditAction.AUTH_PASSWORD_CHANGED, undefined)).not.toThrow();
      expect(() =>
        validateAuditMetadata(AuditAction.AUTH_PASSWORD_CHANGE_FAILED, {
          reason: 'CURRENT_PASSWORD_INVALID',
          attempt: 5,
          locked: true,
        }),
      ).not.toThrow();
    });

    it('recusam texto livre, e-mail, senha e tentativas fora da faixa', () => {
      rejection(AuditAction.AUTH_LOGIN_FAILED, { reason: SHORT });
      rejection(AuditAction.AUTH_LOGIN_FAILED, { reason: 'BAD_CREDENTIALS', email: SHORT });
      rejection(AuditAction.AUTH_LOGIN_FAILED, undefined);
      rejection(AuditAction.AUTH_PASSWORD_CHANGE_FAILED, {
        reason: 'CURRENT_PASSWORD_INVALID',
        attempt: 6,
        locked: true,
      });
      rejection(AuditAction.AUTH_PASSWORD_CHANGE_FAILED, {
        reason: 'CURRENT_PASSWORD_INVALID',
        attempt: 0,
        locked: false,
      });
      rejection(AuditAction.AUTH_PASSWORD_CHANGE_FAILED, {
        reason: 'CURRENT_PASSWORD_INVALID',
        attempt: 1,
        locked: false,
        password: SHORT,
      });
      rejection(AuditAction.AUTH_RECOVERY_CODE_USED, { code: SHORT });
      rejection(AuditAction.AUTH_MFA_ENROLLED, { replaced: false, secret: SHORT });
    });
  });
});
