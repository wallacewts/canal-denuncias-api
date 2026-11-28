import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { DataSource } from 'typeorm';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { DomainError } from '../../common/http/domain-error.js';
import { Report } from '../reports/entities/report.entity.js';
import { ReporterSessions } from './reporter-sessions.js';

/** O que a guarda deixa na requisição: a denúncia da credencial e a chave dela no Redis (para o encerramento). */
export interface ReporterContext {
  reportId: string;
  tokenKey: string;
}

interface RequestWithReporter {
  headers: Record<string, string | string[] | undefined>;
  reporter?: ReporterContext;
}

const BEARER = /^Bearer (\S+)$/i;

/** A recusa única da guarda (FR-008): igual para todo motivo. */
function unauthorized(): DomainError {
  return new DomainError(HttpStatus.UNAUTHORIZED, 'REPORTER_UNAUTHORIZED', 'Acesso não autorizado.');
}

/**
 * Guarda das rotas do denunciante (PUB-02, D74). Lê só o cabeçalho `Authorization: Bearer` (nunca cookie), confere a
 * credencial no Redis (sem renovar) e que a denúncia existe e não foi expurgada; o id da denúncia vem só do servidor.
 * Sem Redis, 503 (nunca libera). Não registra nada da credencial.
 */
@Injectable()
export class ReporterSessionGuard implements CanActivate {
  constructor(
    private readonly sessions: ReporterSessions,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithReporter>();
    const header = req.headers.authorization;
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined;
    if (!token) throw unauthorized();
    const session = await this.sessions.resolve(token);
    if (!session) throw unauthorized();
    const alive = await this.ds
      .getRepository(Report)
      .createQueryBuilder('r')
      .select('r.id')
      .where('r.id = :id AND r.shreddedAt IS NULL', { id: session.reportId })
      .getOne();
    if (!alive) throw unauthorized();
    req.reporter = session;
    return true;
  }
}

/** Rota do denunciante: exige a credencial opaca (esquema `reporter` no OpenAPI) e documenta o 401. */
export function ReporterRoute(): MethodDecorator & ClassDecorator {
  return applyDecorators(
    UseGuards(ReporterSessionGuard),
    ApiBearerAuth('reporter'),
    ApiErrors({ 401: ['REPORTER_UNAUTHORIZED'] }),
  );
}

/** Contexto do denunciante deixado pela guarda. */
export const Reporter = createParamDecorator((_data: unknown, ctx: ExecutionContext): ReporterContext => {
  const reporter = ctx.switchToHttp().getRequest<RequestWithReporter>().reporter;
  if (!reporter) throw unauthorized();
  return reporter;
});
