import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { PublicCategoryView } from './catalog.responses.js';

/** Categorias de denúncia (CAT-01, CAT-02). */
@Injectable()
export class CategoriesService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Lista do formulário público: só as ativas, na ordem, com desempate estável pelo código (uma consulta). */
  async listPublic(): Promise<PublicCategoryView[]> {
    return (await this.ds.query(
      `SELECT code, name, description FROM categories WHERE active ORDER BY sort_order, code`,
    )) as PublicCategoryView[];
  }
}
