import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module.js';
import { ReportStatusHistory } from '../case-management/entities/report-status-history.entity.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { Report } from '../reports/entities/report.entity.js';
import { ReportsModule } from '../reports/reports.module.js';
import { REPORTER_SESSION_TTL, REPORTER_SESSION_TTL_MS } from './reporter-session-policy.js';
import { ReporterMeController } from './reporter-me.controller.js';
import { ReporterSessionGuard } from './reporter-session.guard.js';
import { ReporterTrackingService } from './reporter-tracking.service.js';
import { ReporterSessions } from './reporter-sessions.js';
import { TrackingAccessService } from './tracking-access.service.js';
import { TRACKING_RATE_LIMITS, trackingRateLimitsFromEnv } from './tracking-rate-limits.js';
import { TRACKING_REDIS, TrackingRedisConnection } from './tracking-redis.js';
import { TrackingThrottleGuard } from './tracking-throttle.guard.js';
import { TrackingSessionsController } from './tracking-sessions.controller.js';

/**
 * Acompanhamento anônimo do denunciante por protocolo + chave (feature 010, PUB-01 a PUB-04). Nunca registra IP,
 * user-agent ou cabeçalho; a credencial é opaca e fica no Redis só como HMAC (D74).
 */
@Module({
  imports: [TypeOrmModule.forFeature([Report, ReportStatusHistory]), ReportsModule, CryptoModule, AuditModule],
  controllers: [TrackingSessionsController, ReporterMeController],
  providers: [
    TrackingRedisConnection,
    {
      provide: TRACKING_REDIS,
      inject: [TrackingRedisConnection],
      useFactory: (c: TrackingRedisConnection) => c.client,
    },
    { provide: REPORTER_SESSION_TTL, useValue: REPORTER_SESSION_TTL_MS },
    ReporterSessions,
    TrackingAccessService,
    ReporterSessionGuard,
    ReporterTrackingService,
    { provide: TRACKING_RATE_LIMITS, inject: [ConfigService], useFactory: trackingRateLimitsFromEnv },
    TrackingThrottleGuard,
  ],
  // A guarda e as credenciais servem às rotas do denunciante de outros módulos (mensagens, anexos); o Redis, ao limite de
  // envio de mensagens (D90).
  exports: [ReporterSessions, ReporterSessionGuard, TRACKING_REDIS],
})
export class PublicTrackingModule {}
