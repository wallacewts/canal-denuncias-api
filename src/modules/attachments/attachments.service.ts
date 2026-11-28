import { createHash, timingSafeEqual } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { toReporterDate } from '../../common/time/reporter-date.js';
import { HMAC_KEYS, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { DataKeyService } from '../crypto/data-key.service.js';
import { encryptionContext } from '../crypto/encryption-context.js';
import { RecordCipher } from '../crypto/record-cipher.service.js';
import { createDecryptStream } from '../crypto/stream-cipher.js';
import { messagePublicId } from '../messages/message-public-id.js';
import { ATTACHMENT_EXTENSIONS, type AttachmentMimeType } from './attachment-codes.js';
import { attachmentPublicId, PUBLIC_ATTACHMENT_ID } from './attachment-public-id.js';
import { NAME_FIELD, OBJECT_FIELD } from './attachment-ingest.service.js';
import { LIST_CAP } from './attachments-policy.js';
import type {
  PublicAttachment,
  PublicAttachmentList,
  StaffAttachment,
  StaffAttachmentList,
} from './attachments.responses.js';
import { contentDisposition, reporterFileName } from './file-name.js';

interface Row {
  id: string;
  message_id: string | null;
  uploaded_by_type: 'REPORTER' | 'STAFF';
  uploaded_by_id: string | null;
  uploader_name: string | null;
  reporter_seq: number | null;
  storage_key: string;
  original_name_enc: Buffer | null;
  mime_type: AttachmentMimeType;
  size_bytes: number;
  ciphertext_hash: string;
  created_at: Date;
}

const COLUMNS = `a.id::text AS id, a.message_id::text AS message_id, a.uploaded_by_type::text AS uploaded_by_type,
  a.uploaded_by_id::text AS uploaded_by_id, u.name AS uploader_name, a.reporter_seq, a.storage_key, a.original_name_enc,
  a.mime_type, a.size_bytes, a.ciphertext_hash, a.created_at`;
const FROM = `FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by_id`;
/** Visíveis ao denunciante (D98): os dele e os da equipe ligados a uma mensagem da equipe. */
const REPORTER_VISIBLE = `(a.uploaded_by_type = 'REPORTER' OR a.message_id IS NOT NULL)`;

/**
 * Listas, download e remoção dos anexos (ATT-04, ATT-05; feature 013, D98 a D100). Quem chama já conferiu o acesso: a
 * equipe pelo `resolve` (rota aninhada na denúncia), o denunciante pela credencial. O download confere o hash do
 * cifrado antes de qualquer byte (500 genérico e trilha se divergir) e decifra em fluxo.
 */
@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly dataKeys: DataKeyService,
    private readonly records: RecordCipher,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
  ) {}

  /** Lista da equipe (D98): todos os anexos da denúncia, nomes da equipe abertos com uma chamada ao cofre. */
  async listForStaff(reportId: string): Promise<StaffAttachmentList> {
    const rows = await this.rows(reportId, false);
    const names = await this.names(reportId, rows);
    await this.viewed(reportId, rows.length);
    return { items: rows.map((r, i) => this.toStaff(r, names[i])) };
  }

  /** Lista do denunciante (D98): só datas, autor em código, ids opacos; anexos internos da equipe ficam de fora. */
  async listForReporter(reportId: string): Promise<PublicAttachmentList> {
    const rows = await this.rows(reportId, true);
    const names = await this.names(reportId, rows);
    await this.viewed(reportId, rows.length);
    return { items: rows.map((r, i) => this.toPublic(r, names[i])) };
  }

  /** Download da equipe: anexo da denúncia já resolvida; outro anexo → 404 (sem `ACCESS_DENIED`: a denúncia está no escopo). */
  async downloadForStaff(reportId: string, attachmentId: string): Promise<StreamableFile> {
    const [row] = (await this.ds.query(`SELECT ${COLUMNS} ${FROM} WHERE a.id = $1 AND a.report_id = $2`, [
      attachmentId,
      reportId,
    ])) as Row[];
    if (!row) throw new NotFoundException('Anexo não encontrado.');
    return this.download(reportId, row);
  }

  /** Download do denunciante pelo id público; malformado, de outra denúncia ou interno → o mesmo 404. */
  async downloadForReporter(reportId: string, publicId: string): Promise<StreamableFile> {
    if (!PUBLIC_ATTACHMENT_ID.test(publicId)) throw new NotFoundException('Anexo não encontrado.');
    const rows = await this.rows(reportId, true);
    const wanted = Buffer.from(publicId);
    let found: Row | undefined;
    for (const row of rows) {
      const candidate = Buffer.from(attachmentPublicId(this.keys, row.id));
      if (candidate.length === wanted.length && timingSafeEqual(candidate, wanted)) found ??= row;
    }
    if (!found) throw new NotFoundException('Anexo não encontrado.');
    return this.download(reportId, found);
  }

  /**
   * Remove do storage todos os objetos da denúncia (ATT-05, D100), para o RET-02: idempotente (objeto que já não existe
   * não é erro), sem decifrar nada (funciona com a chave destruída) e sem apagar linhas (o RET-02 apaga na transação dele).
   */
  async deleteAllForReport(reportId: string): Promise<void> {
    const rows = (await this.ds.query(`SELECT storage_key FROM attachments WHERE report_id = $1`, [
      reportId,
    ])) as Array<{
      storage_key: string;
    }>;
    if (rows.length > 0) await this.storage.deleteMany(rows.map((r) => r.storage_key));
  }

  private async rows(reportId: string, reporterOnly: boolean): Promise<Row[]> {
    const rows = (await this.ds.query(
      `SELECT ${COLUMNS} ${FROM} WHERE a.report_id = $1 ${reporterOnly ? `AND ${REPORTER_VISIBLE}` : ''}
        ORDER BY a.created_at, a.id LIMIT $2`,
      [reportId, LIST_CAP + 1],
    )) as Row[];
    if (rows.length > LIST_CAP) throw new InternalServerErrorException('Anexos indisponíveis.');
    return rows;
  }

  /** Nome mostrado: `anexo-N.ext` do denunciante (o enviado nunca foi guardado); da equipe, decifrado. */
  private async names(reportId: string, rows: Row[]): Promise<string[]> {
    const sealed = rows.filter((r) => r.original_name_enc);
    const opened = new Map<string, string>();
    if (sealed.length > 0) {
      const wrapped = await this.wrapped(reportId);
      await this.dataKeys.withReportKey(wrapped, (dek) => {
        for (const r of sealed) {
          opened.set(r.id, this.records.openText(dek, encryptionContext(NAME_FIELD, r.id), r.original_name_enc!));
        }
      });
    }
    return rows.map(
      (r) => opened.get(r.id) ?? reporterFileName(r.reporter_seq ?? 0, ATTACHMENT_EXTENSIONS[r.mime_type]),
    );
  }

  private toStaff(r: Row, name: string): StaffAttachment {
    return {
      id: r.id,
      name,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      uploadedBy:
        r.uploaded_by_type === 'STAFF'
          ? { type: 'STAFF', user: { id: r.uploaded_by_id!, name: r.uploader_name ?? '' } }
          : { type: 'REPORTER' },
      messageId: r.message_id,
      scanStatus: 'CLEAN',
      createdAt: r.created_at.toISOString(),
    };
  }

  private toPublic(r: Row, name: string): PublicAttachment {
    return {
      id: attachmentPublicId(this.keys, r.id),
      name,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      author: r.uploaded_by_type === 'STAFF' ? 'TEAM' : 'REPORTER',
      messageId: r.message_id ? messagePublicId(this.keys, r.message_id) : null,
      sentOn: toReporterDate(r.created_at),
    };
  }

  private async viewed(reportId: string, count: number): Promise<void> {
    await this.audit.record({
      action: AuditAction.ATTACHMENTS_VIEWED,
      resourceType: AuditResourceType.REPORT,
      resourceId: reportId,
      result: AuditResult.SUCCESS,
      metadata: { count },
    });
  }

  private async wrapped(reportId: string): Promise<string> {
    const [row] = (await this.ds.query(`SELECT wrapped_dek FROM reports WHERE id = $1`, [reportId])) as Array<{
      wrapped_dek: Buffer | null;
    }>;
    // Expurgo legítimo já deu 410 (equipe) ou 401 (denunciante) antes; sem chave aqui é estado inconsistente.
    if (!row?.wrapped_dek) throw new InternalServerErrorException('Denúncia indisponível.');
    return row.wrapped_dek.toString('utf8');
  }

  /**
   * Download (D99): primeira leitura do objeto só para o sha256 e o tamanho (sem guardar em memória); divergência →
   * `ATTACHMENT_INTEGRITY_FAILED` e 500 genérico, antes de qualquer cabeçalho de conteúdo. Depois, `ATTACHMENT_DOWNLOADED`
   * e a segunda leitura decifrada em fluxo (cada bloco só sai depois da tag conferida). Falha tardia (objeto trocado
   * entre as leituras) destrói a resposta e também vai para a trilha.
   */
  private async download(reportId: string, row: Row): Promise<StreamableFile> {
    const names = await this.names(reportId, [row]);
    if (!(await this.intact(row))) {
      await this.integrityFailed(reportId, row.id);
      throw new InternalServerErrorException('Não foi possível entregar o arquivo.');
    }
    await this.audit.record({
      action: AuditAction.ATTACHMENT_DOWNLOADED,
      resourceType: AuditResourceType.ATTACHMENT,
      resourceId: row.id,
      result: AuditResult.SUCCESS,
      metadata: { reportId },
    });
    const wrapped = await this.wrapped(reportId);
    const source = await this.storage.get(row.storage_key);
    const decrypt = await this.dataKeys.withReportKey(wrapped, (dek) =>
      createDecryptStream(dek, encryptionContext(OBJECT_FIELD, row.id)),
    );
    const onFailure = () => {
      source.destroy();
      void this.integrityFailed(reportId, row.id).catch(() => this.logger.error('Falha ao registrar integridade.'));
    };
    source.on('error', () => decrypt.destroy(new Error('Falha na leitura do arquivo.')));
    decrypt.on('error', onFailure);
    source.pipe(decrypt);
    return new StreamableFile(decrypt, {
      type: 'application/octet-stream',
      disposition: contentDisposition(names[0]),
      length: row.size_bytes,
    });
  }

  private async intact(row: Row): Promise<boolean> {
    let stream: Readable;
    try {
      stream = await this.storage.get(row.storage_key);
    } catch {
      return false;
    }
    const hash = createHash('sha256');
    try {
      for await (const chunk of stream) hash.update(chunk as Buffer);
    } catch {
      return false;
    }
    const actual = hash.digest();
    const expected = Buffer.from(row.ciphertext_hash, 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  private async integrityFailed(reportId: string, attachmentId: string): Promise<void> {
    await this.audit.record({
      action: AuditAction.ATTACHMENT_INTEGRITY_FAILED,
      resourceType: AuditResourceType.ATTACHMENT,
      resourceId: attachmentId,
      result: AuditResult.FAILURE,
      metadata: { reportId },
    });
  }
}
