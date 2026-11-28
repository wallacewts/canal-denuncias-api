import { Inject, Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { paginate } from '../../common/pagination/cursor.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { newRecordId } from '../crypto/record-id.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import { User } from '../users/entities/user.entity.js';
import { CaseTextCipher } from './case-text-cipher.js';
import type { InternalNotePage, InternalNoteView } from './case.responses.js';
import type { NotesQuery } from './case.schemas.js';
import { InternalNote } from './entities/internal-note.entity.js';

const BODY_FIELD = 'internal_notes.body_enc';

/**
 * Notas internas (CASE-06, research R8, D86). Escrita com `reports.treat` (Gestora ou Analista atribuída), leitura com
 * `reports.read` (o DPO lê, D20). Texto cifrado com a DEK da denúncia antes da transação (AAD pelo id da nota); a página
 * é aberta com uma chamada ao Vault e a leitura vai para a trilha antes da resposta. Nenhuma rota pública lê notas.
 */
@Injectable()
export class InternalNotesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly audit: AuditService,
    private readonly cipher: CaseTextCipher,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
  ) {}

  async create(user: StaffUser, reportId: string, body: string): Promise<InternalNoteView> {
    const facts = await this.access.resolve(user, reportId, 'reports.treat', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'treat', user, facts);
    const id = newRecordId();
    const bodyEnc = await this.cipher.seal(reportId, BODY_FIELD, id, body);
    const createdAt = this.clock.now();
    await this.ds.transaction(async (m) => {
      await m.insert(InternalNote, { id, reportId, authorId: user.id, bodyEnc, createdAt });
      await this.audit.record(
        {
          action: AuditAction.INTERNAL_NOTE_CREATED,
          resourceType: AuditResourceType.INTERNAL_NOTE,
          resourceId: id,
          result: AuditResult.SUCCESS,
          metadata: { reportId },
        },
        m,
      );
    });
    const author = await this.ds
      .getRepository(User)
      .findOne({ where: { id: user.id }, select: { id: true, name: true } });
    return { id, author: { id: user.id, name: author?.name ?? '' }, createdAt: createdAt.toISOString(), body };
  }

  async list(user: StaffUser, reportId: string, query: NotesQuery): Promise<InternalNotePage> {
    const facts = await this.access.resolve(user, reportId, 'reports.read', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'read', user, facts);
    const qb = this.ds
      .getRepository(InternalNote)
      .createQueryBuilder('n')
      .leftJoin('n.author', 'a')
      .addSelect(['a.id', 'a.name'])
      .where('n.reportId = :reportId', { reportId });
    const page = await paginate(qb, { limit: query.limit, after: query.after });
    const bodies = await this.cipher.openMany(
      reportId,
      page.items.map((n) => ({ field: BODY_FIELD, recordId: n.id, sealed: n.bodyEnc })),
    );
    await this.audit.record({
      action: AuditAction.INTERNAL_NOTES_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: reportId,
      result: AuditResult.SUCCESS,
      metadata: { count: page.items.length },
    });
    return {
      items: page.items.map((n, i) => ({
        id: n.id,
        author: { id: n.authorId, name: n.author?.name ?? '' },
        createdAt: n.createdAt.toISOString(),
        body: bodies[i],
      })),
      nextCursor: page.nextCursor,
    };
  }
}
