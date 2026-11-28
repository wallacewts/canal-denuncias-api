import { fileTypeFromBuffer } from 'file-type';
import { ATTACHMENT_EXTENSIONS, type AttachmentMimeType } from './attachment-codes.js';
import { AttachmentRejection } from './attachments-policy.js';

export interface DetectedType {
  mimeType: AttachmentMimeType;
  ext: string;
}

const BINARY: Readonly<Record<string, AttachmentMimeType>> = {
  'application/pdf': 'application/pdf',
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
};

/**
 * Tipo do anexo só pelo conteúdo (feature 013, FR-003, D95): `file-type` para os binários e, quando nada é reconhecido,
 * texto só se for UTF-8 válido e sem byte nulo. Nome, extensão e `Content-Type` enviados nunca entram aqui.
 */
export async function detectContentType(content: Buffer): Promise<DetectedType> {
  if (content.length === 0) throw new AttachmentRejection('EMPTY');
  const detected = await fileTypeFromBuffer(content);
  if (detected) {
    const mimeType = BINARY[detected.mime];
    if (!mimeType) throw new AttachmentRejection('TYPE_NOT_ALLOWED');
    return { mimeType, ext: ATTACHMENT_EXTENSIONS[mimeType] };
  }
  if (content.includes(0)) throw new AttachmentRejection('TYPE_NOT_ALLOWED');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new AttachmentRejection('TYPE_NOT_ALLOWED');
  }
  return { mimeType: 'text/plain', ext: ATTACHMENT_EXTENSIONS['text/plain'] };
}
