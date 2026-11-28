import { applyDecorators, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { ReporterSessionGuard } from '../public-tracking/reporter-session.guard.js';
import { ReporterMessageThrottleGuard } from './reporter-message-throttle.guard.js';

/**
 * Rota de envio do denunciante (D90): o mesmo que `ReporterRoute()`, mais o limite de envio, numa única declaração de
 * guardas para a ordem ser fixa — a credencial primeiro (sem ela, 401 sem contar), depois o limite.
 */
export function ReporterMessageRoute(): MethodDecorator {
  return applyDecorators(
    UseGuards(ReporterSessionGuard, ReporterMessageThrottleGuard),
    ApiBearerAuth('reporter'),
    ApiErrors({ 401: ['REPORTER_UNAUTHORIZED'] }),
    ApiResponse({
      status: 429,
      description: 'códigos: TOO_MANY_MESSAGES (limite por denúncia ou global; `Retry-After` em segundos, sem trilha)',
      schema: { $ref: '#/components/schemas/ApiError' },
    }),
  );
}
