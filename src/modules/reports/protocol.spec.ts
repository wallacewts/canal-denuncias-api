import * as nodeCrypto from 'node:crypto';
import { vi } from 'vitest';
import {
  canonicalAccessKey,
  CROCKFORD_ALPHABET,
  generateAccessKey,
  generateProtocol,
  ReportCredentials,
} from './protocol.js';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomInt: vi.fn(actual.randomInt) };
});

const PROTOCOL = /^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/;
const ACCESS_KEY = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;
const SAMPLES = 10_000;

/** Protocolo e chave do denunciante (REP-01, feature 009, R2, D68). */
describe('protocolo e chave do denunciante', () => {
  it('alfabeto base32 Crockford: 32 símbolos, sem I, L, O, U', () => {
    expect(CROCKFORD_ALPHABET).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
    expect(new Set(CROCKFORD_ALPHABET).size).toBe(32);
  });

  it(`protocolo: formato DV-XXXXX-XXXXX em ${SAMPLES} amostras, cabe em 16 e usa todo o alfabeto em cada posição`, () => {
    const seen = Array.from({ length: 10 }, () => new Set<string>());
    for (let i = 0; i < SAMPLES; i++) {
      const p = generateProtocol();
      expect(p).toMatch(PROTOCOL);
      expect(p.length).toBeLessThanOrEqual(16);
      p.replace(/^DV-/, '')
        .replace('-', '')
        .split('')
        .forEach((c, pos) => seen[pos].add(c));
    }
    for (const position of seen) expect(position.size).toBe(32);
  });

  it(`chave: 28 caracteres em 7 grupos de 4 em ${SAMPLES} amostras, sem I, L, O, U`, () => {
    const seen = Array.from({ length: 28 }, () => new Set<string>());
    for (let i = 0; i < SAMPLES; i++) {
      const k = generateAccessKey();
      expect(k).toMatch(ACCESS_KEY);
      expect(k).not.toMatch(/[ILOU]/);
      k.replaceAll('-', '')
        .split('')
        .forEach((c, pos) => seen[pos].add(c));
    }
    for (const position of seen) expect(position.size).toBe(32);
  });

  it('1.000 protocolos seguidos não formam sequência monotônica e não repetem', () => {
    const list = Array.from({ length: 1_000 }, () => generateProtocol());
    const ascending = list.every((p, i) => i === 0 || list[i - 1] <= p);
    const descending = list.every((p, i) => i === 0 || list[i - 1] >= p);
    expect(ascending).toBe(false);
    expect(descending).toBe(false);
    expect(new Set(list).size).toBe(list.length);
  });

  it('não deriva do id nem da data: função sem entrada, um randomInt(32) por caractere', () => {
    const randomInt = vi.mocked(nodeCrypto.randomInt);
    randomInt.mockClear();
    generateProtocol();
    expect(generateProtocol.length).toBe(0);
    expect(randomInt).toHaveBeenCalledTimes(10);
    for (const call of randomInt.mock.calls) expect(call[0]).toBe(32);
    randomInt.mockClear();
    generateAccessKey();
    expect(randomInt).toHaveBeenCalledTimes(28);
  });

  it('forma canônica: maiúsculas, sem hífens e sem espaços', () => {
    expect(canonicalAccessKey('k7q2-m9xr-4tpa-w3zn-8hjc-5vde-2fgb')).toBe('K7Q2M9XR4TPAW3ZN8HJC5VDE2FGB');
    expect(canonicalAccessKey(' K7Q2 M9XR\t4TPA-W3ZN\n8HJC 5VDE 2FGB ')).toBe('K7Q2M9XR4TPAW3ZN8HJC5VDE2FGB');
    const key = generateAccessKey();
    expect(canonicalAccessKey(key)).toBe(key.replaceAll('-', ''));
  });

  it('ReportCredentials embrulha os geradores (substituível em teste)', () => {
    const credentials = new ReportCredentials();
    expect(credentials.protocol()).toMatch(PROTOCOL);
    expect(credentials.accessKey()).toMatch(ACCESS_KEY);
  });
});
