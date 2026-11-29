import { csvCell, toCsv } from './csv.js';

describe('CSV dos indicadores (REPT-03, D127)', () => {
  it('células simples ficam como estão; números viram texto', () => {
    expect(csvCell('received')).toBe('received');
    expect(csvCell(12)).toBe('12');
    expect(csvCell('<3')).toBe('<3');
    expect(csvCell('Vazamento de dados')).toBe('Vazamento de dados');
  });

  it('aspas, vírgula, quebra de linha e espaço nas pontas vão entre aspas (RFC 4180)', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('diz "oi"')).toBe('"diz ""oi"""');
    expect(csvCell('linha\nnova')).toBe('"linha\nnova"');
    expect(csvCell(' borda')).toBe('" borda"');
  });

  it.each(['=', '+', '-', '@', '\t', '\r'])('neutraliza fórmula começando com %j', (start) => {
    const cell = csvCell(`${start}SUM(A1)`);
    expect(cell.replace(/^"/, '').startsWith("'")).toBe(true);
  });

  it('fórmula com aspas: apóstrofo e escape juntos', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
  });

  it('arquivo com BOM, cabeçalho e CRLF', () => {
    const csv = toCsv(['date', 'metric'], [['2026-11-01', 'received']]);
    expect(csv).toBe('﻿date,metric\r\n2026-11-01,received\r\n');
  });
});
