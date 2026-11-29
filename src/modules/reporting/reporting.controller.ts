import { Get, Query, StreamableFile } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { DashboardPolicy } from '../access-control/policies/dashboard.policy.js';
import { SESSION } from '../case-management/case-admin.controller.js';
import { ReportingQueryService } from './reporting-query.service.js';
import {
  reportingMonthlySchema,
  reportingSummarySchema,
  type ReportingMonthly,
  type ReportingSummary,
} from './reporting.responses.js';
import { monthlyQuerySchema, periodQuerySchema, type MonthlyQuery, type PeriodQuery } from './reporting.schemas.js';

const FORBIDDEN = 'sem dashboard.read (só Gestora de compliance, DPO e Auditor) ou troca de senha pendente';
const PERIOD_400 =
  'from/to fora do formato AAAA-MM-DD, só um dos dois, from depois de to, mais de 366 dias ou parâmetro desconhecido';

/**
 * Indicadores agregados (REPT-01 a REPT-03, contracts/relatorios-api.md, D125 a D127): só contagens, medianas e nomes de
 * categoria, com grupos de 1 ou 2 denúncias como `"<3"`. Sem escopo por registro (`dashboard.read` é global).
 */
@AdminApi('reporting')
export class ReportingController {
  constructor(private readonly reporting: ReportingQueryService) {}

  @Can(DashboardPolicy, 'read')
  @Get('summary')
  @ApiOkResponse({
    description:
      'Resumo das denúncias recebidas no período (datas de São Paulo, inclusive; sem from/to, os últimos 30 dias): ' +
      'total, por status, categoria, tipo e desfecho (estado atual), vencidas e medianas até a triagem e até o ' +
      'encerramento. Contagens de 1 ou 2 saem como "<3"; mediana com amostra menor que 3 sai nula. Grava ' +
      'REPORTING_VIEWED antes da resposta.',
    schema: toOpenApiSchema(reportingSummarySchema),
  })
  @ApiErrors({ 400: PERIOD_400, 401: SESSION, 403: FORBIDDEN })
  summary(@Query({ schema: periodQuerySchema }) query: PeriodQuery): Promise<ReportingSummary> {
    return this.reporting.summary(query);
  }

  @Can(DashboardPolicy, 'read')
  @Get('monthly')
  @ApiOkResponse({
    description:
      'Recebidas (pelo mês do recebimento) e encerradas (pelo mês do encerramento) nos últimos `months` meses, contando ' +
      'o atual, no fuso de São Paulo, do mais antigo ao atual. Contagens de 1 ou 2 saem como "<3". Grava ' +
      'REPORTING_VIEWED antes da resposta.',
    schema: toOpenApiSchema(reportingMonthlySchema),
  })
  @ApiErrors({ 400: 'months fora de 1 a 24 ou parâmetro desconhecido', 401: SESSION, 403: FORBIDDEN })
  monthly(@Query({ schema: monthlyQuerySchema }) query: MonthlyQuery): Promise<ReportingMonthly> {
    return this.reporting.monthly(query);
  }

  @Can(DashboardPolicy, 'read')
  @Get('export.csv')
  @ApiOkResponse({
    description:
      'CSV (RFC 4180, UTF-8 com BOM, CRLF) do período, por dia: `date,metric,group,count` com received, ' +
      'received_by_category (nome), received_by_reporter_type, closed e closed_by_outcome; totais em todo dia, grupos só ' +
      'com denúncia; contagens de 1 ou 2 como "<3"; célula que começaria com =, +, -, @, tabulação ou retorno de carro ' +
      'ganha apóstrofo. `Content-Disposition: attachment; filename="indicadores-<from>-a-<to>.csv"`, `no-store`. Grava ' +
      'REPORTING_EXPORTED antes da resposta.',
    content: { 'text/csv': { schema: { type: 'string', format: 'binary' } } },
  })
  @ApiErrors({ 400: PERIOD_400, 401: SESSION, 403: FORBIDDEN })
  async exportCsv(@Query({ schema: periodQuerySchema }) query: PeriodQuery): Promise<StreamableFile> {
    const { period, csv } = await this.reporting.exportCsv(query);
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="indicadores-${period.from}-a-${period.to}.csv"`,
    });
  }
}
