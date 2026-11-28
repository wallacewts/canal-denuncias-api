import { crc32 } from 'node:zlib';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import sharp from 'sharp';

/**
 * Amostras de arquivo geradas em memória para os testes de anexos (feature 013). Nada é versionado: cada amostra traz
 * marcadores (inclusive curtos, `XQZ`) nos metadados para os testes provarem que eles somem.
 */
export const MARKERS = {
  artist: 'XQZ-ARTISTA-FULANO',
  gpsLatitude: '23/1 32/1 51/1',
  pngText: 'XQZ-PNG-TEXTO',
  trailing: 'XQZ-DEPOIS-DO-FIM',
  pdfAuthor: 'XQZ-AUTOR-PDF',
  pdfProducer: 'XQZ-PRODUTOR',
  pdfCreator: 'XQZ-SOFTWARE',
  pdfXmp: 'XQZ-XMP-AUTOR',
  pdfOldRevision: 'XQZ-REVISAO-ANTIGA',
  pdfNote: 'XQZ-COMENTARIO',
  pdfJs: 'XQZ-JAVASCRIPT',
  pdfEmbedded: 'XQZ-EMBUTIDO',
} as const;

/** JPEG com EXIF (autor, GPS) e orientação 6 (precisa girar 90°): 40×20 gravado, 20×40 depois de aplicar. */
export async function jpegWithGps(
  size: { width: number; height: number } = { width: 40, height: 20 },
): Promise<Buffer> {
  return sharp({ create: { ...size, channels: 3, background: { r: 200, g: 30, b: 30 } } })
    .jpeg({ quality: 90 })
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: { Artist: MARKERS.artist, Software: 'XQZ-CAMERA' },
      IFD3: {
        GPSLatitudeRef: 'S',
        GPSLatitude: MARKERS.gpsLatitude,
        GPSLongitudeRef: 'W',
        GPSLongitude: '46/1 37/1 0/1',
      },
    })
    .toBuffer();
}

/** JPEG com ruído, para chegar perto de um tamanho alvo (testes de memória e de limite). */
export async function noisyJpeg(width: number, height: number, quality = 92): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 60 } },
  })
    .jpeg({ quality })
    .toBuffer();
}

/** JPEG grande e uniforme (comprime bem): dimensões acima do limite em poucos bytes. */
export async function hugeDimensionsJpeg(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .jpeg({ quality: 50 })
    .toBuffer();
}

/** PNG com um bloco `tEXt` (comentário) inserido antes do `IEND`. */
export async function pngWithText(): Promise<Buffer> {
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#00ff00' } })
    .png()
    .toBuffer();
  const data = Buffer.from(`Comment\0${MARKERS.pngText}`, 'latin1');
  const type = Buffer.from('tEXt', 'latin1');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])) >>> 0);
  const iend = png.length - 12;
  return Buffer.concat([png.subarray(0, iend), length, type, data, crc, png.subarray(iend)]);
}

/** PDF com autor, produtor, software, XMP, comentário com autor, JavaScript, arquivo embutido e uma revisão órfã. */
export async function dirtyPdf(pages = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setAuthor(MARKERS.pdfAuthor);
  doc.setProducer(MARKERS.pdfProducer);
  doc.setCreator(MARKERS.pdfCreator);
  doc.setTitle('XQZ-TITULO');
  for (let i = 0; i < pages; i++) doc.addPage([200, 200]).drawText(`pagina ${i + 1}`, { x: 20, y: 100, size: 12 });
  const ctx = doc.context;
  const xmp = ctx.stream(`<x:xmpmeta><dc:creator>${MARKERS.pdfXmp}</dc:creator></x:xmpmeta>`, {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  doc.catalog.set(PDFName.of('Metadata'), ctx.register(xmp));
  const page = doc.getPage(0);
  const note = ctx.obj({
    Type: 'Annot',
    Subtype: 'Text',
    Rect: [10, 10, 30, 30],
    T: PDFString.of(MARKERS.pdfNote),
    Contents: PDFString.of(MARKERS.pdfNote),
  });
  page.node.set(PDFName.of('Annots'), ctx.obj([ctx.register(note)]));
  page.node.set(PDFName.of('Metadata'), ctx.register(ctx.stream(`<x>${MARKERS.pdfXmp}-pagina</x>`)));
  const js = ctx.obj({ S: 'JavaScript', JS: PDFString.of(`app.alert('${MARKERS.pdfJs}')`) });
  doc.catalog.set(PDFName.of('OpenAction'), ctx.register(js));
  await doc.attach(Buffer.from(MARKERS.pdfEmbedded), `${MARKERS.pdfEmbedded}.txt`, { mimeType: 'text/plain' });
  const saved = Buffer.from(await doc.save({ useObjectStreams: false }));
  // Revisão antiga: objeto fora do índice, depois do fim (como restos de atualização incremental).
  return Buffer.concat([
    saved,
    Buffer.from(`\n90 0 obj\n<< /Author (${MARKERS.pdfOldRevision}) >>\nendobj\n`, 'latin1'),
  ]);
}

/** PDF marcado como cifrado (dicionário `/Encrypt` no trailer). */
export async function encryptedPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  const text = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
  return Buffer.from(text.replace('/Root', '/Encrypt << /Filter /Standard /V 1 /R 2 >>\n/Root'), 'latin1');
}

/** Executável mínimo do Windows (cabeçalho `MZ`), para renomear como `.pdf`. */
export function fakeExe(): Buffer {
  const buf = Buffer.alloc(512, 0x90);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write('PE\0\0', 0x80, 'latin1');
  return buf;
}

/** ELF mínimo. */
export function fakeElf(): Buffer {
  const buf = Buffer.alloc(64, 0);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(buf);
  return buf;
}

/** ZIP vazio (só o fim do diretório central). */
export function emptyZip(): Buffer {
  const buf = Buffer.alloc(22, 0);
  buf.writeUInt32LE(0x06054b50, 0);
  return buf;
}

export async function gif(): Promise<Buffer> {
  return sharp({ create: { width: 4, height: 4, channels: 3, background: '#0000ff' } })
    .gif()
    .toBuffer();
}
