import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CategoriesAdminController } from './categories-admin.controller.js';
import { CategoriesPublicController } from './categories-public.controller.js';
import { CategoriesService } from './categories.service.js';
import { ReportCategoriesController } from './report-categories.controller.js';
import { Category } from './entities/category.entity.js';
import { Setting } from './entities/setting.entity.js';
import { SettingsController } from './settings.controller.js';
import { SETTINGS_CLOCK, SettingsService } from './settings.service.js';

/**
 * Categorias, parâmetros do sistema e cálculo dos prazos (feature 008). Exporta o `SettingsService` (leitura tipada
 * dos parâmetros) para reports, case-management e retention; o cálculo dos prazos é a função `computeDeadlines`.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Category, Setting]), AuditModule, AccessControlModule],
  controllers: [CategoriesPublicController, CategoriesAdminController, ReportCategoriesController, SettingsController],
  providers: [CategoriesService, SettingsService, { provide: SETTINGS_CLOCK, useValue: { now: () => Date.now() } }],
  exports: [TypeOrmModule, SettingsService],
})
export class CatalogModule {}
