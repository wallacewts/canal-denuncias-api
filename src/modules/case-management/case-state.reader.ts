import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { CASE_STATE_SQL, type CaseRow } from './case-state.js';

/**
 * Leitura do estado do caso antes da gravação condicionada. Provider injetável só para o teste de concorrência
 * simular uma mudança entre a leitura e a gravação (research R11); em produção é a leitura direta.
 */
export const CASE_STATE_READER = Symbol('CASE_STATE_READER');

export interface CaseStateReader {
  read(reportId: string): Promise<CaseRow | null>;
}

@Injectable()
export class DbCaseStateReader implements CaseStateReader {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async read(reportId: string): Promise<CaseRow | null> {
    const [row] = (await this.ds.query(CASE_STATE_SQL, [reportId])) as CaseRow[];
    return row ?? null;
  }
}
