import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, type Relation } from 'typeorm';
import { UuidV7PrimaryColumn } from '../../../common/database/uuid-v7.decorator.js';
import { Report } from '../../reports/entities/report.entity.js';
import { User } from '../../users/entities/user.entity.js';

/** Histórico de atribuições. O responsável atual fica em `reports.assigned_to_id`. */
@Entity('report_assignments')
@Index(['reportId'])
@Index(['userId'])
// Uma atribuição aberta por denúncia; encerramento com data e autor juntos (feature 011, D84).
@Index('UQ_report_assignments_open', ['reportId'], { unique: true, where: '"released_at" IS NULL' })
@Check('CHK_report_assignments_release', `("released_at" IS NULL) = ("released_by_id" IS NULL)`)
export class ReportAssignment {
  @UuidV7PrimaryColumn()
  id: string;

  @Column({ type: 'uuid' })
  reportId: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'uuid' })
  assignedById: string;

  @CreateDateColumn({ type: 'timestamptz' })
  assignedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  releasedAt: Date | null;

  /** Quem encerrou a atribuição (troca, retirada ou bloqueio da responsável). */
  @Column({ type: 'uuid', nullable: true })
  releasedById: string | null;

  @ManyToOne(() => Report, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'report_id' })
  report: Relation<Report>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: Relation<User>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'assigned_by_id' })
  assignedBy: Relation<User>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'released_by_id' })
  releasedBy: Relation<User> | null;
}
