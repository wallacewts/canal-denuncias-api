import { decodeDueCursor, encodeDueCursor, paginateByDue } from './cursor-due.js';

const ID = '0190a6e2-7c1b-7d3e-9f00-1a2b3c4d5e6f';

/** Cursor composto da caixa de denúncias (D71): `due_at` em microssegundos (ou "sem prazo") e id. */
describe('cursor por prazo e id', () => {
  it.each([
    ['prazo com microssegundos', '1764639000123456'],
    ['prazo antes de 1970', '-86400000000'],
    ['prazo no instante zero', '0'],
    ['sem prazo', null],
  ])('ida e volta: %s', (_caso, due) => {
    const cursor = encodeDueCursor({ due, id: ID });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeDueCursor(cursor)).toEqual({ due, id: ID });
  });

  it('é opaco: não mostra o id nem o prazo em claro', () => {
    const cursor = encodeDueCursor({ due: '1764639000123456', id: ID });
    expect(cursor).not.toContain(ID.slice(0, 8));
    expect(cursor).not.toContain('1764639000');
  });

  it('"sem prazo" e prazo geram cursores diferentes para o mesmo id', () => {
    expect(encodeDueCursor({ due: null, id: ID })).not.toBe(encodeDueCursor({ due: '0', id: ID }));
  });

  const raw = (text: string) => Buffer.from(text, 'utf8').toString('base64url');

  it.each([
    ['vazio', ''],
    ['curto', 'XQZ'],
    ['fora do base64url', 'abc$def'],
    ['sem separador', raw(`1764639000123456${ID}`)],
    ['zeros à esquerda no prazo', raw(`01764639000123456|${ID}`)],
    ['menos zero', raw(`-0|${ID}`)],
    ['prazo decimal', raw(`1.5|${ID}`)],
    ['prazo grande demais', raw(`99999999999999999999|${ID}`)],
    ['marcador desconhecido', raw(`x|${ID}`)],
    ['id malformado', raw('1764639000123456|XQZ')],
    ['id em maiúsculas (não canônico)', raw(`0|${ID.toUpperCase()}`)],
    ['campo a mais', raw(`0|${ID}|0`)],
    ['base64 com padding', `${raw(`0|${ID}`)}=`],
  ])('recusa cursor %s', (_caso, cursor) => {
    expect(decodeDueCursor(cursor)).toBeNull();
  });

  it('recusa cursor adulterado (um caractere trocado)', () => {
    const cursor = encodeDueCursor({ due: '1764639000123456', id: ID });
    const tampered = `${cursor.slice(0, 3)}${cursor[3] === 'A' ? 'B' : 'A'}${cursor.slice(4)}`;
    const decoded = decodeDueCursor(tampered);
    expect(decoded).not.toEqual({ due: '1764639000123456', id: ID });
  });
});

/** Query builder falso que só guarda as chamadas (a consulta real é coberta pelos e2e da caixa e da retenção). */
function recordingBuilder(rows: Array<Record<string, unknown>>) {
  const calls: Array<[string, unknown[]]> = [];
  const qb: Record<string, unknown> = { alias: 'r' };
  for (const name of ['addSelect', 'andWhere', 'orderBy', 'addOrderBy', 'limit']) {
    qb[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return qb;
    };
  }
  qb.getRawMany = async () => rows;
  return { qb, calls };
}

describe('paginateByDue com outra coluna (feature 016, D116)', () => {
  it('ordena, filtra o cursor e calcula a posição pela coluna informada; a caixa continua em due_at', async () => {
    const { qb, calls } = recordingBuilder([
      { id: ID, due_micros: '1' },
      { id: ID, due_micros: '2' },
    ]);
    const page = await paginateByDue(
      qb as never,
      { limit: 1, after: { due: '1764639000123456', id: ID } },
      'r',
      'retention_until',
    );
    const sql = JSON.stringify(calls);
    expect(sql).toContain('r.retention_until');
    expect(sql).not.toContain('due_at');
    expect(page.items).toHaveLength(1);
    expect(decodeDueCursor(page.nextCursor!)).toEqual({ due: '1', id: ID });

    const inbox = recordingBuilder([]);
    await paginateByDue(inbox.qb as never, { limit: 1 }, 'r');
    expect(JSON.stringify(inbox.calls)).toContain('r.due_at');
  });
});
