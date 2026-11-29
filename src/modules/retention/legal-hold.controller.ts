import { Body, Get, HttpCode, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { RetentionPolicy } from '../access-control/policies/retention.policy.js';
import { KEYS_UNAVAILABLE, NOT_FOUND, SESSION, SHREDDED } from '../case-management/case-admin.controller.js';
import { LegalHoldService } from './legal-hold.service.js';
import {
  legalHoldHistorySchema,
  legalHoldStateSchema,
  type LegalHoldHistory,
  type LegalHoldState,
} from './retention.responses.js';
import { legalHoldSchema, type LegalHoldInput } from './retention.schemas.js';

const DPO_ONLY = 'sem retention.manage (só o DPO) ou troca de senha pendente';

/**
 * Legal hold de uma denúncia (RET-03, contracts/retencao-api.md, D115): só o DPO liga, desliga e lê o histórico. A rota
 * declara a habilidade (D62); o escopo e o bloqueio por conflito vêm do `ReportAccessService.resolve` no serviço.
 */
@AdminApi('reports')
export class LegalHoldController {
  constructor(private readonly holds: LegalHoldService) {}

  @Can(RetentionPolicy, 'manage')
  @Put(':id/legal-hold')
  @HttpCode(200)
  @ApiOkResponse({
    description:
      'Estado do legal hold depois do pedido. Mudou: justificativa cifrada no histórico e LEGAL_HOLD_CHANGED. Mesmo ' +
      'estado: nada é gravado. Com hold, o expurgo por retenção ignora a denúncia.',
    schema: toOpenApiSchema(legalHoldStateSchema),
  })
  @ApiErrors({
    400: 'corpo inválido (legalHold booleano; justificativa de 1 a 2.000 caracteres, não só espaços)',
    401: SESSION,
    403: DPO_ONLY,
    404: NOT_FOUND,
    409: ['REPORT_SHREDDING'],
  })
  @ApiResponse(SHREDDED)
  @ApiResponse(KEYS_UNAVAILABLE)
  change(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: legalHoldSchema }) body: LegalHoldInput,
  ): Promise<LegalHoldState> {
    return this.holds.change(user, id, body.legalHold, body.justification);
  }

  @Can(RetentionPolicy, 'manage')
  @Get(':id/legal-hold')
  @ApiOkResponse({
    description:
      'Estado e histórico do legal hold (até 200 mudanças, mais recentes primeiro, sem paginação) com as justificativas ' +
      'decifradas. A leitura grava LEGAL_HOLD_VIEWED antes da resposta.',
    schema: toOpenApiSchema(legalHoldHistorySchema),
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: DPO_ONLY, 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  history(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<LegalHoldHistory> {
    return this.holds.history(user, id);
  }
}
