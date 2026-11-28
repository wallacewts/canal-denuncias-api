import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CaseManagementModule } from '../case-management/case-management.module.js';
import { PublicTrackingModule } from '../public-tracking/public-tracking.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { Message } from './entities/message.entity.js';
import { REPORTER_MESSAGE_RATE_LIMITS, reporterMessageRateLimitsFromEnv } from './reporter-message-rate-limits.js';
import { ReporterMessageThrottleGuard } from './reporter-message-throttle.guard.js';
import { ReporterMessagesController } from './reporter-messages.controller.js';
import { ReporterMessagesService } from './reporter-messages.service.js';
import { StaffMessagesController } from './staff-messages.controller.js';
import { StaffMessagesService } from './staff-messages.service.js';

/**
 * Canal anônimo entre denunciante e equipe (feature 012, MSG-01 a MSG-04). Para o denunciante, a equipe aparece só pelo
 * código `TEAM` e as datas sem hora (D87); o texto é cifrado com a chave da denúncia (D88).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Message]),
    AccessControlModule,
    AuditModule,
    CaseManagementModule,
    PublicTrackingModule,
    ReportsModule,
  ],
  controllers: [ReporterMessagesController, StaffMessagesController],
  providers: [
    ReporterMessagesService,
    ReporterMessageThrottleGuard,
    StaffMessagesService,
    { provide: REPORTER_MESSAGE_RATE_LIMITS, inject: [ConfigService], useFactory: reporterMessageRateLimitsFromEnv },
  ],
  exports: [TypeOrmModule],
})
export class MessagesModule {}
