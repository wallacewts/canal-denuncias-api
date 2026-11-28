import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ALLOWED_KEKS } from '../../src/infra/vault/key-service.js';

const SRC = join(import.meta.dirname, '../../src');
const WORKER_DIR = join(SRC, 'identity-worker') + sep;

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [full] : [];
  });
}

function imports(file: string): string[] {
  const content = readFileSync(file, 'utf8');
  return [...content.matchAll(/from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)].map(
    (m) => m[1] ?? m[2] ?? '',
  );
}

/** Código sem comentários (as menções em comentário explicam a regra; o que importa é o uso). */
function code(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * Isolamento do cofre de identidade (feature 014, D24, D105): a API nunca carrega o código do identity-worker (o
 * cliente da `identity-kek` só existe nele) e o worker nunca carrega a API inteira.
 */
describe('Convenção: isolamento do identity-worker', () => {
  const files = tsFiles(SRC);

  it('nada fora de src/identity-worker/ importa de lá', () => {
    const violations = files
      .filter((f) => !f.startsWith(WORKER_DIR))
      .flatMap((f) =>
        imports(f)
          .filter((s) => s.includes('identity-worker/'))
          .map((s) => `${relative(SRC, f)} → ${s}`),
      )
      // O cliente da API mora em modules/identity-vault/worker-client e não é o worker.
      .filter((v) => !v.includes('worker-client'));
    expect(violations).toEqual([]);
  });

  it('o worker não importa o AppModule nem módulos com rotas da API', () => {
    const violations = files
      .filter((f) => f.startsWith(WORKER_DIR))
      .flatMap((f) =>
        imports(f)
          .filter((s) => /app\.module|\.controller|\.module\.js$/.test(s) && !s.endsWith('identity-worker.module.js'))
          .map((s) => `${relative(SRC, f)} → ${s}`),
      );
    expect(violations).toEqual([]);
  });

  it("a string 'identity-kek' só é usada em código do worker", () => {
    const violations = files
      .filter((f) => !f.startsWith(WORKER_DIR) && code(f).includes('identity-kek'))
      .map((f) => relative(SRC, f));
    expect(violations).toEqual([]);
  });

  it('a allowlist de chaves da API continua sem a identity-kek', () => {
    expect(ALLOWED_KEKS as readonly string[]).not.toContain('identity-kek');
  });
});
