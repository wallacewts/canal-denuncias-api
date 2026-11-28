import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { QueryFailedError, type DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import type { CategoryView, PublicCategoryView, ReportCategoryView } from './catalog.responses.js';
import type { CreateCategoryInput, UpdateCategoryInput } from './catalog.schemas.js';

interface CategoryRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  active: boolean;
  sort_order: number;
}

const COLUMNS = `id::text AS id, code, name, description, active, sort_order`;

/** Campo editável → coluna (o código nunca entra: é imutável, também por gatilho no banco). */
const EDITABLE = { name: 'name', description: 'description', sortOrder: 'sort_order', active: 'active' } as const;
type EditableField = keyof typeof EDITABLE;

const toView = (row: CategoryRow): CategoryView => ({
  id: row.id,
  code: row.code,
  name: row.name,
  description: row.description,
  active: row.active,
  sortOrder: row.sort_order,
});

/** Categorias de denúncia (CAT-01, CAT-02, research R7). Nunca exclui: `reports` tem FK para a categoria. */
@Injectable()
export class CategoriesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
  ) {}

  /** Lista do formulário público: só as ativas, na ordem, com desempate estável pelo código (uma consulta). */
  async listPublic(): Promise<PublicCategoryView[]> {
    return (await this.ds.query(
      `SELECT code, name, description FROM categories WHERE active ORDER BY sort_order, code`,
    )) as PublicCategoryView[];
  }

  /** Lista administrativa: todas, na mesma ordem. Catálogo pequeno e fechado, sem paginação (plano, Complexity). */
  async listAll(): Promise<CategoryView[]> {
    const rows = (await this.ds.query(
      `SELECT ${COLUMNS} FROM categories c ORDER BY c.sort_order, c.code`,
    )) as CategoryRow[];
    return rows.map(toView);
  }

  /**
   * Lista para os filtros da equipe (CAT-05): todas, inclusive as desativadas (denúncias antigas ainda as usam), só
   * com id, código, nome e ativa. Mesma exceção ao `paginate()` da lista administrativa (catálogo pequeno e fechado).
   */
  async listForReports(): Promise<ReportCategoryView[]> {
    return (await this.ds.query(
      `SELECT c.id::text AS id, c.code, c.name, c.active FROM categories c ORDER BY c.sort_order, c.code`,
    )) as ReportCategoryView[];
  }

  /** Cria ativa; código repetido (inclusive em corrida) vira 409 `CATEGORY_CODE_TAKEN`. Trilha na mesma transação. */
  async create(input: CreateCategoryInput): Promise<CategoryView> {
    try {
      return await this.ds.transaction(async (m) => {
        const [row] = (await m.query(
          `INSERT INTO categories (code, name, description, sort_order) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
          [input.code, input.name, input.description || null, input.sortOrder],
        )) as CategoryRow[];
        await this.audit.record(
          {
            action: AuditAction.CATEGORY_CREATED,
            resourceType: AuditResourceType.CATEGORY,
            resourceId: row.id,
            result: AuditResult.SUCCESS,
          },
          m,
        );
        return toView(row);
      });
    } catch (error) {
      if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23505') {
        throw new DomainConflictError('CATEGORY_CODE_TAKEN', 'Já existe uma categoria com esse código.');
      }
      throw error;
    }
  }

  /**
   * Edita só os campos enviados, numa instrução: o `RETURNING OLD/NEW` do PostgreSQL 18 diz o que de fato mudou.
   * A trilha leva só os nomes dos campos alterados e o novo `active` (nunca nome ou descrição); sem mudança real,
   * nada é registrado.
   */
  async update(id: string, input: UpdateCategoryInput): Promise<CategoryView> {
    const fields = (Object.keys(EDITABLE) as EditableField[]).filter((f) => input[f] !== undefined);
    const sets = fields.map((f, i) => `${EDITABLE[f]} = $${i + 2}`);
    const values = fields.map((f) => (f === 'description' ? input.description || null : input[f]));
    const returning = [
      COLUMNS,
      ...fields.map((f) => `old.${EDITABLE[f]} IS DISTINCT FROM new.${EDITABLE[f]} AS "changed_${f}"`),
    ].join(', ');
    return this.ds.transaction(async (m) => {
      const [rows] = (await m.query(`UPDATE categories SET ${sets.join(', ')} WHERE id = $1 RETURNING ${returning}`, [
        id,
        ...values,
      ])) as [Array<CategoryRow & Record<string, unknown>>, number];
      const row = rows[0];
      if (!row) throw new NotFoundException('Categoria não encontrada.');
      const changed = fields.filter((f) => row[`changed_${f}`] === true);
      if (changed.length > 0) {
        await this.audit.record(
          {
            action: AuditAction.CATEGORY_UPDATED,
            resourceType: AuditResourceType.CATEGORY,
            resourceId: id,
            result: AuditResult.SUCCESS,
            metadata: { fields: changed, active: row.active },
          },
          m,
        );
      }
      return toView(row);
    });
  }
}
