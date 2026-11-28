import { Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { PublicApi } from '../../common/http/route-decorators.js';
import { Reporter, ReporterRoute, type ReporterContext } from './reporter-session.guard.js';
import { ReporterTrackingService } from './reporter-tracking.service.js';
import { ApiTrackingUnavailable } from './tracking-sessions.controller.js';
import { trackingReportSchema, type TrackingReport } from './tracking.schemas.js';

/**
 * Rotas do próprio denunciante (`/api/public/v1/me/*`, PUB-03): só com a credencial opaca no `Authorization`, sem
 * parâmetro de caminho; a denúncia vem da credencial.
 */
@PublicApi('me')
export class ReporterMeController {
  constructor(private readonly tracking: ReporterTrackingService) {}

  @Get('report')
  @ReporterRoute()
  @ApiOkResponse({
    description:
      'Andamento em códigos públicos (`RECEIVED`, `IN_REVIEW`, `AWAITING_REPORTER`, `CLOSED`, `CONCLUDED`); datas ' +
      'só com o dia (America/Sao_Paulo); nada do relato.',
    schema: toOpenApiSchema(trackingReportSchema),
  })
  @ApiErrors({ 401: ['REPORTER_UNAUTHORIZED'] })
  @ApiTrackingUnavailable()
  report(@Reporter() reporter: ReporterContext): Promise<TrackingReport> {
    return this.tracking.report(reporter.reportId);
  }
}
