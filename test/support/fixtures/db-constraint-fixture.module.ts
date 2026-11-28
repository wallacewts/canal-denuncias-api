import { HttpCode, Module, Post } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { PublicApi } from '../../../src/common/http/route-decorators.js';

/** Valor que nunca pode aparecer na resposta nem no log. */
export const CONSTRAINT_SECRET = 'VALOR-SECRETO-XQZ';

/**
 * Rotas SÓ DE TESTE (C1 do analyze da feature 008): violam regras do banco por SQL direto, como faria um bug, para
 * provar que o filtro global responde 409 genérico sem ecoar valor, nome de constraint ou SQL.
 */
@PublicApi('db-constraint-fixtures')
export class DbConstraintFixtureController {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** CHECK: parâmetro de retenção com texto no lugar do número. */
  @Post('check')
  @HttpCode(200)
  async check() {
    await this.ds.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'retention.invalidDays'`, [
      JSON.stringify(CONSTRAINT_SECRET),
    ]);
    return { ok: true };
  }

  /** Gatilho: o código da categoria é imutável. */
  @Post('trigger')
  @HttpCode(200)
  async trigger() {
    await this.ds.query(`UPDATE categories SET code = $1 WHERE code = 'DATA_LEAK'`, ['CODIGO_XQZ_SECRETO']);
    return { ok: true };
  }
}

@Module({ controllers: [DbConstraintFixtureController] })
export class DbConstraintFixtureModule {}
