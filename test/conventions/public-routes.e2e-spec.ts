import { Controller, Get, RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryModule, DiscoveryService, MetadataScanner } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { API_AREA_METADATA, PUBLIC_CACHE_METADATA, PublicApi } from '../../src/common/http/route-decorators.js';
import { PublicFixtureModule } from '../support/fixtures/public-fixture.module.js';
import { Role } from '../../src/common/enums/role.enum.js';
import { testIdentity } from '../support/fake-identity.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

/** Rotas com cache público (D64): só respostas iguais para todos. Rota nova aqui exige justificativa na revisão. */
const PUBLIC_CACHE_ALLOWED = ['GET public/v1/categories'];

/** Rotas registradas (de qualquer área) que carregam a marca `PublicCache`, como `MÉTODO caminho`. */
function routesWithPublicCache(app: INestApplication): Array<{ key: string; area: unknown }> {
  const discovery = app.get(DiscoveryService);
  const scanner = new MetadataScanner();
  const found: Array<{ key: string; area: unknown }> = [];
  for (const wrapper of discovery.getControllers()) {
    const type = wrapper.metatype as (new (...args: never[]) => object) | undefined;
    if (!type) continue;
    const base = String(Reflect.getMetadata(PATH_METADATA, type) ?? '');
    for (const method of scanner.getAllMethodNames(type.prototype)) {
      const handler = (type.prototype as Record<string, unknown>)[method] as object;
      if (Reflect.getMetadata(PUBLIC_CACHE_METADATA, handler) === undefined) continue;
      const verb = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
      const path = String(Reflect.getMetadata(PATH_METADATA, handler) ?? '/');
      found.push({
        key: `${verb} ${[base, path].filter((p) => p && p !== '/').join('/')}`,
        area: Reflect.getMetadata(API_AREA_METADATA, type),
      });
    }
  }
  return found;
}

/** Único parâmetro de caminho aceito em rota pública: o UUID aleatório do anexo (FR-023). */
const ALLOWED_PUBLIC_PARAMS = new Set(['attachmentId']);

/**
 * Percorre todos os controllers registrados e devolve as rotas públicas com parâmetro de caminho proibido.
 * Uma rota pública nova que tente levar protocolo, chave ou dado pessoal no caminho faz este teste falhar.
 */
function findPublicRouteViolations(app: INestApplication): string[] {
  const discovery = app.get(DiscoveryService);
  const scanner = new MetadataScanner();
  const violations: string[] = [];

  for (const wrapper of discovery.getControllers()) {
    const type = wrapper.metatype as (new (...args: never[]) => object) | undefined;
    if (!type || Reflect.getMetadata(API_AREA_METADATA, type) !== 'public') continue;

    const base = String(Reflect.getMetadata(PATH_METADATA, type) ?? '');
    const paths = [base];
    for (const method of scanner.getAllMethodNames(type.prototype)) {
      const handler = (type.prototype as Record<string, unknown>)[method] as object;
      const routePath = Reflect.getMetadata(PATH_METADATA, handler);
      if (routePath !== undefined) paths.push(`${base}/${String(routePath)}`);
    }
    for (const path of paths) {
      for (const [, param] of path.matchAll(/:(\w+)/g)) {
        if (!ALLOWED_PUBLIC_PARAMS.has(param!)) violations.push(`${type.name}: /${path} (:${param})`);
      }
    }
  }
  return violations;
}

describe('Convenções das rotas públicas e administrativas (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ imports: [PublicFixtureModule, DiscoveryModule], identity: true });
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(() => t.logs.clear());

  it('nenhuma rota pública registrada tem parâmetro de caminho proibido', () => {
    expect(findPublicRouteViolations(t.app)).toEqual([]);
  });

  it('a verificação detecta uma rota pública com parâmetro proibido', async () => {
    @PublicApi('tracking')
    @Controller()
    class BadPublicController {
      @Get(':protocol')
      find() {
        return {};
      }
    }
    const moduleRef = await Test.createTestingModule({
      imports: [DiscoveryModule],
      controllers: [BadPublicController],
    }).compile();
    const bad = moduleRef.createNestApplication();
    await bad.init();
    try {
      expect(findPublicRouteViolations(bad)).toEqual([expect.stringContaining(':protocol')]);
    } finally {
      await bad.close();
    }
  });

  it('rota pública nunca devolve Set-Cookie e proíbe cache', async () => {
    const res = await request(t.app.getHttpServer()).get('/api/public/v1/fixtures/cookie').expect(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
  });

  it('rota pública com o único parâmetro permitido funciona e proíbe cache', async () => {
    const id = '0190a6e2-7c1b-7d3e-9f00-1a2b3c4d5e6f';
    const res = await request(t.app.getHttpServer()).get(`/api/public/v1/fixtures/attachments/${id}`).expect(200);
    expect(res.body).toEqual({ attachmentId: id });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rota administrativa também proíbe cache', async () => {
    const res = await request(t.app.getHttpServer())
      .get('/api/admin/v1/fixtures/sensitive')
      .set(testIdentity('0190a6e2-7c1b-7d3e-9f00-1a2b3c4d5e6f', Role.ANALYST))
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
  });

  it('cache público só nas rotas da lista, todas públicas e GET (D64)', () => {
    const routes = routesWithPublicCache(t.app);
    expect(routes.map((r) => r.key).sort()).toEqual([...PUBLIC_CACHE_ALLOWED].sort());
    for (const route of routes) expect(route.area, route.key).toBe('public');
  });

  it('a rota com cache público responde public, max-age=60, sem Pragma e sem cookie', async () => {
    const res = await request(t.app.getHttpServer()).get('/api/public/v1/categories').expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.headers['pragma']).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('requisição pública com X-Forwarded-For não deixa o IP em nenhuma linha de log', async () => {
    await request(t.app.getHttpServer())
      .get('/api/public/v1/fixtures/cookie')
      .set('X-Forwarded-For', '198.51.100.23')
      .set('User-Agent', 'Agente-Do-Denunciante/2.0')
      .expect(200);
    const text = t.logs.text();
    expect(text).toContain('/api/public/v1/fixtures/cookie');
    expect(text).not.toContain('198.51.100.23');
    expect(text).not.toContain('Agente-Do-Denunciante');
  });
});
