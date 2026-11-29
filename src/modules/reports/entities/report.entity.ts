import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  UpdateDateColumn,
  type Relation,
} from 'typeorm';
import { UuidV7PrimaryColumn } from '../../../common/database/uuid-v7.decorator.js';
import { Priority } from '../../../common/enums/priority.enum.js';
import { ReportOutcome } from '../../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../../common/enums/report-status.enum.js';
import { ReporterType } from '../../../common/enums/reporter-type.enum.js';
import { Attachment } from '../../attachments/entities/attachment.entity.js';
import { ReportStatusHistory } from '../../case-management/entities/report-status-history.entity.js';
import { Category } from '../../catalog/entities/category.entity.js';
import { ReporterIdentity } from '../../identity-vault/entities/reporter-identity.entity.js';
import { Message } from '../../messages/entities/message.entity.js';
import { User } from '../../users/entities/user.entity.js';

/**
 * Denúncia. Em claro fica só o que alimenta filtro, SLA ou estatística.
 * O relato inteiro vai cifrado em `contentEnc` (JSON no formato ReportContentV1).
 */
@Entity('reports')
@Index(['status', 'assignedToId'])
@Index(['categoryId'])
@Index(['retentionUntil'])
// Ordem padrão da caixa: vencidas primeiro, depois por prazo (D71).
@Index('IDX_reports_due_at_id', ['dueAt', 'id'])
@Check('report_outcome_only_when_closed', `"outcome" IS NULL OR "status" IN ('CONCLUDED', 'ARCHIVED')`)
// Regras também no banco (feature 009, migration ReportsIntake, D67, D68): protocolo Crockford e chave só como argon2id.
@Check('CHK_reports_protocol_format', `"protocol" ~ '^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$'`)
// Expurgo (feature 016, D118): o marcador `SHREDDED` substitui o hash só na denúncia expurgada.
@Check(
  'CHK_reports_access_key_hash_argon2id',
  `"access_key_hash" LIKE '$argon2id$%' OR ("shredded_at" IS NOT NULL AND "access_key_hash" = 'SHREDDED')`,
)
// Acompanhamento (feature 010, migration ReporterTracking, D78): prazo de resposta só (e sempre) em AWAITING_REPORTER e
// desfecho obrigatório em CONCLUDED.
@Check('CHK_reports_reply_due_at_awaiting', `("status" = 'AWAITING_REPORTER') = ("reply_due_at" IS NOT NULL)`)
@Check('CHK_reports_concluded_has_outcome', `"status" <> 'CONCLUDED' OR "outcome" IS NOT NULL`)
// Gestão do caso (feature 011, migration CaseManagement, D83): encerramento e expurgo só (e sempre) em encerrada; prazo
// da equipe só nos status com prazo correndo.
@Check(
  'CHK_reports_closed_at_when_closed',
  `("status" IN ('CONCLUDED', 'INVALID', 'ARCHIVED')) = ("closed_at" IS NOT NULL)`,
)
@Check('CHK_reports_retention_when_closed', `"closed_at" IS NULL OR "retention_until" IS NOT NULL`)
@Check('CHK_reports_due_at_open', `"due_at" IS NULL OR "status" IN ('RECEIVED', 'IN_TRIAGE', 'UNDER_INVESTIGATION')`)
// Retenção (feature 016, migration RetentionPurge, D113, D118): o expurgo só começa sem legal hold e com data de expurgo;
// o índice parcial serve à seleção do expurgo e à lista dos próximos expurgos.
@Check(
  'CHK_reports_shredding_not_held',
  `"shredding_started_at" IS NULL OR ("legal_hold" = false AND "retention_until" IS NOT NULL)`,
)
// Expurgada sem relato e sem chave de dados (D118, migration RetentionShreddedCheck): crypto-shredding garantido no banco.
@Check('CHK_reports_shredded_no_content', `"shredded_at" IS NULL OR ("content_enc" IS NULL AND "wrapped_dek" IS NULL)`)
@Index('IDX_reports_retention_pending', ['retentionUntil', 'id'], { where: '"shredded_at" IS NULL' })
// Indicadores (feature 020, migration ReportingIndexes, D125): faixas de recebimento e de encerramento.
@Index('IDX_reports_received_at', ['receivedAt'])
@Index('IDX_reports_closed_at', ['closedAt'], { where: '"closed_at" IS NOT NULL' })
export class Report {
  @UuidV7PrimaryColumn()
  id: string;

  /** Aleatório, base32 Crockford. Nunca sequencial. */
  @Column({ type: 'varchar', length: 16, unique: true })
  protocol: string;

  /** argon2id (PHC) da forma canônica da chave entregue ao denunciante (D67). Nunca a chave. */
  @Column({ type: 'varchar', select: false })
  accessKeyHash: string;

  @Column({ type: 'enum', enum: ReporterType, enumName: 'reporter_type' })
  reporterType: ReporterType;

  @Column({ type: 'uuid' })
  categoryId: string;

  @Column({ type: 'enum', enum: ReportStatus, enumName: 'report_status', default: ReportStatus.RECEIVED })
  status: ReportStatus;

  @Column({ type: 'enum', enum: ReportOutcome, enumName: 'report_outcome', nullable: true })
  outcome: ReportOutcome | null;

  @Column({ type: 'enum', enum: Priority, enumName: 'priority', nullable: true })
  priority: Priority | null;

  @Column({ type: 'boolean', default: false })
  hasIdentity: boolean;

  /** DEK cifrada pelo Vault (report-kek). null = expurgada (crypto-shredding). */
  @Column({ type: 'bytea', nullable: true, select: false })
  wrappedDek: Buffer | null;

  /** JSON do relato cifrado com AES-256-GCM. */
  @Column({ type: 'bytea', nullable: true, select: false })
  contentEnc: Buffer | null;

  @Column({ type: 'uuid', nullable: true })
  assignedToId: string | null;

  /** Exato no banco (SLA). O denunciante e as exportações veem só a data. */
  @CreateDateColumn({ type: 'timestamptz' })
  receivedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  dueAt: Date | null;

  /** Prazo de resposta do denunciante (D78): só em AWAITING_REPORTER, gravado pela transição de status (CASE-01). */
  @Column({ type: 'timestamptz', nullable: true })
  replyDueAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  retentionUntil: Date | null;

  /** Início do expurgo (D113): a partir daqui o legal hold é recusado e o expurgo vai até o fim. Nunca volta a nulo. */
  @Column({ type: 'timestamptz', nullable: true })
  shreddingStartedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  shreddedAt: Date | null;

  /** Legal hold (RET-03, D115): suspende o expurgo. Só o DPO muda; histórico em `report_legal_hold_events`. */
  @Column({ type: 'boolean', default: false })
  legalHold: boolean;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => Category)
  @JoinColumn({ name: 'category_id' })
  category: Relation<Category>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'assigned_to_id' })
  assignedTo: Relation<User> | null;

  @OneToOne(() => ReporterIdentity, (i) => i.report)
  identity: Relation<ReporterIdentity> | null;

  @OneToMany(() => ReportStatusHistory, (h) => h.report)
  statusHistory: Relation<ReportStatusHistory[]>;

  @OneToMany(() => Message, (m) => m.report)
  messages: Relation<Message[]>;

  @OneToMany(() => Attachment, (a) => a.report)
  attachments: Relation<Attachment[]>;
}
