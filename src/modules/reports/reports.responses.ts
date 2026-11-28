import { z } from 'zod';

/** Respostas das denúncias (contracts/denuncias-api.md): fonte do schema publicado no OpenAPI. Objetos fechados. */

/**
 * 201 do envio: a única vez em que a chave aparece. Exatamente o que o portal valida (`toReceipt`): protocolo e chave
 * preenchidos e `receivedOn` só com a data, no fuso do denunciante (D69).
 */
export const reportReceiptSchema = z.strictObject({
  protocol: z.string().regex(/^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/),
  accessKey: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/),
  receivedOn: z.iso.date(),
});
export type ReportReceipt = z.infer<typeof reportReceiptSchema>;
