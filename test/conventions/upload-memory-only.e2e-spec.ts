import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(import.meta.dirname, '../../src');

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsFiles(full);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [full] : [];
  });
}

/**
 * Arquivo enviado nunca vai em claro para o disco (feature 013, FR-007, D94): nenhum `diskStorage`, `dest` de multer,
 * escrita em diretório temporário nem uso direto de `multer`/`busboy` fora do interceptor dos anexos.
 */
describe('Convenção: upload só em memória', () => {
  it('nenhum diskStorage, dest, tmpdir ou multer/busboy direto em src/', () => {
    const violations = tsFiles(SRC).flatMap((file) => {
      const content = readFileSync(file, 'utf8');
      const rel = relative(SRC, file);
      const found: string[] = [];
      if (/diskStorage|\bdest\s*:/.test(content)) found.push(`${rel}: diskStorage/dest`);
      if (/os\.tmpdir|from 'node:os'|mkdtemp/.test(content)) found.push(`${rel}: diretório temporário`);
      if (/from ['"](multer|busboy)['"]/.test(content)) found.push(`${rel}: multer/busboy direto`);
      if (
        /FileInterceptor|FilesInterceptor|AnyFilesInterceptor/.test(content) &&
        !rel.endsWith('attachment-upload.interceptor.ts')
      ) {
        found.push(`${rel}: interceptor de arquivo fora do módulo de anexos`);
      }
      return found;
    });
    expect(violations).toEqual([]);
  });
});
