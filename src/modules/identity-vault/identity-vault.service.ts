import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/**
 * Gancho do expurgo (RET-02, D107): apaga os pedidos e a identificação de uma denúncia na transação de quem chama.
 * Apagar a linha destrói a DEK protegida da identificação (crypto-shredding). Idempotente e sem decifrar nada.
 */
@Injectable()
export class IdentityVaultService {
  async deleteAllForReport(manager: EntityManager, reportId: string): Promise<{ requests: number; identity: number }> {
    const [, requests] = (await manager.query(`DELETE FROM identity_reveal_requests WHERE report_id = $1`, [
      reportId,
    ])) as [unknown, number];
    const [, identity] = (await manager.query(`DELETE FROM reporter_identities WHERE report_id = $1`, [reportId])) as [
      unknown,
      number,
    ];
    return { requests, identity };
  }
}
