import request from 'supertest';
import { DataSource } from 'typeorm';
import { CONSTRAINT_SECRET, DbConstraintFixtureModule } from '../support/fixtures/db-constraint-fixture.module.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

/**
 * Violação de constraint vira 409, não 500 (constituição VI, C1 do analyze da feature 008): CHECK e gatilho violados
 * por SQL direto respondem 409 com a mensagem genérica de conflito, sem valor, nome de constraint ou SQL na resposta
 * nem no log, e nada muda no banco.
 */
describe('Erros de constraint do banco (e2e)', () => {
  let t: TestApp;
  let ds: DataSource;

  beforeAll(async () => {
    t = await createTestApp({ imports: [DbConstraintFixtureModule] });
    ds = t.app.get(DataSource);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it.each([
    ['CHECK de retenção', 'check', 'CHK_settings'],
    ['gatilho do código de categoria', 'trigger', 'categories_code_immutable'],
  ])('%s violado: 409 genérico, sem vazar nada', async (_label, route, internalName) => {
    t.logs.clear();
    const res = await request(t.app.getHttpServer()).post(`/api/public/v1/db-constraint-fixtures/${route}`).expect(409);
    expect(res.body).toMatchObject({ statusCode: 409, message: 'A operação conflita com um registro existente.' });
    for (const text of [JSON.stringify(res.body), t.logs.text()]) {
      expect(text).not.toContain(CONSTRAINT_SECRET);
      expect(text).not.toContain('XQZ');
      expect(text).not.toContain(internalName);
      expect(text).not.toContain('UPDATE ');
    }
  });

  it('nada mudou no banco', async () => {
    const [{ value }] = (await ds.query(`SELECT value FROM settings WHERE key = 'retention.invalidDays'`)) as Array<{
      value: unknown;
    }>;
    expect(value).toBe(180);
    const [{ count }] = (await ds.query(
      `SELECT count(*)::int AS count FROM categories WHERE code = 'DATA_LEAK'`,
    )) as Array<{
      count: number;
    }>;
    expect(count).toBe(1);
  });
});
