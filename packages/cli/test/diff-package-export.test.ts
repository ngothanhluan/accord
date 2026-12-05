// Phase 10.1.1 plan 05 (D-05): `accord diff-package <base> <head> --out <file>` exports the head commit into the git-ignored report folder, so a reviewer reads the
// reviewed code and not the working tree.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { makeExportRepo } from './helpers/export-repo.js';
import { cleanup, run } from './helpers/repo.js';

const exportLine = (out: string): string => /^export: (.+)$/m.exec(out)?.[1] ?? '';
const at = (dir: string, rel: string): string => join(dir, ...rel.split('/'));

it('risk:regression diff-package --out exports the head into the report folder and the package names it (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    const dir = exportLine(res.out);
    expect(dir.endsWith(`/.accord-reports/_diff/head-${head.slice(0, 12)}`)).toBe(true);
    expect(res.out.indexOf('file: ')).toBeLessThan(res.out.indexOf('export: '));
    expect(readFileSync(at(dir, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect(readFileSync(at(dir, '.ignore'), 'utf8')).toBe('!*\n');
    expect(existsSync(at(dir, '.git'))).toBe(false);
    const pkg = readFileSync(/^file: (.+)$/m.exec(res.out)?.[1] ?? '', 'utf8');
    expect(pkg).toContain(`\nHead: ${head}\nExport: ${dir}\n`);
  } finally {
    cleanup(repo);
  }
}, 120_000);
