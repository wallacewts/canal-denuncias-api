import { Body, HttpCode, Module, Post } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ReportStatus } from '../../../src/common/enums/report-status.enum.js';
import { PublicApi } from '../../../src/common/http/route-decorators.js';
import { CaseManagementModule } from '../../../src/modules/case-management/case-management.module.js';
import { CaseTransitions } from '../../../src/modules/case-management/case-transitions.js';

/**
 * Rota pública só de teste (feature 011, T015b): aplica a transição interna com ator denunciante, como a MSG-01 fará
 * ao receber a resposta do denunciante. O id vem no corpo só porque é fixture (a MSG-01 tira o id da credencial).
 */
@PublicApi('case-fixture')
class CaseTransitionFixtureController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly transitions: CaseTransitions,
  ) {}

  @Post('reporter-transition')
  @HttpCode(204)
  async apply(@Body() body: { reportId: string; from: ReportStatus; to: ReportStatus }): Promise<void> {
    await this.ds.transaction((m) =>
      this.transitions.apply(m, { reportId: body.reportId, from: body.from, to: body.to, actor: { type: 'REPORTER' } }),
    );
  }
}

@Module({ imports: [CaseManagementModule], controllers: [CaseTransitionFixtureController] })
export class CaseTransitionFixtureModule {}
