import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoriesPublicController } from './categories-public.controller.js';
import { CategoriesService } from './categories.service.js';
import { Category } from './entities/category.entity.js';
import { Setting } from './entities/setting.entity.js';

/** Categorias, SLAs e configurações. */
@Module({
  imports: [TypeOrmModule.forFeature([Category, Setting])],
  controllers: [CategoriesPublicController],
  providers: [CategoriesService],
  exports: [TypeOrmModule],
})
export class CatalogModule {}
