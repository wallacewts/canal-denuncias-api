import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { NoStoreInterceptor } from './no-store.interceptor.js';
import { AdminApi, PublicApi, PublicCache } from './route-decorators.js';

@PublicApi('probe')
class PublicProbe {
  @PublicCache(60)
  cached() {}

  plain() {}
}

@AdminApi('probe')
class AdminProbe {
  @PublicCache(60)
  cached() {}
}

/** Resposta mínima: guarda os cabeçalhos escritos. */
function fakeResponse() {
  const headers = new Map<string, unknown>();
  const res = {
    setHeader: (name: string, value: unknown) => {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    removeHeader: (name: string) => headers.delete(name.toLowerCase()),
  };
  return { res, headers };
}

function run(type: new () => object, method: string, httpMethod: string) {
  const { res, headers } = fakeResponse();
  const handler = Object.getOwnPropertyDescriptor(type.prototype, method)!.value as () => void;
  const context = {
    getHandler: () => handler,
    getClass: () => type,
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: httpMethod }) }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of(null) };
  new NoStoreInterceptor(new Reflector()).intercept(context, next);
  return { res, headers };
}

describe('NoStoreInterceptor e PublicCache (D64)', () => {
  it('rota pública GET com PublicCache: cache público curto e sem Pragma', () => {
    const { headers } = run(PublicProbe, 'cached', 'GET');
    expect(headers.get('cache-control')).toBe('public, max-age=60');
    expect(headers.has('pragma')).toBe(false);
  });

  it('rota pública sem PublicCache: no-store', () => {
    const { headers } = run(PublicProbe, 'plain', 'GET');
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('pragma')).toBe('no-cache');
  });

  it.each([
    ['POST na área pública', PublicProbe, 'POST'],
    ['GET na área administrativa', AdminProbe, 'GET'],
  ] as const)('PublicCache ignorado em %s: no-store', (_label, type, httpMethod) => {
    const { headers } = run(type, 'cached', httpMethod);
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('pragma')).toBe('no-cache');
  });

  it('área pública com cache continua descartando Set-Cookie', () => {
    const { res, headers } = run(PublicProbe, 'cached', 'GET');
    res.setHeader('Set-Cookie', 'a=b');
    expect(headers.has('set-cookie')).toBe(false);
  });

  it('PublicCache recusa duração inválida', () => {
    expect(() => PublicCache(0)).toThrow();
    expect(() => PublicCache(1.5)).toThrow();
    expect(() => PublicCache(3601)).toThrow();
  });
});
