import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, type TestApp } from '../support/test-app.js';

/** Validador do portal (feature 002 do front, só leitura). Sem o repositório ao lado (CI), a conferência é pulada. */
const PORTAL_TYPES = join(
  import.meta.dirname,
  '../../../canal-denuncias-web/projects/portal/src/app/features/new-report/report-submission.types.ts',
);

/**
 * Lista pública de categorias (US1, CAT-01, FR-001, FR-002, SC-001, SC-002): só as ativas, na ordem, no formato que
 * o portal valida, com cache público de 60 s, sem cookie e sem nenhum registro de IP ou user-agent.
 */
describe('GET /api/public/v1/categories (e2e)', () => {
  let t: TestApp;
  let ds: DataSource;
  const list = () => request(t.app.getHttpServer()).get('/api/public/v1/categories');

  beforeAll(async () => {
    t = await createTestApp();
    ds = t.app.get(DataSource);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(async () => {
    // Cada teste deixa só as 3 categorias iniciais, ativas e na ordem original.
    await ds.query(
      `DELETE FROM categories WHERE code NOT IN ('DATA_LEAK', 'BAD_SECURITY_PRACTICE', 'SUSPICIOUS_ACTIVITY')`,
    );
    await ds.query(
      `UPDATE categories SET active = true, sort_order = CASE code WHEN 'DATA_LEAK' THEN 1 WHEN 'BAD_SECURITY_PRACTICE' THEN 2 ELSE 3 END`,
    );
  });

  it('as 3 iniciais, na ordem, só com code, name e description', async () => {
    const res = await list().expect(200);
    expect(res.body.map((c: { code: string }) => c.code)).toEqual([
      'DATA_LEAK',
      'BAD_SECURITY_PRACTICE',
      'SUSPICIOUS_ACTIVITY',
    ]);
    for (const item of res.body as Array<Record<string, unknown>>) {
      expect(Object.keys(item).sort()).toEqual(['code', 'description', 'name']);
    }
    expect(res.body[0]).toEqual({
      code: 'DATA_LEAK',
      name: 'Vazamento de dados',
      description: 'Dados da empresa, de clientes ou de colaboradores expostos ou acessados indevidamente.',
    });
  });

  it('sem descrição: description null (o campo sempre presente)', async () => {
    await ds.query(`INSERT INTO categories (code, name, sort_order) VALUES ('SEM_DESCRICAO', 'Sem descrição', 9)`);
    const res = await list().expect(200);
    expect(res.body.at(-1)).toEqual({ code: 'SEM_DESCRICAO', name: 'Sem descrição', description: null });
  });

  it('desativada some; empate de ordem desempata pelo código', async () => {
    await ds.query(`UPDATE categories SET active = false WHERE code = 'SUSPICIOUS_ACTIVITY'`);
    await ds.query(`UPDATE categories SET sort_order = 5 WHERE code IN ('DATA_LEAK', 'BAD_SECURITY_PRACTICE')`);
    const res = await list().expect(200);
    expect(res.body.map((c: { code: string }) => c.code)).toEqual(['BAD_SECURITY_PRACTICE', 'DATA_LEAK']);
  });

  it('nenhuma ativa: lista vazia', async () => {
    await ds.query(`UPDATE categories SET active = false`);
    expect((await list().expect(200)).body).toEqual([]);
  });

  it('cache público de 60 s, sem Pragma e sem cookie', async () => {
    const res = await list().expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.headers['pragma']).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('com X-Forwarded-For e user-agent: nada de IP ou user-agent em log nem na trilha', async () => {
    const [{ count: before }] = (await ds.query(`SELECT count(*)::int AS count FROM audit_logs`)) as Array<{
      count: number;
    }>;
    await list()
      .set('X-Forwarded-For', '198.51.100.77')
      .set('User-Agent', 'Agente-XQZ/1.0')
      .set('Cookie', 'sid=XQZ')
      .expect(200);
    const text = t.logs.text();
    expect(text).not.toContain('198.51.100.77');
    expect(text).not.toContain('Agente-XQZ');
    const [{ count: after }] = (await ds.query(`SELECT count(*)::int AS count FROM audit_logs`)) as Array<{
      count: number;
    }>;
    expect(after).toBe(before);
  });

  it.skipIf(!existsSync(PORTAL_TYPES))('o validador do portal (toCategories) aceita a resposta real', async () => {
    const { toCategories } = (await import(PORTAL_TYPES)) as { toCategories: (body: unknown) => unknown[] };
    await ds.query(`INSERT INTO categories (code, name, sort_order) VALUES ('SEM_DESCRICAO', 'Sem descrição', 9)`);
    const res = await list().expect(200);
    expect(toCategories(res.body)).toEqual(res.body);
  });
});
