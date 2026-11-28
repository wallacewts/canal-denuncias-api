import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { AttachmentRejection } from '../../src/modules/attachments/attachments-policy.js';
import { scrubMetadata } from '../../src/modules/attachments/metadata-scrubber.js';
import { MARKERS, dirtyPdf, encryptedPdf, hugeDimensionsJpeg, jpegWithGps, pngWithText } from './samples.js';

async function rejected(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AttachmentRejection) return error.reason;
    throw error;
  }
  throw new Error('deveria recusar');
}

function latin1(buf: Buffer): string {
  return buf.toString('latin1');
}

describe('Remoção de metadados (feature 013, FR-004, D95)', () => {
  it('JPEG: sai sem EXIF, GPS, XMP, IPTC e ICC, com a orientação aplicada', async () => {
    const input = await jpegWithGps();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await scrubMetadata(input, 'image/jpeg');
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    // 40×20 com orientação 6 vira 20×40 nos pixels.
    expect([meta.width, meta.height]).toEqual([20, 40]);
    for (const marker of [MARKERS.artist, 'XQZ', 'GPS']) expect(latin1(out)).not.toContain(marker);
  });

  it('JPEG: bytes depois do fim da imagem somem', async () => {
    const input = Buffer.concat([await jpegWithGps(), Buffer.from(MARKERS.trailing)]);
    expect(latin1(await scrubMetadata(input, 'image/jpeg'))).not.toContain(MARKERS.trailing);
  });

  it('PNG: sai sem o bloco de texto', async () => {
    const input = await pngWithText();
    expect(latin1(input)).toContain(MARKERS.pngText);
    const out = await scrubMetadata(input, 'image/png');
    expect((await sharp(out).metadata()).format).toBe('png');
    expect(latin1(out)).not.toContain('XQZ');
  });

  it('imagem acima de 24 MP é recusada antes de decodificar', async () => {
    expect(await rejected(scrubMetadata(await hugeDimensionsJpeg(5000, 5000), 'image/jpeg'))).toBe('TYPE_NOT_ALLOWED');
  });

  it('imagem corrompida é recusada', async () => {
    const broken = (await jpegWithGps()).subarray(0, 120);
    expect(await rejected(scrubMetadata(broken, 'image/jpeg'))).toBe('TYPE_NOT_ALLOWED');
  });

  it('PDF: sai sem autor, produtor, software, XMP, revisão antiga, comentários, JavaScript nem embutidos', async () => {
    const input = await dirtyPdf(3);
    const original = await PDFDocument.load(input, { updateMetadata: false });
    expect(original.getAuthor()).toBe(MARKERS.pdfAuthor);
    for (const marker of [MARKERS.pdfXmp, MARKERS.pdfNote, MARKERS.pdfJs, MARKERS.pdfOldRevision]) {
      expect(latin1(input), marker).toContain(marker);
    }
    const out = await scrubMetadata(input, 'application/pdf');
    const text = latin1(out);
    expect(text).not.toContain('XQZ');
    for (const key of [
      '/Author',
      '/Producer',
      '/Creator',
      '/Metadata',
      '/JavaScript',
      '/EmbeddedFile',
      '/Annots',
      '/OpenAction',
    ]) {
      expect(text, key).not.toContain(key);
    }
    const reloaded = await PDFDocument.load(out, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(3);
    expect(reloaded.getAuthor()).toBeUndefined();
    expect(reloaded.getProducer()).toBeUndefined();
    expect(reloaded.getCreator()).toBeUndefined();
    expect(reloaded.getTitle()).toBeUndefined();
  });

  it('PDF cifrado é recusado', async () => {
    expect(await rejected(scrubMetadata(await encryptedPdf(), 'application/pdf'))).toBe('TYPE_NOT_ALLOWED');
  });

  it('PDF corrompido ou sem páginas é recusado', async () => {
    expect(await rejected(scrubMetadata(Buffer.from('%PDF-1.7\nlixo XQZ\n%%EOF'), 'application/pdf'))).toBe(
      'TYPE_NOT_ALLOWED',
    );
  });

  it('texto passa sem mudança', async () => {
    const input = Buffer.from('relato em texto XQZ');
    expect((await scrubMetadata(input, 'text/plain')).equals(input)).toBe(true);
  });
});
