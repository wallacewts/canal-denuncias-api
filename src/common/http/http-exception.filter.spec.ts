import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  type ArgumentsHost,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { DomainConflictError, DomainError } from './domain-error.js';
import { HttpExceptionFilter } from './http-exception.filter.js';

const SEGREDO = 'TEXTO-DO-RELATO-SECRETO';
const REQUEST_ID = '0b8f0e7a-6d3c-4d55-9a3e-2f1d7e4c9b10';

interface ErrorBody {
  statusCode: number;
  error: string;
  message: unknown;
  requestId: string;
}

function run(exception: unknown, request: Record<string, unknown> = { id: REQUEST_ID }) {
  const res = { statusCode: 0, body: undefined as unknown as ErrorBody, headers: {} as Record<string, string> };
  const response = {
    setHeader(name: string, value: string) {
      res.headers[name.toLowerCase()] = value;
      return response;
    },
    status(code: number) {
      res.statusCode = code;
      return response;
    },
    json(body: ErrorBody) {
      res.body = body;
      return response;
    },
  };
  const req = { method: 'POST', url: '/api/x?y=1', body: { t: SEGREDO }, ...request };
  const host = {
    switchToHttp: () => ({ getResponse: () => response, getRequest: () => req }),
  } as unknown as ArgumentsHost;
  new HttpExceptionFilter().catch(exception, host);
  return res;
}

function dbError(code: string) {
  return new QueryFailedError('INSERT INTO users ...', ['a@b.c', SEGREDO], {
    code,
    constraint: 'UQ_97672ac88f789774dd47f7c8be3',
    detail: `Key (email)=(a@b.c) already exists. ${SEGREDO}`,
    message: `duplicate key value violates unique constraint "UQ_97672ac88f789774dd47f7c8be3"`,
  } as never);
}

describe('HttpExceptionFilter', () => {
  it.each([
    [new BadRequestException('Dados inválidos'), 400, 'Bad Request'],
    [new UnauthorizedException(), 401, 'Unauthorized'],
    [new ForbiddenException(), 403, 'Forbidden'],
    [new NotFoundException('Denúncia não encontrada'), 404, 'Not Found'],
    [new ConflictException('Conflito'), 409, 'Conflict'],
  ])('responde %s no formato único', (exception, status, error) => {
    const { statusCode, body } = run(exception);
    expect(statusCode).toBe(status);
    expect(Object.keys(body).sort()).toEqual(['error', 'message', 'requestId', 'statusCode']);
    expect(body).toMatchObject({ statusCode: status, error, requestId: REQUEST_ID });
    expect(typeof body.message).toBe('string');
  });

  it('erro inesperado vira 500 com mensagem genérica, sem o texto original', () => {
    const { statusCode, body } = run(new Error(`Falha ao processar: ${SEGREDO}`));
    expect(statusCode).toBe(500);
    expect(body.error).toBe('Internal Server Error');
    expect(JSON.stringify(body)).not.toContain(SEGREDO);
  });

  it('5xx de HttpException também não repassa a mensagem original', () => {
    const { statusCode, body } = run(new ServiceUnavailableException(`detalhe interno ${SEGREDO}`));
    expect(statusCode).toBe(503);
    expect(JSON.stringify(body)).not.toContain(SEGREDO);
  });

  it('violação de unique (23505) vira 409 sem nome de constraint nem dados', () => {
    const { statusCode, body } = run(dbError('23505'));
    expect(statusCode).toBe(409);
    const text = JSON.stringify(body);
    expect(text).not.toContain('UQ_');
    expect(text).not.toContain('a@b.c');
    expect(text).not.toContain(SEGREDO);
  });

  it('violação de FK (23503) vira 409 sem nome de constraint', () => {
    const { statusCode, body } = run(dbError('23503'));
    expect(statusCode).toBe(409);
    expect(JSON.stringify(body)).not.toContain('UQ_');
  });

  // Constituição VI: violação de constraint vira 409, não 500 (C1 do analyze da feature 008).
  it.each([
    ['CHECK (23514)', '23514'],
    ['gatilho de integridade (23000, código de categoria imutável)', '23000'],
  ])('violação de %s vira 409 genérico, sem constraint, valor nem SQL', (_label, code) => {
    const { statusCode, body } = run(dbError(code));
    expect(statusCode).toBe(409);
    expect(body.message).toBe('A operação conflita com um registro existente.');
    const text = JSON.stringify(body);
    expect(text).not.toContain('UQ_');
    expect(text).not.toContain('a@b.c');
    expect(text).not.toContain('INSERT');
    expect(text).not.toContain(SEGREDO);
  });

  it('outro erro de banco continua 500 genérico', () => {
    const { statusCode, body } = run(dbError('42P01'));
    expect(statusCode).toBe(500);
    expect(JSON.stringify(body)).not.toContain(SEGREDO);
  });

  it('erro de parse do corpo (JSON malformado) vira 400 com mensagem fixa, sem trecho do corpo', () => {
    const parseError = Object.assign(new SyntaxError(`Unexpected token 'T', "${SEGREDO}" is not valid JSON`), {
      status: 400,
      statusCode: 400,
      type: 'entity.parse.failed',
      body: SEGREDO,
      expose: true,
    });
    const { statusCode, body } = run(parseError);
    expect(statusCode).toBe(400);
    expect(body.error).toBe('Bad Request');
    expect(JSON.stringify(body)).not.toContain(SEGREDO);
  });

  it('erro de parse já convertido pelo Nest (BadRequestException com cause) também tem mensagem fixa', () => {
    const cause = Object.assign(new SyntaxError(`Unexpected token 'X', "${SEGREDO}" is not valid JSON`), {
      status: 400,
      type: 'entity.parse.failed',
    });
    const { statusCode, body } = run(new BadRequestException(cause.message, { cause }));
    expect(statusCode).toBe(400);
    expect(JSON.stringify(body)).not.toContain(SEGREDO);
  });

  it('URIError de parâmetro mal codificado (convertido pelo Nest) não repete o caminho', () => {
    const cause = Object.assign(new URIError(`Failed to decode param '%FF${SEGREDO}'`), { status: 400 });
    const { statusCode, body } = run(new BadRequestException(cause.message, { cause }));
    expect(statusCode).toBe(400);
    expect(JSON.stringify(body)).not.toContain(SEGREDO);
  });

  it('http-error de corpo grande (convertido pelo Nest) tem mensagem fixa', () => {
    const cause = Object.assign(new Error(`request entity too large ${SEGREDO}`), {
      statusCode: 413,
      status: 413,
      expose: true,
      type: 'entity.too.large',
    });
    const { statusCode, body } = run(new HttpException(cause.message, 413, { cause }));
    expect(statusCode).toBe(413);
    expect(JSON.stringify(body)).not.toContain(SEGREDO);
  });

  it('404 de rota inexistente não repete o caminho nem a query string', () => {
    const { statusCode, body } = run(new NotFoundException('Cannot GET /api/x?protocol=DV-SEGREDO'));
    expect(statusCode).toBe(404);
    expect(JSON.stringify(body)).not.toContain('DV-SEGREDO');
  });

  it('gera um requestId quando a requisição ainda não tem um', () => {
    const { body } = run(new BadRequestException(), { id: undefined });
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('HttpExceptionFilter: erros de domínio com código (D56)', () => {
  it('repassa code e details; mensagem fixa', () => {
    const { statusCode, body } = run(
      new DomainConflictError('USER_HAS_ASSIGNED_REPORTS', 'A pessoa tem denúncias atribuídas.', {
        assignedReports: 3,
      }),
    );
    expect(statusCode).toBe(409);
    expect(body).toEqual({
      statusCode: 409,
      error: 'Conflict',
      message: 'A pessoa tem denúncias atribuídas.',
      code: 'USER_HAS_ASSIGNED_REPORTS',
      details: { assignedReports: 3 },
      requestId: REQUEST_ID,
    });
  });

  it('sem details, o corpo não traz a chave', () => {
    const { body } = run(new DomainConflictError('LAST_ACTIVE_ADMIN', 'Precisa sobrar um Administrador ativo.'));
    expect(body).toMatchObject({ code: 'LAST_ACTIVE_ADMIN' });
    expect('details' in body).toBe(false);
  });

  it('erros comuns continuam sem code', () => {
    const { body } = run(new ConflictException('Conflito'));
    expect('code' in body).toBe(false);
  });

  it.each([
    ['texto livre', { motivo: 'senha XQZ' }],
    ['número quebrado', { n: 1.5 }],
    ['objeto', { n: { a: 1 } }],
    ['negativo', { n: -1 }],
  ])('details com %s é recusado na construção', (_caso, details) => {
    expect(() => new DomainConflictError('X_Y', 'Mensagem fixa.', details as never)).toThrow();
  });

  it.each(['minusculo', 'COM ESPACO', '', 'X'.repeat(65)])('code fora do formato (%s) é recusado', (code) => {
    expect(() => new DomainConflictError(code, 'Mensagem fixa.')).toThrow();
  });

  it('5xx de domínio sai sem code, exceto os códigos expostos dos anexos (feature 013) e do cofre de identidade (feature 014); mensagem sempre genérica', () => {
    const hidden = run(new DomainError(503, 'SERVICE_UNAVAILABLE', 'XQZ indisponível.'));
    expect(hidden.body).not.toHaveProperty('code');
    for (const code of ['ATTACHMENTS_BUSY', 'ANTIVIRUS_UNAVAILABLE', 'IDENTITY_SERVICE_UNAVAILABLE']) {
      const { statusCode, body } = run(new DomainError(503, code, 'XQZ texto do domínio.'));
      expect(statusCode).toBe(503);
      expect(body).toMatchObject({ code });
      expect(JSON.stringify(body)).not.toContain('XQZ');
    }
  });

  it('details aceita enum em maiúsculas e inteiros', () => {
    const { body } = run(new DomainError(422, 'PASSWORD_COMMON', 'Senha fraca.', { rule: 'PASSWORD_COMMON', min: 12 }));
    expect(body).toMatchObject({ statusCode: 422, details: { rule: 'PASSWORD_COMMON', min: 12 } });
  });

  it('toda resposta de erro sai sem cache (D64), inclusive a que nasce num guard', () => {
    for (const exception of [new Error('x'), dbError('23505')]) {
      const res = run(exception);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers.pragma).toBe('no-cache');
    }
  });
});
