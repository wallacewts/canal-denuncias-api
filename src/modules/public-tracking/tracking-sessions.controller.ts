import { Body, Delete, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { PublicApi } from '../../common/http/route-decorators.js';
import { Reporter, ReporterRoute, type ReporterContext } from './reporter-session.guard.js';
import { ReporterSessions } from './reporter-sessions.js';
import { TrackingAccessService } from './tracking-access.service.js';
import { TrackingThrottleGuard } from './tracking-throttle.guard.js';
import { accessGrantSchema, openAccessSchema, type AccessGrant, type OpenAccessInput } from './tracking.schemas.js';

/** Resposta 503 documentada à parte: o mapa de `ApiErrors` não tem 503 e `src/common/http` não muda nesta feature. */
export const ApiTrackingUnavailable = () =>
  ApiResponse({
    status: 503,
    description: 'armazenamento das credenciais indisponível (genérico, sem código)',
    schema: { $ref: '#/components/schemas/ApiError' },
  });

/**
 * Abertura e encerramento do acesso do denunciante (PUB-01, PUB-04; contracts/acompanhamento-api.md). Protocolo e
 * chave só no corpo, nunca na URL; sem cookie; nada de IP, user-agent ou corpo em log.
 */
@PublicApi('tracking')
export class TrackingSessionsController {
  constructor(
    private readonly access: TrackingAccessService,
    private readonly sessions: ReporterSessions,
  ) {}

  @Post('sessions')
  @HttpCode(200)
  // Limite sem IP (D76): nunca o AuthThrottleGuard, que conta por IP.
  @UseGuards(TrackingThrottleGuard)
  @ApiOkResponse({
    description:
      'Acesso concedido. `token` é uma credencial opaca de 15 minutos, sem renovação, só desta denúncia; vai no ' +
      'cabeçalho `Authorization: Bearer` das rotas `/me/*`. `expiresAt` é o fim da validade (ISO 8601, UTC).',
    schema: toOpenApiSchema(accessGrantSchema),
  })
  @ApiErrors({
    400: 'corpo inválido (campo a mais ou ausente, vazio, só espaços ou longo demais)',
    401: ['INVALID_CREDENTIALS'],
  })
  @ApiResponse({
    status: 429,
    description: 'códigos: TOO_MANY_ATTEMPTS',
    headers: {
      'Retry-After': {
        description: 'Segundos até a janela do limite acabar.',
        schema: { type: 'integer', minimum: 1 },
      },
    },
    schema: { $ref: '#/components/schemas/ApiError' },
  })
  @ApiTrackingUnavailable()
  open(@Body({ schema: openAccessSchema }) body: OpenAccessInput): Promise<AccessGrant> {
    return this.access.open(body);
  }

  /** Encerra o acesso no servidor (PUB-04, D79): apaga a credencial usada. Outras credenciais seguem até expirar. */
  @Delete('sessions/current')
  @HttpCode(204)
  @ReporterRoute()
  @ApiNoContentResponse({ description: 'Credencial apagada; a partir daqui ela recebe 401.' })
  @ApiTrackingUnavailable()
  async close(@Reporter() reporter: ReporterContext): Promise<void> {
    await this.sessions.revoke(reporter.tokenKey);
  }
}
