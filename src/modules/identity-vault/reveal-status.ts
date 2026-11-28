import { RevealStatus } from '../../common/enums/reveal-status.enum.js';

/**
 * Status efetivo de um pedido (D103): aprovado com a janela vencida aparece como `EXPIRED` em toda leitura, mesmo antes
 * de a tentativa de abertura gravar o novo status. Função pura; `now` vem do `REPORTS_CLOCK`.
 */
export function effectiveStatus(status: RevealStatus, expiresAt: Date | null, now: Date): RevealStatus {
  if (status === RevealStatus.APPROVED && expiresAt && expiresAt.getTime() <= now.getTime()) {
    return RevealStatus.EXPIRED;
  }
  return status;
}
