/** Números fixos das mensagens (feature 012). Os do limite de frequência vêm do ambiente (D90). */

/** Tamanho máximo do texto, para as duas partes (MSG-01; mesmo limite da nota interna). */
export const MESSAGE_MAX = 5000;

/** Mensagens do denunciante por denúncia (D90): acima, 409 `MESSAGE_LIMIT_REACHED`. A equipe não conta. */
export const REPORTER_MESSAGE_CAP = 500;

/** Teto da leitura pública sem paginação (D87): acima, erro genérico, como a linha do tempo da feature 011. */
export const PUBLIC_READ_CAP = 2000;
