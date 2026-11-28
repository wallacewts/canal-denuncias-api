import { Body, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { CatalogPolicy } from '../access-control/policies/catalog.policy.js';
import { categoryListResponseSchema, categoryResponseSchema, type CategoryView } from './catalog.responses.js';
import {
  categoryIdParam,
  createCategorySchema,
  updateCategorySchema,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from './catalog.schemas.js';
import { CategoriesService } from './categories.service.js';

const SESSION = 'sessão ausente, expirada ou ainda sem o segundo fator';
const NOT_ADMIN = 'sem a habilidade categories.manage, troca de senha pendente ou escrita de outra origem';
const category = { description: 'A categoria.', schema: toOpenApiSchema(categoryResponseSchema) };

/**
 * Gestão das categorias pelo ADMIN (CAT-02, contracts/catalog-api.md). Sem exclusão (as denúncias apontam para a
 * categoria): desativar a tira do formulário público. O código é imutável.
 */
@AdminApi('categories')
@Can(CatalogPolicy, 'manageCategories')
export class CategoriesAdminController {
  constructor(private readonly categories: CategoriesService) {}

  @ApiOkResponse({
    description: 'Todas as categorias (ativas e inativas), na ordem de exibição.',
    schema: toOpenApiSchema(categoryListResponseSchema),
  })
  @ApiErrors({ 401: SESSION, 403: NOT_ADMIN })
  @Get()
  list(): Promise<CategoryView[]> {
    return this.categories.listAll();
  }

  @ApiCreatedResponse({ description: 'Categoria criada, ativa.', schema: toOpenApiSchema(categoryResponseSchema) })
  @ApiErrors({ 400: 'corpo inválido', 401: SESSION, 403: NOT_ADMIN, 409: ['CATEGORY_CODE_TAKEN'] })
  @Post()
  @HttpCode(201)
  create(@Body({ schema: createCategorySchema }) body: CreateCategoryInput): Promise<CategoryView> {
    return this.categories.create(body);
  }

  @ApiOkResponse(category)
  @ApiErrors({
    400: 'id ou corpo inválido (o código não pode ser alterado)',
    401: SESSION,
    403: NOT_ADMIN,
    404: 'categoria não encontrada',
  })
  @Patch(':id')
  update(
    @Param('id', { schema: categoryIdParam }) id: string,
    @Body({ schema: updateCategorySchema }) body: UpdateCategoryInput,
  ): Promise<CategoryView> {
    return this.categories.update(id, body);
  }
}
