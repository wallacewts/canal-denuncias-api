import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, Unique, type Relation } from 'typeorm';
import { UuidV7PrimaryColumn } from '../../../common/database/uuid-v7.decorator.js';
import { ActorType } from '../../../common/enums/actor-type.enum.js';
import { ScanStatus } from '../../../common/enums/scan-status.enum.js';
import { Message } from '../../messages/entities/message.entity.js';
import { Report } from '../../reports/entities/report.entity.js';
import { User } from '../../users/entities/user.entity.js';

/**
 * Metadados do anexo (feature 013, D94 a D100). O arquivo fica no storage S3, cifrado com a DEK da denúncia (STREAM v1,
 * AAD `attachments.object:<id>`), sob uma chave aleatória. O nome enviado pelo denunciante nunca é guardado (o anexo
 * aparece como `anexo-<reporter_seq>.<ext>`); o da equipe vai cifrado. Só arquivo limpo é gravado.
 */
@Entity('attachments')
@Index(['reportId', 'createdAt'])
@Unique('UQ_attachments_reporter_seq', ['reportId', 'reporterSeq'])
@Check('attachment_uploader_type', `"uploaded_by_type" IN ('REPORTER', 'STAFF')`)
@Check(
  'attachment_uploader_consistency',
  `("uploaded_by_type" = 'REPORTER' AND "uploaded_by_id" IS NULL AND "reporter_seq" IS NOT NULL AND "original_name_enc" IS NULL) OR ("uploaded_by_type" = 'STAFF' AND "uploaded_by_id" IS NOT NULL AND "reporter_seq" IS NULL AND "original_name_enc" IS NOT NULL)`,
)
@Check('attachment_size_positive', `"size_bytes" > 0`)
@Check('attachment_size_max', `"size_bytes" <= 26214400`)
@Check('attachment_reporter_seq_positive', `"reporter_seq" > 0`)
@Check('attachment_mime_allowed', `"mime_type" IN ('application/pdf', 'image/png', 'image/jpeg', 'text/plain')`)
@Check('attachment_hash_format', `"ciphertext_hash" ~ '^[0-9a-f]{64}$'`)
@Check(
  'attachment_storage_key_format',
  `"storage_key" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
)
@Check('attachment_scan_clean', `"scan_status" = 'CLEAN'`)
export class Attachment {
  @UuidV7PrimaryColumn()
  id: string;

  @Column({ type: 'uuid' })
  reportId: string;

  /** null = anexo sem mensagem (do denunciante, ou interno da equipe). */
  @Column({ type: 'uuid', nullable: true })
  messageId: string | null;

  @Column({ type: 'enum', enum: ActorType, enumName: 'actor_type' })
  uploadedByType: ActorType;

  /** Pessoa da equipe que enviou; nulo para o denunciante. */
  @Column({ type: 'uuid', nullable: true })
  uploadedById: string | null;

  /** Número do anexo do denunciante na denúncia (1, 2, …); nulo para a equipe. */
  @Column({ type: 'smallint', nullable: true })
  reporterSeq: number | null;

  /** UUID v4 aleatório, sem relação com a denúncia nem com o conteúdo. */
  @Column({ type: 'varchar', unique: true })
  storageKey: string;

  /** Só da equipe: nome higienizado, cifrado com a DEK da denúncia. */
  @Column({ type: 'bytea', nullable: true })
  originalNameEnc: Buffer | null;

  /** Validado pelo conteúdo real do arquivo, não pela extensão. */
  @Column({ type: 'varchar', length: 100 })
  mimeType: string;

  /** Tamanho do arquivo guardado (depois da remoção de metadados). */
  @Column({ type: 'int' })
  sizeBytes: number;

  /** sha256 do arquivo cifrado (integridade, conferido antes de cada download). */
  @Column({ type: 'varchar', length: 64 })
  ciphertextHash: string;

  @Column({ type: 'enum', enum: ScanStatus, enumName: 'scan_status', default: ScanStatus.CLEAN })
  scanStatus: ScanStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => Report, (r) => r.attachments, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'report_id' })
  report: Relation<Report>;

  /** Mensagem da mesma denúncia (FK composta com `report_id`). */
  @ManyToOne(() => Message, (m) => m.attachments, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'message_id', referencedColumnName: 'id' },
    { name: 'report_id', referencedColumnName: 'reportId' },
  ])
  message: Relation<Message> | null;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'uploaded_by_id' })
  uploadedBy: Relation<User> | null;
}
