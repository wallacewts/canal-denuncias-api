import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import type { SettingsSnapshot } from '../catalog/settings-catalog.js';

/** Recorte dos parâmetros de retenção (D65: entre 30 e 3.650 dias, lidos no encerramento). */
export interface RetentionSettings {
  readonly invalidDays: number;
  readonly unsubstantiatedDays: number;
  readonly substantiatedDays: number;
}

export function retentionSettings(snapshot: SettingsSnapshot): RetentionSettings {
  return {
    invalidDays: snapshot['retention.invalidDays'],
    unsubstantiatedDays: snapshot['retention.unsubstantiatedDays'],
    substantiatedDays: snapshot['retention.substantiatedDays'],
  };
}

const DAY_MS = 86_400_000;

/**
 * Data de expurgo de uma denúncia que acaba de ser encerrada (RET-01, D83). Função pura usada pela transição de status
 * (feature 011): `INVALID` → `invalidDays`; `CONCLUDED` improcedente → `unsubstantiatedDays`; procedente ou
 * parcialmente procedente → `substantiatedDays`; dias corridos a partir de `closedAt`. O valor é gravado e nunca
 * recalculado quando o DPO muda um prazo. Status que não encerra, ou conclusão sem desfecho, é erro (nunca uma data
 * inventada).
 */
export function retentionUntil(input: {
  closedAt: Date;
  status: ReportStatus;
  outcome: ReportOutcome | null;
  settings: RetentionSettings;
}): Date {
  const { closedAt, status, outcome, settings } = input;
  const days = (() => {
    if (status === ReportStatus.INVALID) return settings.invalidDays;
    if (status !== ReportStatus.CONCLUDED || !outcome) throw new Error('Retenção só para denúncia encerrada');
    return outcome === ReportOutcome.UNSUBSTANTIATED ? settings.unsubstantiatedDays : settings.substantiatedDays;
  })();
  return new Date(closedAt.getTime() + days * DAY_MS);
}
