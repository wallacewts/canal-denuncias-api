import { detectContentType } from '../../src/modules/attachments/content-type.js';
import { AttachmentRejection } from '../../src/modules/attachments/attachments-policy.js';
import { EICAR } from '../support/fake-clamd.js';
import { dirtyPdf, emptyZip, fakeElf, fakeExe, gif, jpegWithGps, pngWithText } from './samples.js';

async function reason(buf: Buffer): Promise<string> {
  try {
    await detectContentType(buf);
  } catch (error) {
    if (error instanceof AttachmentRejection) return error.reason;
    throw error;
  }
  throw new Error('deveria recusar');
}

describe('Tipo pelo conteúdo (feature 013, FR-003, D95)', () => {
  it('reconhece PDF, PNG e JPEG pelos bytes, sem olhar nome nem tipo declarado', async () => {
    expect(await detectContentType(await dirtyPdf(1))).toEqual({ mimeType: 'application/pdf', ext: 'pdf' });
    expect(await detectContentType(await pngWithText())).toEqual({ mimeType: 'image/png', ext: 'png' });
    expect(await detectContentType(await jpegWithGps())).toEqual({ mimeType: 'image/jpeg', ext: 'jpg' });
  });

  it('aceita texto UTF-8 (inclusive com acentos e o EICAR, que o antivírus recusa depois)', async () => {
    expect(await detectContentType(Buffer.from('relato com acentuação: ção, é, ü\n'))).toEqual({
      mimeType: 'text/plain',
      ext: 'txt',
    });
    expect((await detectContentType(EICAR)).mimeType).toBe('text/plain');
  });

  it.each([
    ['UTF-8 inválido', Buffer.from([0x61, 0xff, 0xfe, 0x62])],
    ['byte nulo', Buffer.from('abc\0def')],
    ['executável PE', fakeExe()],
    ['executável ELF', fakeElf()],
    ['ZIP', emptyZip()],
  ])('recusa %s com TYPE_NOT_ALLOWED', async (_label, buf) => {
    expect(await reason(buf)).toBe('TYPE_NOT_ALLOWED');
  });

  it('recusa GIF (fora da lista)', async () => {
    expect(await reason(await gif())).toBe('TYPE_NOT_ALLOWED');
  });

  it('arquivo vazio → EMPTY', async () => {
    expect(await reason(Buffer.alloc(0))).toBe('EMPTY');
  });
});
