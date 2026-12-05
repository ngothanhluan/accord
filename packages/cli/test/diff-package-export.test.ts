// Phase 10.1.1 plan 05 (D-05): `accord diff-package <base> <head> --out <file>` exports the head commit into the git-ignored report folder, so a reviewer reads the
// reviewed code and not the working tree.
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { exportHead } from '../src/load/export-head.js';
import { UsageError } from '../src/load/fs.js';
import { BINARY, LONG_PATH, makeExportRepo } from './helpers/export-repo.js';
import { cleanup, run } from './helpers/repo.js';

const exportLine = (out: string): string => /^export: (.+)$/m.exec(out)?.[1] ?? '';
const fileLine = (out: string): string => /^file: (.+)$/m.exec(out)?.[1] ?? '';
const at = (dir: string, rel: string): string => join(dir, ...rel.split('/'));
/** The lines of the package's `## Not exported` section. */
const leftOut = (pkg: string): string[] => {
  const from = pkg.indexOf('## Not exported\n');
  expect(from).toBeGreaterThan(-1);
  return pkg.slice(from + '## Not exported\n'.length).split('\n\n')[0]!.split('\n');
};
/** Every path under `repo` except `.git` and the report folder, sorted. */
const outside = (repo: string): string[] =>
  (readdirSync(repo, { recursive: true }) as string[])
    .map((p) => p.replace(/\\/g, '/'))
    .filter((p) => p !== '.git' && !p.startsWith('.git/') && p !== '.accord-reports' && !p.startsWith('.accord-reports/'))
    .sort();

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
    const pkg = readFileSync(fileLine(res.out), 'utf8');
    expect(pkg).toContain(`\nHead: ${head}\nExport: ${dir}\n`);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security the export writes regular files only, lists every link and unsafe name, and writes nothing outside the report folder (D-05, T-10.1.1-10, T-10.1.1-11)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const before = outside(repo);
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.code).toBe(0);
    const dir = exportLine(res.out);
    const lines = leftOut(readFileSync(fileLine(res.out), 'utf8'));
    expect(lines).toContain('- link — symlink');
    expect(lstatSync(at(dir, 'link'), { throwIfNoEntry: false })).toBeUndefined();
    // the tree's own root .ignore gives way to the export's, and the package says so
    expect(lines).toContain("- .ignore — replaced by the export's own .ignore");
    expect(readFileSync(at(dir, '.ignore'), 'utf8')).toBe('!*\n');
    // written on every host, bytes as given
    expect(LONG_PATH).toHaveLength(150);
    expect(readFileSync(at(dir, LONG_PATH), 'utf8')).toBe('export const long = 1;\n');
    expect(readFileSync(at(dir, 'a b.txt'), 'utf8')).toBe('a space in the name\n');
    expect(readFileSync(at(dir, 'bin.dat')).equals(BINARY)).toBe(true);
    expect(readFileSync(at(dir, 'package-lock.json'), 'utf8')).toBe('{}\n');
    expect(existsSync(at(dir, 'old.txt'))).toBe(false);
    // nothing new outside the report folder, and no tar left behind
    expect(outside(repo)).toEqual(before);
    expect(readdirSync(join(repo, '.accord-reports', '_diff')).filter((n) => n.endsWith('.tar'))).toEqual([]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.runIf(process.platform === 'win32')('risk:security a name Windows cannot hold is left out and listed on Windows (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.code).toBe(0);
    const dir = exportLine(res.out);
    expect(leftOut(readFileSync(fileLine(res.out), 'utf8'))).toContain('- a:b.txt — holds a character Windows forbids');
    expect(existsSync(at(dir, 'a:b.txt'))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.skipIf(process.platform === 'win32')('risk:security a name Windows cannot hold is written as given where the host allows it (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.code).toBe(0);
    const dir = exportLine(res.out);
    expect(leftOut(readFileSync(fileLine(res.out), 'utf8'))).not.toContain('- a:b.txt — holds a character Windows forbids');
    expect(readFileSync(at(dir, 'a:b.txt'), 'utf8')).toBe('a name Windows cannot hold\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a .git folder in the head is left out and listed, never written (D-05, T-10.1.1-10)', async () => {
  const { repo, base, head } = makeExportRepo({ hostile: true });
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    const dir = exportLine(res.out);
    expect(leftOut(readFileSync(fileLine(res.out), 'utf8'))).toContain('- .git — has a .git segment');
    expect(existsSync(at(dir, '.git'))).toBe(false);
    // the rest of the head is exported all the same
    expect(readFileSync(at(dir, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect(readFileSync(at(dir, 'a b.txt'), 'utf8')).toBe('a space in the name\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

async function twinsRun() {
  const { repo, base, head } = makeExportRepo({ twins: true });
  const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
  expect(res.code).toBe(0);
  return {
    repo,
    dir: exportLine(res.out),
    twins: leftOut(readFileSync(fileLine(res.out), 'utf8')).filter((l) => l.includes('differs only in case')),
  };
}

it.runIf(process.platform === 'win32' || process.platform === 'darwin')('risk:security a second path that differs only in case is left out where the disk folds case (D-05)', async () => {
  const { repo, dir, twins } = await twinsRun();
  try {
    expect(twins).toEqual(['- twin.txt — differs only in case from a path already written']);
    expect(readFileSync(at(dir, 'Twin.txt'), 'utf8')).toBe('Twin.txt\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.skipIf(process.platform === 'win32' || process.platform === 'darwin')('risk:security both paths that differ only in case are written where the disk keeps case (D-05)', async () => {
  const { repo, dir, twins } = await twinsRun();
  try {
    expect(twins).toEqual([]);
    expect(readFileSync(at(dir, 'twin.txt'), 'utf8')).toBe('twin.txt\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security the security package gets the same Export line and section (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const res = await run(['diff-package', base, head, '--security', '--out', 's.md'], repo);
    expect(res.code).toBe(0);
    const pkg = readFileSync(fileLine(res.out), 'utf8');
    expect(pkg).toContain(`\nHead: ${head}\nExport: ${exportLine(res.out)}\n`);
    expect(pkg.indexOf('## Not exported')).toBeGreaterThan(-1);
    expect(pkg.indexOf('## Not exported')).toBeLessThan(pkg.indexOf('## Checklist'));
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a complete export of the same head is reused, not rewritten (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const first = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    const dir = exportLine(first.out);
    const lines = leftOut(readFileSync(fileLine(first.out), 'utf8'));
    const mtime = statSync(at(dir, 'src/a.ts')).mtimeMs;
    const marker = readFileSync(at(dir, '.accord-export'), 'utf8');
    await new Promise((r) => setTimeout(r, 30));
    const second = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(second.out).toBe(first.out);
    expect(statSync(at(dir, 'src/a.ts')).mtimeMs).toBe(mtime);
    expect(readFileSync(at(dir, '.accord-export'), 'utf8')).toBe(marker);
    expect(leftOut(readFileSync(fileLine(second.out), 'utf8'))).toEqual(lines);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:data-loss an interrupted export (no marker) is rebuilt from nothing (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const dir = exportLine((await run(['diff-package', base, head, '--out', 'p.md'], repo)).out);
    rmSync(at(dir, '.accord-export'));
    rmSync(at(dir, 'src/a.ts'));
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.code).toBe(0);
    expect(readFileSync(at(dir, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect(readFileSync(at(dir, '.accord-export'), 'utf8').split('\n')[0]).toBe(head);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security an archive over the cap is refused with nothing exported, and a head that is not in the clone says to fetch it (D-05, T-10.1.1-12)', () => {
  const { repo, head } = makeExportRepo();
  try {
    let said = '';
    try {
      exportHead(repo, head, { maxBytes: 1 });
    } catch (e) {
      expect(e).toBeInstanceOf(UsageError);
      said = (e as Error).message;
    }
    expect(said).toContain('512 MiB');
    expect(said).toContain('nothing was exported');
    const diff = join(repo, '.accord-reports', '_diff');
    expect(readdirSync(diff)).toEqual([]);
    expect(() => exportHead(repo, '0'.repeat(40))).toThrow(/fetch the pull request's head first/);
    expect(() => exportHead(repo, 'main')).toThrow(UsageError);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a run without --out exports nothing and prints the same text twice (D-05)', async () => {
  const { repo, base, head } = makeExportRepo();
  try {
    const first = await run(['diff-package', base, head], repo);
    const second = await run(['diff-package', base, head], repo);
    expect(first.code).toBe(0);
    expect(second.out).toBe(first.out);
    expect(first.out).not.toContain('Export:');
    expect(first.out).not.toContain('## Not exported');
    expect(existsSync(join(repo, '.accord-reports'))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);
