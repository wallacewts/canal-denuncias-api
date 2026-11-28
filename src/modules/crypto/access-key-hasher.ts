import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';

/**
 * Hash da chave do denunciante (constituição, princípio I; D05; feature 009, research R1, D67): argon2id nativo do
 * Node (`crypto.argon2`, no pool assíncrono do libuv), sem dependência de terceiros. Parâmetros mínimos recomendados
 * pela OWASP; o formato PHC guarda os parâmetros junto do hash, para uma mudança futura conviver com hashes antigos.
 *
 * Recebe sempre a forma canônica da chave (`canonicalAccessKey`); não canoniza nem registra nada. A verificação
 * recusa (falso, sem lançar) string malformada ou parâmetros fora da faixa aceita.
 */
const ALGORITHM = 'argon2id';
const VERSION = 19;
const MEMORY_KIB = 19_456;
const PASSES = 2;
const PARALLELISM = 1;
const SALT_BYTES = 16;
const TAG_BYTES = 32;

/** Faixa aceita na verificação: evita custo absurdo vindo de um valor gravado errado. */
const LIMITS = { memory: [MEMORY_KIB, 262_144], passes: [PASSES, 10], parallelism: [1, 4] } as const;

const PHC = /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

interface Params {
  memory: number;
  passes: number;
  parallelism: number;
}

const b64 = (buffer: Buffer) => buffer.toString('base64').replace(/=+$/, '');

function derive(message: string, nonce: Buffer, params: Params, tagLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    argon2(ALGORITHM, { message, nonce, tagLength, ...params }, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

const within = (value: number, [min, max]: readonly [number, number]) =>
  Number.isSafeInteger(value) && value >= min && value <= max;

@Injectable()
export class AccessKeyHasher {
  /** Hash PHC `$argon2id$v=19$m=19456,t=2,p=1$<sal>$<hash>` com sal aleatório de 16 bytes. */
  async hash(canonicalKey: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    const params = { memory: MEMORY_KIB, passes: PASSES, parallelism: PARALLELISM };
    const tag = await derive(canonicalKey, salt, params, TAG_BYTES);
    return `$${ALGORITHM}$v=${VERSION}$m=${MEMORY_KIB},t=${PASSES},p=${PARALLELISM}$${b64(salt)}$${b64(tag)}`;
  }

  /** Verdadeiro só se a chave canônica confere com o hash; qualquer formato inválido é falso. */
  async verify(canonicalKey: string, phc: string): Promise<boolean> {
    const match = PHC.exec(phc);
    if (!match) return false;
    const [, version, memory, passes, parallelism, saltB64, tagB64] = match;
    const params = { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) };
    if (
      Number(version) !== VERSION ||
      !within(params.memory, LIMITS.memory) ||
      !within(params.passes, LIMITS.passes) ||
      !within(params.parallelism, LIMITS.parallelism)
    ) {
      return false;
    }
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(tagB64, 'base64');
    if (salt.length < SALT_BYTES || expected.length !== TAG_BYTES) return false;
    try {
      const actual = await derive(canonicalKey, salt, params, expected.length);
      return timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }
}
