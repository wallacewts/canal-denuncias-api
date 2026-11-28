import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { QueryFailedError, type DataSource } from 'typeorm';
import { ActorType } from '../../common/enums/actor-type.enum.js';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { DomainConflictError } from '../../common/http/domain-error.js';
import { DOMAIN_EVENTS, publishDomainEvent } from '../../common/events/domain-events.js';
import { toReporterDate } from '../../common/time/reporter-date.js';
import { type SchemaIssue, validationExceptionFactory } from '../../common/validation/validation-error.mapper.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { ReportStatusHistory } from '../case-management/entities/report-status-history.entity.js';
import { Category } from '../catalog/entities/category.entity.js';
import { slaSettings } from '../catalog/settings-catalog.js';
import { SettingsService } from '../catalog/settings.service.js';
import { computeDeadlines } from '../catalog/sla.js';
import { AccessKeyHasher } from '../crypto/access-key-hasher.js';
import { DataKeyService } from '../crypto/data-key.service.js';
import { encryptionContext } from '../crypto/encryption-context.js';
import { RecordCipher } from '../crypto/record-cipher.service.js';
import { newRecordId } from '../crypto/record-id.js';
import { ReporterIdentity } from '../identity-vault/entities/reporter-identity.entity.js';
import { IdentityWorkerClient } from '../identity-vault/worker-client/identity-worker.client.js';
import { Report } from './entities/report.entity.js';
import { canonicalAccessKey, ReportCredentials } from './protocol.js';
import { ReportContentV1Schema, type ReportContentV1 } from './report-content.js';
import type { ReportSubmissionInput } from './report-submission.schema.js';
import { REPORTS_CLOCK, type ReportsClock } from './reports-clock.js';
import type { ReportReceipt } from './reports.responses.js';

/** Unicidade do protocolo (migration inicial). Outra violação de unicidade não é colisão de sorteio. */
const PROTOCOL_UNIQUE = 'UQ_1befeedef7c1ac398facbadeb8f';
const MAX_ATTEMPTS = 3;

function isProtocolCollision(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as { code?: string; constraint?: string } | undefined;
  return driver?.code === '23505' && driver.constraint === PROTOCOL_UNIQUE;
}

/**
 * Envio anônimo da denúncia (REP-02, feature 009, research R3). Ordem: categoria ativa → id → DEK e cifragem do relato
 * → chave e hash → prazo; só então a transação, que grava denúncia, histórico e trilha juntos. Nada do relato, da
 * chave ou do protocolo vai para log; o ator da trilha vem do contexto público (denunciante, sem IP, D46).
 *
 * Com identificação (feature 014, D102, D106): o identity-worker lacra antes da transação (a API nunca toca a
 * `identity-kek`) e a identificação lacrada entra na mesma transação, com `has_identity`. Sem identificação, o caminho
 * é exatamente o de antes: nenhuma chamada ao worker e a mesma resposta.
 */
@Injectable()
export class ReportSubmissionService {
  private readonly logger = new Logger(ReportSubmissionService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly dataKeys: DataKeyService,
    private readonly records: RecordCipher,
    private readonly hasher: AccessKeyHasher,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly credentials: ReportCredentials,
    @Inject(REPORTS_CLOCK) private readonly clock: ReportsClock,
    private readonly events: EventEmitter2,
    private readonly identityWorker: IdentityWorkerClient,
  ) {}

  async submit(input: ReportSubmissionInput): Promise<ReportReceipt> {
    const category = await this.ds
      .getRepository(Category)
      .findOne({ where: { code: input.categoryCode, active: true }, select: { id: true } });
    if (!category) {
      // Mesmo formato do pipe de validação, sem o valor recebido; nada foi pedido ao Vault.
      throw validationExceptionFactory([
        { path: ['categoryCode'], message: 'Categoria inválida', code: 'invalid_value' } as SchemaIssue,
      ]);
    }

    const id = newRecordId();
    // Lacre da identificação antes de tudo o que é caro: sem o worker, 503 sem gastar Vault nem argon2id.
    const identity = input.identity ? await this.identityWorker.seal(id, input.identity) : null;
    const content = ReportContentV1Schema.parse(toContent(input));
    const ctx = encryptionContext('reports.content_enc', id);
    const { result: contentEnc, wrapped } = await this.dataKeys.createReportKey((dek) =>
      this.records.sealJson(dek, ctx, content),
    );

    const accessKey = this.credentials.accessKey();
    const accessKeyHash = await this.hasher.hash(canonicalAccessKey(accessKey));
    const receivedAt = this.clock.now();
    const { dueAt } = computeDeadlines({
      status: ReportStatus.RECEIVED,
      since: receivedAt,
      settings: slaSettings(await this.settings.snapshot()),
    });

    for (let attempt = 1; ; attempt++) {
      const protocol = this.credentials.protocol();
      try {
        await this.ds.transaction(async (m) => {
          await m.insert(Report, {
            id,
            protocol,
            accessKeyHash,
            reporterType: input.reporterType,
            categoryId: category.id,
            status: ReportStatus.RECEIVED,
            hasIdentity: identity !== null,
            wrappedDek: Buffer.from(wrapped, 'utf8'),
            contentEnc,
            receivedAt,
            dueAt,
          });
          if (identity) {
            await m.insert(ReporterIdentity, {
              reportId: id,
              wrappedDek: Buffer.from(identity.wrappedDek, 'utf8'),
              payloadEnc: identity.payloadEnc,
            });
          }
          await m.insert(ReportStatusHistory, {
            reportId: id,
            fromStatus: null,
            toStatus: ReportStatus.RECEIVED,
            actorType: ActorType.REPORTER,
            actorUserId: null,
            createdAt: receivedAt,
          });
          await this.audit.record(
            {
              action: AuditAction.REPORT_CREATED,
              resourceType: AuditResourceType.REPORT,
              resourceId: id,
              result: AuditResult.SUCCESS,
              ...(identity ? { metadata: { hasIdentity: true } } : {}),
            },
            m,
          );
        });
        // Depois do commit (D109, D110): o aviso às Gestoras nunca atrasa nem derruba o envio.
        publishDomainEvent(this.events, DOMAIN_EVENTS.reportCreated, { reportId: id });
        return { protocol, accessKey, receivedOn: toReporterDate(receivedAt) };
      } catch (error) {
        if (!isProtocolCollision(error)) throw error;
        this.logger.warn({ attempt }, 'Colisão de protocolo no envio de denúncia');
        if (attempt >= MAX_ATTEMPTS) {
          throw new DomainConflictError(
            'PROTOCOL_UNAVAILABLE',
            'Não foi possível registrar a denúncia agora. Envie de novo.',
          );
        }
      }
    }
  }
}

/** Relato versionado: só os campos presentes; lista de tipos vazia equivale a ausente. */
function toContent(input: ReportSubmissionInput): ReportContentV1 {
  const { reporterType: _type, categoryCode: _category, identity: _identity, dataTypes, ...rest } = input;
  return { v: 1, ...rest, ...(dataTypes?.length ? { dataTypes } : {}) };
}
