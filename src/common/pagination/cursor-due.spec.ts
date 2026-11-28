import { decodeDueCursor, encodeDueCursor } from './cursor-due.js';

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
