import { Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { CASE_STATE_SQL, toCaseState, type CaseRow } from './case-state.js';
import type { ReportCaseState } from './case.responses.js';

/** Estado do caso depois de uma escrita (D86): relido do banco já com a transação confirmada. */
@Injectable()
export class CaseStateService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async state(user: StaffUser, reportId: string): Promise<ReportCaseState> {
    const [row] = (await this.ds.query(CASE_STATE_SQL, [reportId])) as CaseRow[];
    // Removida entre a escrita e a leitura: erro genérico, sem 404 próprio.
    if (!row) throw new InternalServerErrorException('Denúncia indisponível.');
    return toCaseState(row, user, this.clock.now());
  }
}
