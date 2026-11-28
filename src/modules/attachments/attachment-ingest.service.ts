import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Inject, Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { DataSource, EntityManager } from 'typeorm';
import { z } from 'zod';
import { ActorType } from '../../common/enums/actor-type.enum.js';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { ScanStatus } from '../../common/enums/scan-status.enum.js';
import { DomainError } from '../../common/http/domain-error.js';
import type { Env } from '../../config/env.schema.js';
import { ClamavClient } from '../../infra/antivirus/clamav.client.js';
import { HMAC_KEYS, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { addValidatedJob, jobPayloadSchema } from '../../infra/queue/job-payload.schema.js';
import { jobId } from '../../infra/queue/job-defaults.js';
import { QUEUES } from '../../infra/queue/queue.module.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { lockReport, type LockedReport } from '../case-management/case-locks.js';
import { isOpen } from '../case-management/report-state-machine.js';
import { SettingsService } from '../catalog/settings.service.js';
import { DataKeyService } from '../crypto/data-key.service.js';
import { encryptionContext } from '../crypto/encryption-context.js';
import { RecordCipher } from '../crypto/record-cipher.service.js';
import { newRecordId } from '../crypto/record-id.js';
import { createEncryptStream } from '../crypto/stream-cipher.js';
import { messagePublicId } from '../messages/message-public-id.js';
import { reporterCanReply, toPublicStatus } from '../public-tracking/public-status.js';
import { REPORTS_CLOCK, type ReportsClock } from '../reports/reports-clock.js';
import type { AttachmentRejectionReason } from './attachment-codes.js';
import type { AttachmentUpload } from './attachment-upload.interceptor.js';
import { invalidUpload } from './attachment-upload.interceptor.js';
import { Attachment } from './entities/attachment.entity.js';
import { AttachmentRejection, rejectionError, STAFF_ATTACHMENT_CAP } from './attachments-policy.js';
import { detectContentType } from './content-type.js';
import { sanitizeFileName } from './file-name.js';
import { scrubMetadata } from './metadata-scrubber.js';

export const ORPHAN_CHECK_JOB = 'attachment-orphan-check';
/** Payload da verificação de órfão: só a chave aleatória do objeto (nada da denúncia vai para o Redis). */
export const orphanCheckPayload = jobPayloadSchema({ storageKey: z.uuid() });

export const NAME_FIELD = 'attachments.original_name_enc';
export const OBJECT_FIELD = 'attachments.object';

export type Uploader = { type: 'REPORTER' } | { type: 'STAFF'; userId: string };

export interface IngestInput {
  reportId: string;
  uploader: Uploader;
  upload: AttachmentUpload;
  /** Denunciante: id público da mensagem; equipe: UUID da mensagem. */
  messageRef?: string;
}

export interface IngestedAttachment {
  id: string;
  messageId: string | null;
  reporterSeq: number | null;
  name: string | null;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
}

interface Checked {
  messageId: string | null;
}

/**
 * Pipeline único de recebimento (ATT-01, feature 013, D94 a D97, D100), para o denunciante e para a equipe:
 * tamanho (no interceptor) → pré-checagem sem trava → tipo pelo conteúdo → antivírus no original → metadados →
 * verificação de órfão agendada → cifra em fluxo com a DEK da denúncia e `put` com chave aleatória → transação com a
 * denúncia travada, checagens refeitas, linha `CLEAN` e `ATTACHMENT_UPLOADED`. Falha depois do `put` apaga o objeto.
 * Nada do conteúdo nem do nome vai para log, trilha, erro, Redis ou disco; o nome enviado pelo denunciante é descartado.
 */
@Injectable()
export class AttachmentIngestService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly antivirus: ClamavClient,
    private readonly storage: StorageService,
    private readonly dataKeys: DataKeyService,
    private readonly records: RecordCipher,
    private readonly settings: SettingsService,
    @InjectQueue(QUEUES.attachments) private readonly queue: Queue,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
    @Inject(ConfigService) config: ConfigService<Env, true>,
  ) {
    this.orphanDelayMs = config.get('ATTACHMENT_ORPHAN_CHECK_DELAY_SECONDS', { infer: true }) * 1000;
  }

  private readonly orphanDelayMs: number;

  async ingest(input: IngestInput): Promise<IngestedAttachment> {
    const { reportId, uploader, upload } = input;
    const buffers: Buffer[] = [];
    try {
      if (upload.tooLarge) return await this.reject(reportId, 'TOO_LARGE', { max: upload.maxBytes });
      const file = upload.file;
      if (!file) throw invalidUpload();
      buffers.push(file.buffer);
      const original = file.buffer;
      // Pré-checagem sem trava: recusa cedo, antes do antivírus e do cofre (as mesmas regras valem de novo na trava).
      const cap = await this.capFor(uploader);
      await this.guarded(reportId, cap, () => this.check(this.ds.manager, reportId, uploader, input.messageRef, cap));

      const type = await this.guarded(reportId, cap, () => detectContentType(original));
      const verdict = await this.antivirus.scan(original);
      if (verdict === 'INFECTED') return await this.reject(reportId, 'INFECTED');
      const content = await this.guarded(reportId, cap, () => scrubMetadata(original, type.mimeType));
      if (content !== original) buffers.push(content);
      const staffName = uploader.type === 'STAFF' ? sanitizeFileName(file.originalname, type.ext) : null;

      const id = newRecordId();
      const storageKey = randomUUID();
      await this.scheduleOrphanCheck(storageKey);
      const { nameEnc, ciphertextHash } = await this.encryptAndStore(reportId, id, storageKey, content, staffName);

      let saved: IngestedAttachment;
      try {
        saved = await this.ds.transaction(async (m) => {
          const checked = await this.check(m, reportId, uploader, input.messageRef, cap, true);
          const reporterSeq = uploader.type === 'REPORTER' ? await this.nextSeq(m, reportId) : null;
          const createdAt = this.clock.now();
          await m.insert(Attachment, {
            id,
            reportId,
            messageId: checked.messageId,
            uploadedByType: uploader.type === 'REPORTER' ? ActorType.REPORTER : ActorType.STAFF,
            uploadedById: uploader.type === 'STAFF' ? uploader.userId : null,
            reporterSeq,
            storageKey,
            originalNameEnc: nameEnc,
            mimeType: type.mimeType,
            sizeBytes: content.length,
            ciphertextHash,
            scanStatus: ScanStatus.CLEAN,
            createdAt,
          });
          await this.audit.record(
            {
              action: AuditAction.ATTACHMENT_UPLOADED,
              resourceType: AuditResourceType.ATTACHMENT,
              resourceId: id,
              result: AuditResult.SUCCESS,
              metadata: {
                reportId,
                ...(checked.messageId ? { messageId: checked.messageId } : {}),
                mimeType: type.mimeType,
                sizeBytes: content.length,
              },
            },
            m,
          );
          return {
            id,
            messageId: checked.messageId,
            reporterSeq,
            name: staffName,
            mimeType: type.mimeType,
            sizeBytes: content.length,
            createdAt,
          };
        });
      } catch (error) {
        await this.storage.delete(storageKey).catch(() => undefined);
        if (error instanceof AttachmentRejection) return await this.reject(reportId, error.reason, { max: cap });
        throw error;
      }
      await this.queue.remove(jobId(ORPHAN_CHECK_JOB, storageKey)).catch(() => undefined);
      return saved;
    } finally {
      for (const buf of buffers) buf.fill(0);
    }
  }

  /** Executa um passo que pode recusar o conteúdo; a recusa vira trilha e o erro HTTP do contrato. */
  private async guarded<T>(reportId: string, cap: number, step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      if (error instanceof AttachmentRejection) return this.reject(reportId, error.reason, { max: cap });
      throw error;
    }
  }

  private async capFor(uploader: Uploader): Promise<number> {
    return uploader.type === 'REPORTER' ? this.settings.get('attachments.reporterMaxFiles') : STAFF_ATTACHMENT_CAP;
  }

  /**
   * Status, quantidade e mensagem ligada. Na transação (`locked`), com a denúncia travada: serializa com as transições e
   * com envios simultâneos (a quantidade nunca passa do teto).
   */
  private async check(
    m: EntityManager,
    reportId: string,
    uploader: Uploader,
    messageRef: string | undefined,
    cap: number,
    locked = false,
  ): Promise<Checked> {
    const report = locked ? await lockReport(m, reportId) : await this.readReport(m, reportId);
    const open =
      uploader.type === 'REPORTER'
        ? reporterCanReply(toPublicStatus(report.status, report.outcome))
        : isOpen(report.status);
    if (!open) throw new AttachmentRejection('REPORT_CLOSED');
    const [{ count }] = (await m.query(
      `SELECT count(*)::int AS count FROM attachments WHERE report_id = $1 AND uploaded_by_type = $2::actor_type`,
      [reportId, uploader.type],
    )) as Array<{ count: number }>;
    if (count >= cap) throw new AttachmentRejection('LIMIT_REACHED');
    return {
      messageId: messageRef === undefined ? null : await this.resolveMessage(m, reportId, uploader, messageRef),
    };
  }

  private async readReport(m: EntityManager, reportId: string): Promise<LockedReport> {
    const [row] = (await m.query(
      `SELECT status, outcome, assigned_to_id::text AS assigned_to_id FROM reports WHERE id = $1`,
      [reportId],
    )) as LockedReport[];
    if (!row) throw new InternalServerErrorException('Denúncia indisponível.');
    return row;
  }

  /**
   * Mensagem ligada: do próprio denunciante (pelo id público, comparado entre as mensagens dele na denúncia) ou da
   * equipe (pelo UUID, na mesma denúncia). Outra coisa: recusa `INVALID_MESSAGE`.
   */
  private async resolveMessage(
    m: EntityManager,
    reportId: string,
    uploader: Uploader,
    messageRef: string,
  ): Promise<string> {
    if (uploader.type === 'REPORTER') {
      const rows = (await m.query(
        `SELECT id::text AS id FROM messages WHERE report_id = $1 AND author_type = 'REPORTER'`,
        [reportId],
      )) as Array<{ id: string }>;
      const found = rows.find((r) => messagePublicId(this.keys, r.id) === messageRef);
      if (!found) throw new AttachmentRejection('INVALID_MESSAGE');
      return found.id;
    }
    const [row] = (await m.query(
      `SELECT id::text AS id FROM messages WHERE id = $1 AND report_id = $2 AND author_type = 'STAFF'`,
      [messageRef, reportId],
    )) as Array<{ id: string }>;
    if (!row) throw new AttachmentRejection('INVALID_MESSAGE');
    return row.id;
  }

  private async nextSeq(m: EntityManager, reportId: string): Promise<number> {
    const [{ seq }] = (await m.query(
      `SELECT COALESCE(max(reporter_seq), 0)::int + 1 AS seq FROM attachments WHERE report_id = $1`,
      [reportId],
    )) as Array<{ seq: number }>;
    return seq;
  }

  /** Agenda a verificação de órfão antes do `put` (D100). Sem a fila, o envio é recusado antes de gravar. */
  private async scheduleOrphanCheck(storageKey: string): Promise<void> {
    try {
      await addValidatedJob(
        this.queue,
        ORPHAN_CHECK_JOB,
        orphanCheckPayload,
        { storageKey },
        {
          jobId: jobId(ORPHAN_CHECK_JOB, storageKey),
          delay: this.orphanDelayMs,
        },
      );
    } catch {
      throw new DomainError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'SERVICE_UNAVAILABLE',
        'Serviço indisponível. Tente de novo mais tarde.',
      );
    }
  }

  /**
   * Uma chamada ao cofre (fora da transação): nome da equipe selado com AAD própria e o objeto cifrado em fluxo
   * (STREAM v1) direto para o storage. O fluxo de cifra guarda a própria cópia da chave e a zera no fim.
   */
  private async encryptAndStore(
    reportId: string,
    id: string,
    storageKey: string,
    content: Buffer,
    staffName: string | null,
  ): Promise<{ nameEnc: Buffer | null; ciphertextHash: string }> {
    const [row] = (await this.ds.query(`SELECT wrapped_dek FROM reports WHERE id = $1`, [reportId])) as Array<{
      wrapped_dek: Buffer | null;
    }>;
    if (!row?.wrapped_dek) throw new InternalServerErrorException('Denúncia indisponível.');
    try {
      return await this.dataKeys.withReportKey(row.wrapped_dek.toString('utf8'), async (dek) => {
        const nameEnc =
          staffName === null ? null : this.records.sealText(dek, encryptionContext(NAME_FIELD, id), staffName);
        const enc = createEncryptStream(dek, encryptionContext(OBJECT_FIELD, id));
        const upload = this.storage.put(storageKey, enc.stream);
        enc.stream.end(content);
        await upload;
        return { nameEnc, ciphertextHash: enc.ciphertextSha256() };
      });
    } catch (error) {
      await this.storage.delete(storageKey).catch(() => undefined);
      throw error;
    }
  }

  /** Grava `ATTACHMENT_REJECTED` (só o motivo em código) e lança o erro HTTP do contrato. */
  private async reject(reportId: string, reason: AttachmentRejectionReason, details?: { max: number }): Promise<never> {
    await this.audit.record({
      action: AuditAction.ATTACHMENT_REJECTED,
      resourceType: AuditResourceType.REPORT,
      resourceId: reportId,
      result: AuditResult.DENIED,
      metadata: { reason },
    });
    throw rejectionError(reason, reason === 'TOO_LARGE' || reason === 'LIMIT_REACHED' ? details : undefined);
  }
}
