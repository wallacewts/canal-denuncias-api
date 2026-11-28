import { Check, Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Parâmetros do sistema: sla.triageHours, retention.unsubstantiatedDays etc. */
@Entity('settings')
// Regras também no banco (feature 008, migration CatalogConstraints, D65): sempre número; retenção de 30 a 3650 dias.
@Check('CHK_settings_value_number', `jsonb_typeof("value") = 'number'`)
@Check(
  'CHK_settings_retention_range',
  `"key" NOT LIKE 'retention.%' OR CASE WHEN jsonb_typeof("value") = 'number' THEN ("value")::numeric BETWEEN 30 AND 3650 ELSE false END`,
)
// Quantidade de anexos do denunciante de 1 a 20 (feature 013, migration AttachmentsIntake, D97).
@Check(
  'CHK_settings_attachments_range',
  `"key" NOT LIKE 'attachments.%' OR CASE WHEN jsonb_typeof("value") = 'number' THEN ("value")::numeric BETWEEN 1 AND 20 ELSE false END`,
)
export class Setting {
  @PrimaryColumn({ type: 'varchar', length: 80 })
  key: string;

  @Column({ type: 'jsonb' })
  value: unknown;

  @Column({ type: 'uuid', nullable: true })
  updatedById: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
