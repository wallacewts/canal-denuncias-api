import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import type { Page } from './page.schema.js';

/**
 * Posição na ordem `due_at ASC NULLS LAST, id ASC` (D71): `due` é o prazo em microssegundos desde a época, em decimal
 * (o `Date` do JS só guarda milissegundos e perderia a posição exata), ou `null` para "sem prazo".
 */
export interface DueCursor {
  due: string | null;
  id: string;
}

const NO_DUE = 'n';
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const DECODED = /^(n|0|-?[1-9]\d{0,17})\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Cursor opaco: `<micros|n>|<uuid>` em base64url. */
export function encodeDueCursor({ due, id }: DueCursor): string {
  return Buffer.from(`${due ?? NO_DUE}|${id}`, 'utf8').toString('base64url');
}

/** Posição do cursor, ou `null` se estiver malformado, adulterado ou fora da forma canônica. */
export function decodeDueCursor(cursor: string): DueCursor | null {
  if (!CURSOR_PATTERN.test(cursor)) return null;
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  const match = DECODED.exec(decoded);
  // Só a forma canônica: evita dois cursores para a mesma posição.
  if (!match || Buffer.from(decoded, 'utf8').toString('base64url') !== cursor) return null;
  return { due: match[1] === NO_DUE ? null : match[1], id: match[2] };
}

/** Coluna extra que `paginateByDue` acrescenta a cada linha: o prazo exato em microssegundos (ou nulo). */
export interface DueRow {
  id: string;
  due_micros: string | null;
}

/**
 * Paginação por keyset na ordem da caixa de denúncias (D71, exceção justificada ao `paginate()` por id): `due_at ASC
 * NULLS LAST, id ASC`, `LIMIT limit + 1`, sem OFFSET e sem COUNT. Lê as linhas em bruto (`getRawMany`): a consulta
 * precisa selecionar o id da tabela como `id`. `alias` é o da tabela com a coluna de instante e `id`; `column` troca a
 * coluna de instante (a lista dos próximos expurgos ordena por `retention_until`, D116), com o mesmo formato de cursor.
 */
export async function paginateByDue<T extends ObjectLiteral>(
  queryBuilder: SelectQueryBuilder<ObjectLiteral>,
  { limit, after }: { limit: number; after?: DueCursor | undefined },
  alias = queryBuilder.alias,
  column: 'due_at' | 'retention_until' = 'due_at',
): Promise<Page<T & DueRow>> {
  const due = `${alias}.${column}`;
  const id = `${alias}.id`;
  queryBuilder.addSelect(`(EXTRACT(EPOCH FROM ${due}) * 1000000)::bigint::text`, 'due_micros');
  if (after?.due === null) {
    queryBuilder.andWhere(`(${due} IS NULL AND ${id} > :pageAfterId)`, { pageAfterId: after.id });
  } else if (after) {
    // O instante do cursor volta ao tipo da coluna sem passar por `Date` (microssegundos exatos; usa o índice).
    const point = `(TIMESTAMPTZ 'epoch' + :pageAfterDue::bigint * INTERVAL '1 microsecond')`;
    queryBuilder.andWhere(`(${due} > ${point} OR (${due} = ${point} AND ${id} > :pageAfterId) OR ${due} IS NULL)`, {
      pageAfterDue: after.due,
      pageAfterId: after.id,
    });
  }
  const rows = (await queryBuilder
    .orderBy(due, 'ASC', 'NULLS LAST')
    .addOrderBy(id, 'ASC')
    .limit(limit + 1)
    .getRawMany()) as Array<T & DueRow>;
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > limit && last ? encodeDueCursor({ due: last.due_micros, id: last.id }) : null,
  };
}
