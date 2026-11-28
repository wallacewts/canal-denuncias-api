import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, type Relation } from 'typeorm';
import { UuidV7PrimaryColumn } from '../../../common/database/uuid-v7.decorator.js';
import { Report } from '../../reports/entities/report.entity.js';
import { User } from '../../users/entities/user.entity.js';

/**
 * Conflito de interesse: usuário impedido de acessar a denúncia enquanto o bloqueio está ativo (`releasedAt` nulo).
 * Marcado manualmente na triagem, porque os envolvidos ficam cifrados. Desbloquear encerra o registro (não apaga),
 * para a linha do tempo mostrar os períodos (feature 011, D85); só um bloqueio ativo por pessoa e denúncia.
 */
@Entity('report_access_blocks')
@Index(['userId'])
@Index('UQ_report_access_blocks_active', ['reportId', 'userId'], { unique: true, where: '"released_at" IS NULL' })
@Check('CHK_report_access_blocks_release', `("released_at" IS NULL) = ("released_by_id" IS NULL)`)
export class ReportAccessBlock {
  /** Gerado na aplicação antes de cifrar o motivo (AAD `report_access_blocks.reason_enc:<id>`). */
  @UuidV7PrimaryColumn()
  id: string;

  @Column({ type: 'uuid' })
  reportId: string;

  @Column({ type: 'uuid' })
  userId: string;

  /** Motivo cifrado com a DEK da denúncia; nulo só na autodeclaração sem motivo. */
  @Column({ type: 'bytea', nullable: true })
  reasonEnc: Buffer | null;

  @Column({ type: 'uuid' })
  createdById: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  releasedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  releasedById: string | null;

  @ManyToOne(() => Report, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'report_id' })
  report: Relation<Report>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: Relation<User>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by_id' })
  createdBy: Relation<User>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'released_by_id' })
  releasedBy: Relation<User> | null;
}
