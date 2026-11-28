import { Body, Get, HttpCode, Param, Patch, Post, Put, Query, type ExecutionContext } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { UsersPolicy } from '../access-control/policies/users.policy.js';
import {
  createUserSchema,
  listUsersQuerySchema,
  updateNameSchema,
  updateRolesSchema,
  updateStatusSchema,
  userIdParam,
  type CreateUserInput,
  type ListUsersQuery,
} from './users.schemas.js';
import { createdUserResponseSchema, staffUserPageResponseSchema, staffUserResponseSchema } from './users.responses.js';
import { UsersService } from './users.service.js';
import type { Role } from '../../common/enums/role.enum.js';
import type { UserStatus } from '../../common/enums/user-status.enum.js';

/** O alvo das operações sobre outra pessoa vem do caminho (a política recusa a própria pessoa, D21). */
const targetId = (context: ExecutionContext): readonly [string | undefined] => [
  context.switchToHttp().getRequest<{ params: { id?: string } }>().params.id,
];

const SESSION = 'sessão ausente, expirada ou ainda sem o segundo fator';
const NOT_ADMIN = 'sem a habilidade users.manage, troca de senha pendente ou escrita de outra origem';
const NOT_ON_SELF = `${NOT_ADMIN}; alvo é a própria pessoa (D21) ou quem age deixou de ser Administrador ativo`;
const person = { description: 'A pessoa (StaffUser).', schema: toOpenApiSchema(staffUserResponseSchema) };

/** Gestão da equipe pelo Administrador (USERS-02 a USERS-06, contracts/users-api.md). */
@AdminApi('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Can(UsersPolicy, 'manage')
  @ApiCreatedResponse({
    description: 'Pessoa criada e a senha provisória, exibida só nesta resposta.',
    schema: toOpenApiSchema(createdUserResponseSchema),
  })
  @ApiErrors({ 400: 'corpo inválido', 401: SESSION, 403: NOT_ADMIN, 409: ['EMAIL_ALREADY_REGISTERED'] })
  @Post()
  @HttpCode(201)
  create(@CurrentUser() actor: StaffUser, @Body({ schema: createUserSchema }) body: CreateUserInput) {
    return this.users.create(actor, body);
  }

  @Can(UsersPolicy, 'manage')
  @ApiOkResponse({
    description: 'Página de pessoas (Page<StaffUser>), em ordem de criação.',
    schema: toOpenApiSchema(staffUserPageResponseSchema),
  })
  @ApiErrors({ 400: 'filtro ou cursor inválido', 401: SESSION, 403: NOT_ADMIN })
  @Get()
  list(@Query({ schema: listUsersQuerySchema }) query: ListUsersQuery) {
    return this.users.list(query);
  }

  @Can(UsersPolicy, 'manage')
  @ApiOkResponse(person)
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: NOT_ADMIN, 404: 'pessoa não encontrada' })
  @Get(':id')
  get(@Param('id', { schema: userIdParam }) id: string) {
    return this.users.get(id);
  }

  @Can(UsersPolicy, 'manage')
  @ApiOkResponse(person)
  @ApiErrors({ 400: 'id ou corpo inválido', 401: SESSION, 403: NOT_ADMIN, 404: 'pessoa não encontrada' })
  @Patch(':id')
  updateName(
    @CurrentUser() actor: StaffUser,
    @Param('id', { schema: userIdParam }) id: string,
    @Body({ schema: updateNameSchema }) body: { name: string },
  ) {
    return this.users.updateName(actor, id, body.name);
  }

  @Can(UsersPolicy, 'actOnOther', targetId)
  @ApiOkResponse(person)
  @ApiErrors({
    400: 'id ou corpo inválido',
    401: SESSION,
    403: NOT_ON_SELF,
    404: 'pessoa não encontrada',
    409: ['LAST_ACTIVE_ADMIN', 'USER_HAS_ASSIGNED_REPORTS'],
  })
  @Put(':id/status')
  changeStatus(
    @CurrentUser() actor: StaffUser,
    @Param('id', { schema: userIdParam }) id: string,
    @Body({ schema: updateStatusSchema }) body: { status: UserStatus },
  ) {
    return this.users.changeStatus(actor, id, body.status);
  }

  @Can(UsersPolicy, 'actOnOther', targetId)
  @ApiOkResponse(person)
  @ApiErrors({
    400: 'id ou corpo inválido',
    401: SESSION,
    403: NOT_ON_SELF,
    404: 'pessoa não encontrada',
    409: ['LAST_ACTIVE_ADMIN', 'USER_HAS_ASSIGNED_REPORTS'],
  })
  @Put(':id/roles')
  changeRoles(
    @CurrentUser() actor: StaffUser,
    @Param('id', { schema: userIdParam }) id: string,
    @Body({ schema: updateRolesSchema }) body: { roles: Role[] },
  ) {
    return this.users.changeRoles(actor, id, body.roles);
  }

  @Can(UsersPolicy, 'actOnOther', targetId)
  @ApiNoContentResponse({
    description: 'Autenticador e códigos de recuperação apagados; sessões da pessoa encerradas.',
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: NOT_ON_SELF, 404: 'pessoa não encontrada' })
  @Post(':id/mfa-reset')
  @HttpCode(204)
  async resetMfa(@CurrentUser() actor: StaffUser, @Param('id', { schema: userIdParam }) id: string): Promise<void> {
    await this.users.resetMfa(actor, id);
  }
}
