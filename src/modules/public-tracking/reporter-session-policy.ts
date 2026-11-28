/**
 * Validade da credencial do denunciante (PUB-01, D74): 15 minutos, sem renovação. Fonte única do valor; os testes
 * substituem o provider `REPORTER_SESSION_TTL` para provar a expiração real do Redis sem esperar 15 minutos.
 */
export const REPORTER_SESSION_TTL_MS = 15 * 60_000;
export const REPORTER_SESSION_TTL = Symbol('REPORTER_SESSION_TTL');

/** Credencial opaca: 32 bytes aleatórios em base64url, sem preenchimento (43 caracteres). */
export const REPORTER_TOKEN_BYTES = 32;
export const REPORTER_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
