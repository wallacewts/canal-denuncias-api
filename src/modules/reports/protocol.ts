import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';

/**
 * Protocolo e chave do denunciante (REP-01, feature 009, research R2, D68). Base32 Crockford (sem I, L, O, U, para
 * não confundir com 1 e 0 ao anotar), cada caractere sorteado pelo CSPRNG com `randomInt`, sem viés de módulo. Nada
 * deriva do id, da data ou de contador.
 */
export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function randomChars(count: number): string {
  let out = '';
  for (let i = 0; i < count; i++) out += CROCKFORD_ALPHABET[randomInt(32)];
  return out;
}

/** `DV-XXXXX-XXXXX` (50 bits; 14 caracteres, cabe em `varchar(16)`). */
export function generateProtocol(): string {
  return `DV-${randomChars(5)}-${randomChars(5)}`;
}

/** 28 caracteres (140 bits) em 7 grupos de 4 separados por hífen (Q2 = A). Só existe na resposta do envio. */
export function generateAccessKey(): string {
  return (randomChars(28).match(/.{4}/g) as string[]).join('-');
}

/**
 * Forma canônica da chave: maiúsculas, sem hífens e sem espaços em branco. É a entrada do argon2id no envio e deve
 * ser a mesma na verificação (PUB-01), porque o portal envia a chave como digitada.
 */
export function canonicalAccessKey(key: string): string {
  return key.replace(/[\s-]/g, '').toUpperCase();
}

/**
 * Protocolo como digitado → forma gravada (feature 010, PUB-01, research R2), igual ao `normalizeProtocol` do portal:
 * maiúsculas, sem espaços nem hífens e, com `DV` mais 10 caracteres, de volta a `DV-XXXXX-XXXXX`. Fora disso, devolve o
 * texto compacto (a consulta não encontra nada e a resposta é a mesma recusa genérica). Não troca caracteres ambíguos.
 */
export function canonicalProtocol(raw: string): string {
  const compact = raw.replace(/[\s-]/g, '').toUpperCase();
  return /^DV[0-9A-Z]{10}$/.test(compact) ? `DV-${compact.slice(2, 7)}-${compact.slice(7)}` : compact;
}

/** Geradores injetáveis (os testes substituem para forçar colisão de protocolo). */
@Injectable()
export class ReportCredentials {
  protocol(): string {
    return generateProtocol();
  }

  accessKey(): string {
    return generateAccessKey();
  }
}
