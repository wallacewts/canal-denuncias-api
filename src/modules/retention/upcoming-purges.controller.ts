import { Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { RetentionPolicy } from '../access-control/policies/retention.policy.js';
import { SESSION } from '../case-management/case-admin.controller.js';
import { upcomingPurgePageSchema, type UpcomingPurgePage } from './retention.responses.js';
import { upcomingQuerySchema, type UpcomingQuery } from './retention.schemas.js';
import { UpcomingPurgesService } from './upcoming-purges.service.js';

/** Próximos expurgos (RET-04, contracts/retencao-api.md, D116): só o DPO; só metadados. */
@AdminApi('retention')
export class UpcomingPurgesController {
  constructor(private readonly upcoming: UpcomingPurgesService) {}

  @Can(RetentionPolicy, 'manage')
  @Get('upcoming')
  @ApiOkResponse({
    description:
      'Denúncias não expurgadas com data de expurgo até agora + days (inclui as vencidas e as com legal hold, ' +
      'marcadas), por data e id (Page, cursor opaco), no escopo do DPO. Sem conteúdo e sem registro na trilha.',
    schema: toOpenApiSchema(upcomingPurgePageSchema),
  })
  @ApiErrors({
    400: 'days fora de 1 a 365, limite ou cursor inválido',
    401: SESSION,
    403: 'sem retention.manage (só o DPO) ou troca de senha pendente',
  })
  list(
    @CurrentUser() user: StaffUser,
    @Query({ schema: upcomingQuerySchema }) query: UpcomingQuery,
  ): Promise<UpcomingPurgePage> {
    return this.upcoming.list(user, query);
  }
}
