import { expect } from 'vitest';

/**
 * Prova de que uma resposta ao denunciante não traz horário (D69, D124): datas só como `AAAA-MM-DD`, ids só no formato
 * opaco e nenhum horário, fuso ou instante em outro valor. Os ids públicos são HMAC em base64url (D87, D98): o
 * conteúdo deles é aleatório e não é inspecionado, só o formato (um UUID v7, que embute o instante, não passa).
 */
export interface ReporterBodyShape {
  /** Chaves cujo valor é uma data mostrada ao denunciante (ou `null`, onde o contrato permite). */
  readonly dates: readonly string[];
  /** Chaves cujo valor é um id público opaco (ou `null`, onde o contrato permite). */
  readonly ids: readonly string[];
}

const REPORTER_DATE = /^\d{4}-\d{2}-\d{2}$/;
const OPAQUE_ID = /^[A-Za-z0-9_-]{22}$/;
/** Nome de chave com cara de instante (`createdAt`, `readTime`, `timestamp`). */
const INSTANT_KEY = /[a-z0-9](?:At|Time|Timestamp)$|^(?:[Aa]t|[Tt]ime|[Tt]imestamp|[Ii]nstant)$/;
const TIME_PATTERNS = [
  /\d:\d{2}/, // hora (hh:mm)
  /\dT\d/, // data e hora ISO 8601
  /\dZ\b/, // UTC
  /[+-]\d{2}:?\d{2}$/, // deslocamento de fuso
];
/** Marca de tempo numérica: segundos desde 2001 ou milissegundos. Tamanhos e contagens ficam bem abaixo. */
const MAX_PLAIN_NUMBER = 1e9;

/** Caminhos (`$.items[0].sentOn`) dos valores com horário ou fora do formato; lista vazia quando está tudo certo. */
export function reporterTimeLeaks(body: unknown, shape: ReporterBodyShape): string[] {
  const problems: string[] = [];
  const visit = (value: unknown, path: string, key: string | undefined): void => {
    if (Array.isArray(value)) {
      value.forEach((item, i) => visit(item, `${path}[${i}]`, undefined));
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) visit(v, `${path}.${k}`, k);
      return;
    }
    if (!acceptable(value, key, shape)) problems.push(path);
  };
  visit(body, '$', undefined);
  return problems;
}

function acceptable(value: unknown, key: string | undefined, shape: ReporterBodyShape): boolean {
  if (key !== undefined && shape.dates.includes(key)) {
    return value === null || (typeof value === 'string' && REPORTER_DATE.test(value));
  }
  if (key !== undefined && shape.ids.includes(key)) {
    return value === null || (typeof value === 'string' && OPAQUE_ID.test(value));
  }
  if (key !== undefined && INSTANT_KEY.test(key)) return false;
  if (typeof value === 'string') return !TIME_PATTERNS.some((pattern) => pattern.test(value));
  if (typeof value === 'number') return Math.abs(value) < MAX_PLAIN_NUMBER;
  return true;
}

/** Falha o teste apontando os caminhos com horário (ou fora do formato) na resposta ao denunciante. */
export function expectNoTimeOfDay(body: unknown, shape: ReporterBodyShape): void {
  expect(reporterTimeLeaks(body, shape), 'valores com horário ou fora do formato na resposta ao denunciante').toEqual(
    [],
  );
}
