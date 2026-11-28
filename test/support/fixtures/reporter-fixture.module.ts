import { Get, Module } from '@nestjs/common';
import { PublicApi } from '../../../src/common/http/route-decorators.js';
import { PublicTrackingModule } from '../../../src/modules/public-tracking/public-tracking.module.js';
import {
  Reporter,
  ReporterRoute,
  type ReporterContext,
} from '../../../src/modules/public-tracking/reporter-session.guard.js';

/** Rota do denunciante só de teste (feature 010, US2): devolve a denúncia da credencial, para provar a guarda isolada. */
@PublicApi('me')
class ReporterFixtureController {
  @Get('fixture')
  @ReporterRoute()
  whoami(@Reporter() reporter: ReporterContext) {
    return { reportId: reporter.reportId };
  }
}

@Module({ imports: [PublicTrackingModule], controllers: [ReporterFixtureController] })
export class ReporterFixtureModule {}
