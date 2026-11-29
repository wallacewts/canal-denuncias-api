import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AuditResult } from '../../common/enums/audit-result.enum.js';
import { DomainError } from '../../common/http/domain-error.js';
import { AuditAction, AuditResourceType } from '../audit/audit-action.enum.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessKeyHasher } from '../crypto/access-key-hasher.js';
import { Report } from '../reports/entities/report.entity.js';
import { canonicalAccessKey, canonicalProtocol } from '../reports/protocol.js';
import { ReporterSessions } from './reporter-sessions.js';
import type { AccessGrant, OpenAccessInput } from './tracking.schemas.js';

/** A recusa única da abertura (D75): igual para protocolo inexistente, malformado, chave errada e expurgada. */
function invalidCredentials(): DomainError {
  return new DomainError(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS', 'Protocolo ou chave inválidos.');
}

/**
 * Abertura do acesso do denunciante (PUB-01, research R2, D75). Todo pedido que chega aqui (já passou no limite e na
 * validação) faz o mesmo trabalho: uma consulta pelo protocolo normalizado, uma verificação argon2id — contra o hash
 * real ou contra um hash fictício com os mesmos parâmetros — e um registro na trilha. Nada do que foi digitado vai para
 * log, trilha ou erro; o ator da trilha vem do contexto público (denunciante, sem IP, D46).
 */
@Injectable()
export class TrackingAccessService implements OnModuleInit {
  private decoyHash = '';

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly hasher: AccessKeyHasher,
    private readonly audit: AuditService,
    private readonly sessions: ReporterSessions,
  ) {}

  /** Hash fictício pré-calculado de uma chave aleatória descartada: mesmo custo do hash real, sem pagar na 1ª requisição. */
  async onModuleInit(): Promise<void> {
    this.decoyHash = await this.hasher.hash(randomBytes(18).toString('base64url'));
  }

  async open(input: OpenAccessInput): Promise<AccessGrant> {
    const row = await this.ds
      .getRepository(Report)
      .createQueryBuilder('r')
      .select(['r.id', 'r.shreddedAt'])
      .addSelect('r.accessKeyHash')
      .where('r.protocol = :protocol', { protocol: canonicalProtocol(input.protocol) })
      .getOne();
    // Denúncia expurgada (feature 016, D118): o hash virou o marcador `SHREDDED`; verifica contra o fictício, mesmo custo.
    const hash = row && row.shreddedAt === null ? row.accessKeyHash : this.decoyHash;
    const matches = await this.hasher.verify(canonicalAccessKey(input.accessKey), hash);
    const granted = Boolean(row && matches && row.shreddedAt === null);

    await this.ds.transaction((m) =>
      this.audit.record(
        granted
          ? {
              action: AuditAction.REPORTER_ACCESS_GRANTED,
              resourceType: AuditResourceType.REPORT,
              resourceId: row!.id,
              result: AuditResult.SUCCESS,
            }
          : {
              // O protocolo tentado nunca é gravado: nem como recurso, nem como metadata.
              action: AuditAction.REPORTER_ACCESS_DENIED,
              resourceType: AuditResourceType.REPORT,
              resourceId: null,
              result: AuditResult.DENIED,
            },
        m,
      ),
    );
    if (!granted) throw invalidCredentials();
    return this.sessions.issue(row!.id);
  }
}
