import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { DataKeyService } from '../crypto/data-key.service.js';
import type { EncryptedField } from '../crypto/encryption-context.js';
import { encryptionContext } from '../crypto/encryption-context.js';
import { RecordCipher } from '../crypto/record-cipher.service.js';

/**
 * Textos da gestão do caso (justificativa, motivo, nota) com a DEK da denúncia (princípio III, D86). Chama o Vault
 * sempre fora de transação; quem usa chama antes de abrir a sua. A DEK só existe dentro do `withReportKey`.
 */
@Injectable()
export class CaseTextCipher {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly dataKeys: DataKeyService,
    private readonly records: RecordCipher,
  ) {}

  private async wrapped(reportId: string): Promise<string> {
    const [row] = (await this.ds.query(`SELECT wrapped_dek FROM reports WHERE id = $1`, [reportId])) as Array<{
      wrapped_dek: Buffer | null;
    }>;
    // Expurgo legítimo já deu 410 no `resolve`; sem chave aqui é estado inconsistente.
    if (!row?.wrapped_dek) throw new InternalServerErrorException('Denúncia indisponível.');
    return row.wrapped_dek.toString('utf8');
  }

  async seal(reportId: string, field: EncryptedField, recordId: string, text: string): Promise<Buffer> {
    return this.dataKeys.withReportKey(await this.wrapped(reportId), (dek) =>
      this.records.sealText(dek, encryptionContext(field, recordId), text),
    );
  }

  /** Abre vários textos da mesma denúncia com uma única chamada ao Vault. */
  async openMany(
    reportId: string,
    items: ReadonlyArray<{ field: EncryptedField; recordId: string; sealed: Buffer }>,
  ): Promise<string[]> {
    if (items.length === 0) return [];
    return this.dataKeys.withReportKey(await this.wrapped(reportId), (dek) =>
      items.map((i) => this.records.openText(dek, encryptionContext(i.field, i.recordId), i.sealed)),
    );
  }
}
