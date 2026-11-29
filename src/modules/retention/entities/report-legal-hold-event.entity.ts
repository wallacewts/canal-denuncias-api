import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, type Relation } from 'typeorm';
import { UuidV7PrimaryColumn } from '../../../common/database/uuid-v7.decorator.js';
import { Report } from '../../reports/entities/report.entity.js';
import { User } from '../../users/entities/user.entity.js';

/**
 * Histórico do legal hold (RET-03, feature 016, D115): cada vez que o DPO liga ou desliga, com a justificativa cifrada
 * pela DEK da denúncia. O estado vigente fica em `reports.legal_hold`. Apagado no expurgo, com a denúncia.
 */
@Entity('report_legal_hold_events')
@Index(['reportId', 'createdAt'])
export class ReportLegalHoldEvent {
  /** Gerado na aplicação antes de cifrar a justificativa (AAD `report_legal_hold_events.justification_enc:<id>`). */
  @UuidV7PrimaryColumn()
  id: string;

  @Column({ type: 'uuid' })
  reportId: string;

  /** Novo estado: `true` ligou, `false` desligou. */
  @Column({ type: 'boolean' })
  legalHold: boolean;

  @Column({ type: 'uuid' })
  actorUserId: string;

  @Column({ type: 'bytea' })
  justificationEnc: Buffer;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => Report, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'report_id' })
  report: Relation<Report>;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'actor_user_id' })
  actor: Relation<User>;
}
