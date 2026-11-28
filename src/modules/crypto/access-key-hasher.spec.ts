import { vi } from 'vitest';
import { AccessKeyHasher } from './access-key-hasher.js';

const PHC = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/;
const KEY = 'K7Q2M9XR4TPAW3ZN8HJC5VDE2FGB';

/** Hash da chave do denunciante: argon2id nativo, formato PHC (feature 009, R1, D67). */
describe('AccessKeyHasher', () => {
  const hasher = new AccessKeyHasher();

  it('hash no formato PHC argon2id com os parâmetros de R1 e sal diferente a cada chamada', async () => {
    const a = await hasher.hash(KEY);
    const b = await hasher.hash(KEY);
    expect(a).toMatch(PHC);
    expect(b).toMatch(PHC);
    expect(a).not.toBe(b);
    expect(a).not.toContain(KEY);
  });

  it('verify confirma a mesma forma canônica e recusa outra chave', async () => {
    const hash = await hasher.hash(KEY);
    expect(await hasher.verify(KEY, hash)).toBe(true);
    expect(await hasher.verify('K7Q2M9XR4TPAW3ZN8HJC5VDE2FGC', hash)).toBe(false);
    // O hasher não canoniza: quem verifica (PUB-01) normaliza antes.
    expect(await hasher.verify('k7q2m9xr4tpaw3zn8hjc5vde2fgb', hash)).toBe(false);
    expect(await hasher.verify('K7Q2-M9XR-4TPA-W3ZN-8HJC-5VDE-2FGB', hash)).toBe(false);
  });

  it('string malformada, outro algoritmo ou parâmetros fora da faixa: falso, sem lançar e sem citar valores', async () => {
    const hash = await hasher.hash(KEY);
    const [, , , , salt, digest] = hash.split('$');
    const errors = vi.spyOn(console, 'error');
    const prefix = '$argon2id$v=19$';
    for (const bad of [
      '',
      'XQZ',
      '$test$sem-acesso',
      `$argon2i$v=19$m=19456,t=2,p=1$${salt}$${digest}`,
      `$argon2id$v=16$m=19456,t=2,p=1$${salt}$${digest}`,
      `${prefix}m=1,t=2,p=1$${salt}$${digest}`,
      `${prefix}m=19456,t=99,p=1$${salt}$${digest}`,
      `${prefix}m=19456,t=2,p=64$${salt}$${digest}`,
      `${prefix}m=19456,t=2,p=1$${salt}`,
      `${prefix}m=19456,t=2,p=1$XQZ$${digest}`,
      `${prefix}m=19456,t=2,p=1$${salt}$XQZ`,
    ]) {
      await expect(hasher.verify(KEY, bad), bad).resolves.toBe(false);
    }
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('roda no pool assíncrono (não bloqueia o event loop)', async () => {
    let ticked = false;
    const tick = new Promise<void>((resolve) =>
      setImmediate(() => {
        ticked = true;
        resolve();
      }),
    );
    const pending = hasher.hash(KEY);
    await tick;
    expect(ticked).toBe(true);
    await pending;
  });
});
