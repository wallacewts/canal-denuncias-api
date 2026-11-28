import { contentDisposition, reporterFileName, sanitizeFileName } from '../../src/modules/attachments/file-name.js';

describe('Nome dos anexos (feature 013, R7, D98)', () => {
  it('denunciante: anexo-<n>.<ext>, sem nada do nome enviado', () => {
    expect(reporterFileName(1, 'jpg')).toBe('anexo-1.jpg');
    expect(reporterFileName(12, 'pdf')).toBe('anexo-12.pdf');
  });

  it.each([
    ['C:\\Users\\fulano\\Fotos\\prova.jpg', 'jpg', 'prova.jpg'],
    ['/home/fulana/docs/contrato.pdf', 'pdf', 'contrato.pdf'],
    ['relatório final.PDF', 'pdf', 'relatório final.pdf'],
    ['programa.exe', 'png', 'programa.png'],
    ['sem-extensao', 'txt', 'sem-extensao.txt'],
    ['  espaços   demais  .txt', 'txt', 'espaços demais.txt'],
    ['', 'pdf', 'anexo.pdf'],
    ['...', 'pdf', 'anexo.pdf'],
    ['\u202Egnp.exe', 'png', 'gnp.png'],
    ['linha\nquebrada\t"aspas".txt', 'txt', 'linhaquebradaaspas.txt'],
  ])('higieniza %j', (raw, ext, expected) => {
    expect(sanitizeFileName(raw, ext)).toBe(expected);
  });

  it('normaliza para NFC', () => {
    expect(sanitizeFileName('cafe\u0301.txt', 'txt')).toBe('café.txt');
  });

  it('corta em 255 caracteres mantendo a extensão', () => {
    const name = sanitizeFileName(`${'a'.repeat(400)}.pdf`, 'pdf');
    expect(name).toHaveLength(255);
    expect(name.endsWith('.pdf')).toBe(true);
  });

  it('Content-Disposition com forma ASCII e forma UTF-8, sem aspas nem quebra de linha', () => {
    expect(contentDisposition('anexo-1.jpg')).toBe(`attachment; filename="anexo-1.jpg"; filename*=UTF-8''anexo-1.jpg`);
    const header = contentDisposition('relatório "final"\r\n.pdf');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toContain(`filename="relat_rio _final_.pdf"`);
    expect(header).toContain(`filename*=UTF-8''relat%C3%B3rio%20%22final%22.pdf`);
  });
});
