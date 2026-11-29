import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import type { ReportStatus } from '../../common/enums/report-status.enum.js';
import { paginateByDue } from '../../common/pagination/cursor-due.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { scopePredicateSql } from '../access-control/report-scope.js';
import { Report } from '../reports/entities/report.entity.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import type { UpcomingPurgePage } from './retention.responses.js';
import type { UpcomingQuery } from './retention.schemas.js';

const DAY_MS = 86_400_000;

interface Row {
  id: string;
  protocol: string;
  category_id: string;
  category_code: string;
  category_name: string;
  status: ReportStatus;
  outcome: ReportOutcome | null;
  retention_until: Date;
  legal_hold: boolean;
}

/**
 * Próximos expurgos (RET-04, feature 016, D116): denúncias não expurgadas com data de expurgo até agora + `days`
 * (inclusive as vencidas e as com hold, marcadas), no escopo de `retention.manage` aplicado no `WHERE` (bloqueio por
 * conflito exclui), por data e id com cursor composto. Só metadados; sem registro na trilha (RET-04).
 */
@Injectable()
export class UpcomingPurgesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async list(user: StaffUser, query: UpcomingQuery): Promise<UpcomingPurgePage> {
    const until = new Date(this.clock.now().getTime() + query.days * DAY_MS);
    const scope = scopePredicateSql(user, 'retention.manage', 'r');
    const qb = this.ds
      .getRepository(Report)
      .createQueryBuilder('r')
      .select('r.id', 'id')
      .addSelect('r.protocol', 'protocol')
      .addSelect('c.id', 'category_id')
      .addSelect('c.code', 'category_code')
      .addSelect('c.name', 'category_name')
      .addSelect('r.status', 'status')
      .addSelect('r.outcome', 'outcome')
      .addSelect('r.retention_until', 'retention_until')
      .addSelect('r.legal_hold', 'legal_hold')
      .innerJoin('r.category', 'c')
      .where(scope.sql, scope.params)
      .andWhere('r.shredded_at IS NULL')
      .andWhere('r.retention_until IS NOT NULL')
      .andWhere('r.retention_until <= :until', { until });
    const page = await paginateByDue<Row>(qb, { limit: query.limit, after: query.after }, 'r', 'retention_until');
    return {
      items: page.items.map((row) => ({
        id: row.id,
        protocol: row.protocol,
        category: { id: row.category_id, code: row.category_code, name: row.category_name },
        status: row.status,
        outcome: row.outcome,
        retentionUntil: row.retention_until.toISOString(),
        legalHold: row.legal_hold,
      })),
      nextCursor: page.nextCursor,
    };
  }
}
