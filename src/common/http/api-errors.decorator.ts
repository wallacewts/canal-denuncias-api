import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';

/** Status de erro de uma rota → códigos estáveis (D56) que ela pode devolver, ou uma descrição sem código. */
export type ApiErrorMap = Partial<
  Record<400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 423 | 429 | 500 | 503, readonly string[] | string>
>;

/**
 * Documenta as respostas de erro de uma rota no OpenAPI, todas no formato `ApiError`. Os códigos entram na descrição
 * (`códigos: A, B`), que o teste de contrato com o front confere (feature 006, R12).
 */
export function ApiErrors(errors: ApiErrorMap): MethodDecorator {
  return applyDecorators(
    ...Object.entries(errors).map(([status, value]) => {
      const codes = Array.isArray(value) ? (value as string[]) : [];
      const description = typeof value === 'string' ? value : `códigos: ${codes.join(', ')}`;
      return ApiResponse({
        status: Number(status),
        description,
        schema: { $ref: '#/components/schemas/ApiError' },
      });
    }),
  );
}

/**
 * 429 com o cabeçalho `Retry-After` (inteiro, segundos) que os limites de tentativas e de envio já mandam (feature 017,
 * D120). O `ApiErrors` não declara cabeçalhos.
 */
export function ApiTooManyRequests(description: string): MethodDecorator {
  return ApiResponse({
    status: 429,
    description,
    headers: {
      'Retry-After': {
        description: 'Segundos até a janela do limite acabar.',
        schema: { type: 'integer', minimum: 1 },
      },
    },
    schema: { $ref: '#/components/schemas/ApiError' },
  });
}

/** 503 genérico, sem código (cofre de chaves ou outra dependência fora do ar); nada é gravado (feature 017, D120). */
export function ApiUnavailable(description: string): MethodDecorator {
  return ApiResponse({ status: 503, description, schema: { $ref: '#/components/schemas/ApiError' } });
}

/** Descrição do 503 do cofre de chaves ao cifrar `what` com a chave da denúncia. */
export const keysUnavailable = (what: string) =>
  `cofre de chaves indisponível ao cifrar ${what} (genérico, sem código); nada é gravado`;
