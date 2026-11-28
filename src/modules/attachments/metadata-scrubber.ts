import { PDFDocument, PDFName } from 'pdf-lib';
import sharp from 'sharp';
import type { AttachmentMimeType } from './attachment-codes.js';
import { AttachmentRejection, MAX_CONCURRENT_IMAGE_DECODES, MAX_IMAGE_PIXELS } from './attachments-policy.js';
import { detectContentType } from './content-type.js';

// Sem cache de operações do libvips (guardaria imagens decodificadas de outros envios) e uma thread por imagem: o teto de
// memória dos processamentos simultâneos fica previsível (SC-006).
sharp.cache(false);
sharp.concurrency(1);

/** Chaves de página que carregam metadados, autoria ou ações e saem do PDF reconstruído (R3). */
const PAGE_KEYS_REMOVED = ['Metadata', 'PieceInfo', 'AA', 'Annots', 'StructParents', 'Thumb'];

/**
 * Imagem reprocessada (D95): a orientação do EXIF é aplicada aos pixels e a saída não leva nenhum metadado (o `sharp`
 * só copia EXIF, XMP, IPTC ou ICC com `keepMetadata`/`withMetadata`, que não são usados). Bytes depois do fim da
 * imagem somem no reencode. Acima de 24 MP, recusada antes de decodificar.
 */
async function scrubImage(content: Buffer, mimeType: 'image/png' | 'image/jpeg'): Promise<Buffer> {
  await imageSlots.acquire();
  try {
    const pipeline = sharp(content, {
      limitInputPixels: MAX_IMAGE_PIXELS,
      failOn: 'error',
      sequentialRead: true,
    }).rotate();
    return await (mimeType === 'image/png' ? pipeline.png() : pipeline.jpeg({ quality: 90 })).toBuffer();
  } catch {
    throw new AttachmentRejection('TYPE_NOT_ALLOWED');
  } finally {
    imageSlots.release();
  }
}

/**
 * Fila das decodificações de imagem (SC-006): uma por vez por instância. Uma imagem de 24 MP girada pela
 * orientação ocupa a imagem inteira decodificada; os outros envios esperam a vez (não são recusados).
 */
class Slots {
  private busy = 0;
  private readonly waiting: Array<() => void> = [];
  constructor(private readonly capacity: number) {}

  async acquire(): Promise<void> {
    if (this.busy < this.capacity) {
      this.busy += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.busy -= 1;
  }
}

const imageSlots = new Slots(MAX_CONCURRENT_IMAGE_DECODES);

/**
 * PDF reconstruído só com as páginas (D95): o documento novo não herda `/Info`, XMP do catálogo, formulários, nomes
 * (JavaScript e arquivos embutidos), ação de abertura nem objetos de revisões anteriores; em cada página saem
 * metadados, ações e anotações (comentários levam o nome do autor). PDF cifrado, corrompido ou sem páginas: recusado.
 */
async function scrubPdf(content: Buffer): Promise<Buffer> {
  try {
    const source = await PDFDocument.load(content, { updateMetadata: false });
    const count = source.getPageCount();
    if (count === 0) throw new AttachmentRejection('TYPE_NOT_ALLOWED');
    // As chaves saem da página de origem antes da cópia: o `copyPages` copia tudo o que a página referencia, e um objeto
    // copiado continua no arquivo mesmo depois de a referência ser apagada no destino.
    for (const page of source.getPages()) {
      for (const key of PAGE_KEYS_REMOVED) page.node.delete(PDFName.of(key));
    }
    const target = await PDFDocument.create({ updateMetadata: false });
    const pages = await target.copyPages(
      source,
      Array.from({ length: count }, (_, i) => i),
    );
    for (const page of pages) target.addPage(page);
    return Buffer.from(await target.save({ useObjectStreams: false }));
  } catch {
    throw new AttachmentRejection('TYPE_NOT_ALLOWED');
  }
}

/**
 * Remove os metadados do conteúdo já validado (FR-004) e confere o tipo do resultado de novo. Texto passa sem mudança
 * (não tem metadado embutido). Roda depois do antivírus, que olha o original (D96).
 */
export async function scrubMetadata(content: Buffer, mimeType: AttachmentMimeType): Promise<Buffer> {
  if (mimeType === 'text/plain') return content;
  const out = mimeType === 'application/pdf' ? await scrubPdf(content) : await scrubImage(content, mimeType);
  const again = await detectContentType(out);
  if (again.mimeType !== mimeType) throw new AttachmentRejection('TYPE_NOT_ALLOWED');
  return out;
}
