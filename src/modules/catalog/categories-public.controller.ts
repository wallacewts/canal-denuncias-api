import { Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { PublicApi, PublicCache } from '../../common/http/route-decorators.js';
import { publicCategoryListResponseSchema, type PublicCategoryView } from './catalog.responses.js';
import { CategoriesService } from './categories.service.js';

/**
 * Categorias para o formulário público (CAT-01, contracts/catalog-api.md). Resposta igual para todos (sem cookie,
 * sem identidade, sem parâmetro): a única rota pública com cache (D64). Sem auditoria.
 */
@PublicApi('categories')
export class CategoriesPublicController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @PublicCache(60)
  @ApiOkResponse({
    description: 'Categorias ativas, na ordem de exibição; `description` é `null` quando vazia.',
    schema: toOpenApiSchema(publicCategoryListResponseSchema),
  })
  list(): Promise<PublicCategoryView[]> {
    return this.categories.listPublic();
  }
}
