import { Get } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { CatalogPolicy } from '../access-control/policies/catalog.policy.js';
import { reportCategoryListResponseSchema, type ReportCategoryView } from './catalog.responses.js';
import { CategoriesService } from './categories.service.js';

/**
 * Categorias para os filtros da caixa de denúncias (CAT-05, D92): leitura para quem tem `reports.list` (Gestora,
 * Analista, DPO), sem os campos de gestão. A gestão continua em `/categories`, só com `categories.manage`.
 */
@AdminApi('report-categories')
@Can(CatalogPolicy, 'listForReports')
export class ReportCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @ApiOkResponse({
    description:
      'Todas as categorias, inclusive as desativadas (denúncias antigas ainda as usam), na ordem de exibição, só com ' +
      'id, código, nome e ativa. Sem paginação (catálogo pequeno e fechado).',
    schema: toOpenApiSchema(reportCategoryListResponseSchema),
  })
  @ApiErrors({
    401: 'sessão ausente, expirada ou ainda sem o segundo fator',
    403: 'sem a habilidade reports.list (Administrador, Auditor) ou troca de senha pendente',
  })
  @Get()
  list(): Promise<ReportCategoryView[]> {
    return this.categories.listForReports();
  }
}
