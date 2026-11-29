import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { ReportingController } from './reporting.controller.js';
import { ReportingQueryService } from './reporting-query.service.js';

/**
 * Indicadores agregados (feature 020, REPT-01 a REPT-03, D125 a D127): resumo, série mensal e CSV, sem dados pessoais
 * nem linha por denúncia. Lê só colunas em claro; ninguém importa este módulo.
 */
@Module({
  imports: [AccessControlModule, AuditModule, ReportsModule],
  controllers: [ReportingController],
  providers: [ReportingQueryService],
})
export class ReportingModule {}
