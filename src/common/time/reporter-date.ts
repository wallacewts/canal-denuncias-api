/**
 * Fuso das datas mostradas ao denunciante e nas exportações (feature 009, Q3, D69). Uma única empresa (D02): é regra
 * de produto, não configuração de ambiente. No banco, os horários continuam exatos em `timestamptz`.
 */
export const REPORTER_TIME_ZONE = 'America/Sao_Paulo';

// `en-CA` formata como AAAA-MM-DD.
const FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: REPORTER_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Só a data (`AAAA-MM-DD`) do instante no fuso do denunciante. */
export function toReporterDate(instant: Date): string {
  return FORMAT.format(instant);
}
