/**
 * CSV dos indicadores (REPT-03, D127): RFC 4180 (vírgula, aspas duplas, CRLF), UTF-8 com BOM para o Excel em português.
 * Célula que começa com `=`, `+`, `-`, `@`, tabulação ou retorno de carro ganha um apóstrofo na frente: a planilha não a
 * interpreta como fórmula (injeção de fórmula, OWASP).
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;
const BOM = '﻿';
const EOL = '\r\n';

export function csvCell(value: string | number): string {
  let cell = String(value);
  if (FORMULA_START.test(cell)) cell = `'${cell}`;
  return NEEDS_QUOTES.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

export function toCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number>>): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return `${BOM}${lines.join(EOL)}${EOL}`;
}
