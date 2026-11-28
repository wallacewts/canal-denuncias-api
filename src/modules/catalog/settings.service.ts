import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { SETTING_KEYS, settingValueSchema, type SettingKey, type SettingsSnapshot } from './settings-catalog.js';

/** Relógio do cache de parâmetros (injetável nos testes). */
export const SETTINGS_CLOCK = Symbol('SETTINGS_CLOCK');
export interface SettingsClock {
  now(): number;
}

/** Validade do cache: outra instância vê uma alteração em até 30 s (FR-013 pede no máximo 60 s). */
export const SETTINGS_CACHE_TTL_MS = 30_000;

/** Parâmetro ausente ou inválido no banco: nunca um valor inventado. A mensagem cita a chave, nunca o valor. */
export class SettingInvalidError extends Error {
  readonly code = 'SETTING_INVALID';
  constructor(readonly key: SettingKey) {
    super(`Parâmetro ausente ou inválido no banco: ${key}`);
    this.name = 'SettingInvalidError';
  }
}

export interface StoredSetting {
  key: SettingKey;
  value: number;
  updatedAt: Date;
}

interface Row {
  key: string;
  value: unknown;
  updated_at: Date;
}

/**
 * Leitura tipada dos parâmetros para os outros módulos e alteração atômica (CAT-03, research R3 e R5, D65). O cache
 * guarda todas as chaves, carregadas numa consulta e validadas pelo catálogo; vale 30 s e a alteração feita nesta
 * instância o invalida na hora. A carga roda também na inicialização (falha cedo com `SETTING_INVALID`).
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private cache: { stored: StoredSetting[]; snapshot: SettingsSnapshot; loadedAt: number } | null = null;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    @Inject(SETTINGS_CLOCK) private readonly clock: SettingsClock,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.snapshot();
  }

  async get(key: SettingKey): Promise<number> {
    return (await this.snapshot())[key];
  }

  async snapshot(): Promise<SettingsSnapshot> {
    return (await this.load()).snapshot;
  }

  /** Lista completa (com a data da última alteração), sempre do banco: é o que a tela de configurações mostra. */
  async list(): Promise<StoredSetting[]> {
    this.invalidate();
    return (await this.load()).stored;
  }

  invalidate(): void {
    this.cache = null;
  }

  /**
   * Grava o novo valor (já validado) numa instrução: devolve o valor anterior pelo `RETURNING OLD` do PostgreSQL 18,
   * sem ler-e-salvar. Mesmo valor: nada é gravado nem auditado. A trilha vai na mesma transação.
   */
  async update(key: SettingKey, value: number, actorId: string): Promise<StoredSetting> {
    const changed = await this.ds.transaction(async (m) => {
      const result = (await m.query(
        `UPDATE settings SET value = $2::jsonb, updated_by_id = $3, updated_at = now()
          WHERE key = $1 AND value <> $2::jsonb
          RETURNING old.value AS before`,
        [key, JSON.stringify(value), actorId],
      )) as [Array<{ before: number }>, number];
      const [rows] = result;
      if (rows.length === 0) return false;
      await this.audit.record(
        {
          action: AuditAction.SETTING_UPDATED,
          resourceType: AuditResourceType.SETTING,
          resourceId: key,
          result: AuditResult.SUCCESS,
          metadata: { key, before: rows[0].before, after: value },
        },
        m,
      );
      return true;
    });
    if (changed) this.invalidate();
    const stored = (await this.load()).stored.find((s) => s.key === key);
    if (!stored) throw new SettingInvalidError(key);
    return stored;
  }

  private async load() {
    if (this.cache && this.clock.now() - this.cache.loadedAt < SETTINGS_CACHE_TTL_MS) return this.cache;
    const rows = (await this.ds.query(`SELECT key, value, updated_at FROM settings`)) as Row[];
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const stored = SETTING_KEYS.map((key) => {
      const row = byKey.get(key);
      const parsed = settingValueSchema(key).safeParse(row?.value);
      if (!row || !parsed.success) throw new SettingInvalidError(key);
      return { key, value: parsed.data, updatedAt: row.updated_at };
    });
    const snapshot = Object.fromEntries(stored.map((s) => [s.key, s.value])) as SettingsSnapshot;
    this.cache = { stored, snapshot, loadedAt: this.clock.now() };
    return this.cache;
  }
}
