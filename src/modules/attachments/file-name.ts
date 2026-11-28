const MAX_NAME = 255;

/** Nome mostrado do anexo do denunciante (D98): o nome enviado nunca é guardado. */
export function reporterFileName(seq: number, ext: string): string {
  return `anexo-${seq}.${ext}`;
}

/**
 * Nome enviado pela equipe, higienizado (R7): só o último segmento do caminho, NFC, sem caracteres de controle, de
 * formatação ou direção (U+202E) nem aspas, espaços colapsados, extensão do tipo real e até 255 caracteres.
 */
export function sanitizeFileName(raw: string | undefined, ext: string): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const clean = base
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}"]/gu, '')
    .replace(/\s+/gu, ' ');
  const dot = clean.lastIndexOf('.');
  let stem = (dot > 0 ? clean.slice(0, dot) : dot === 0 ? '' : clean)
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim();
  if (!stem) stem = 'anexo';
  const suffix = `.${ext}`;
  const chars = Array.from(stem);
  if (chars.length + suffix.length > MAX_NAME)
    stem = chars
      .slice(0, MAX_NAME - suffix.length)
      .join('')
      .trimEnd();
  return `${stem}${suffix}`;
}

/** RFC 5987/8187: percent-encoding UTF-8 só com os caracteres de `attr-char` livres. */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * `Content-Disposition` do download (D99, RFC 6266): `attachment` com o nome em ASCII (fora disso e aspas viram `_`) e
 * em UTF-8. Quebras de linha são removidas antes, para o cabeçalho nunca ser dividido.
 */
export function contentDisposition(name: string): string {
  const single = name.replace(/[\r\n]/g, '');
  const ascii = single.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(single)}`;
}
