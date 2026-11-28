import { Injectable, StreamableFile } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { ReportAccessService } from '../access-control/report-access.service.js';
import { User } from '../users/entities/user.entity.js';
import type { AttachmentMimeType } from './attachment-codes.js';
import { AttachmentIngestService } from './attachment-ingest.service.js';
import type { AttachmentUpload } from './attachment-upload.interceptor.js';
import type { StaffAttachment, StaffAttachmentList } from './attachments.responses.js';
import { AttachmentsService } from './attachments.service.js';

/**
 * Anexos pela área administrativa (ATT-03, ATT-04; D98, D99). Rota por id: `resolve` antes de tudo (404 igual para
 * inexistente e fora do escopo, auditado; 410 expurgada) e `authorize` com os fatos devolvidos; só depois a consulta ao
 * anexo. Lista e download com `reports.read` (o DPO lê); envio com `reports.treat`.
 */
@Injectable()
export class StaffAttachmentsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: ReportAccessService,
    private readonly authorization: AuthorizationService,
    private readonly attachments: AttachmentsService,
    private readonly ingest: AttachmentIngestService,
  ) {}

  async list(user: StaffUser, reportId: string): Promise<StaffAttachmentList> {
    await this.readable(user, reportId);
    return this.attachments.listForStaff(reportId);
  }

  async content(user: StaffUser, reportId: string, attachmentId: string): Promise<StreamableFile> {
    await this.readable(user, reportId);
    return this.attachments.downloadForStaff(reportId, attachmentId);
  }

  async upload(
    user: StaffUser,
    reportId: string,
    upload: AttachmentUpload,
    messageId: string | undefined,
  ): Promise<StaffAttachment> {
    const facts = await this.access.resolve(user, reportId, 'reports.treat', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'treat', user, facts);
    const saved = await this.ingest.ingest({
      reportId,
      uploader: { type: 'STAFF', userId: user.id },
      upload,
      messageRef: messageId,
    });
    const author = await this.ds
      .getRepository(User)
      .findOne({ where: { id: user.id }, select: { id: true, name: true } });
    return {
      id: saved.id,
      name: saved.name!,
      mimeType: saved.mimeType as AttachmentMimeType,
      sizeBytes: saved.sizeBytes,
      uploadedBy: { type: 'STAFF', user: { id: user.id, name: author?.name ?? '' } },
      messageId: saved.messageId,
      scanStatus: 'CLEAN',
      createdAt: saved.createdAt.toISOString(),
    };
  }

  private async readable(user: StaffUser, reportId: string): Promise<void> {
    const facts = await this.access.resolve(user, reportId, 'reports.read', { content: true });
    await this.authorization.authorize(ReportsPolicy, 'read', user, facts);
  }
}
