// Phase 10.1.1 plan 10 (D-01, D-03, D-04): `accord coverage check <reply> --package <file>` refuses a reviewer reply that skips a file its package requires, the way
// `accord scout check` refuses a scout report; `accord coverage areas` proves an area split leaves no file out.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const fileLine = (out: string): string => /^file: (.+)$/m.exec(out)?.[1] ?? '';
const exportLine = (out: string): string => /^export: (.+)$/m.exec(out)?.[1] ?? '';

/** A repository whose head commit on `t/x` writes `files` over a base holding `onBase`; the package of base...head is written with `--out p.md` and its path returned. */
async function packageOf(files: Record<string, string>, onBase: Record<string, string> = {}): Promise<{ repo: string; pkg: string; out: string }> {
  const repo = makeEmptyRepo();
  try {
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    gitRun(repo, 'config', 'commit.gpgsign', 'false');
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'README.md': 'base\n', ...onBase });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/x');
    writeFiles(repo, files);
    const head = commitMsg(repo, 'head');
    const made = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(made.code).toBe(0);
    return { repo, pkg: fileLine(made.out), out: made.out };
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

const TWO = { 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n' };

it('risk:regression a reply that skips a changed file fails the check and names it, a full reply passes (D-03)', async () => {
  const { repo, pkg } = await packageOf(TWO);
  try {
    writeFiles(repo, { 'short.md': 'Coverage:\n- src/a.ts\n', 'full.md': 'Coverage:\n- src/a.ts\n- src/b.ts\n' });
    const short = await run(['coverage', 'check', 'short.md', '--package', pkg], repo);
    expect(short.err).toBe('');
    expect(short.code).toBe(1);
    expect(short.out).toContain('fail: missing coverage: src/b.ts\n');
    const full = await run(['coverage', 'check', 'full.md', '--package', pkg], repo);
    expect(full.err).toBe('');
    expect(full.code).toBe(0);
    expect(full.out).toContain('coverage check passed: 2 of 2 files read, 0 skipped\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a failing check names every missing file and the D-04 next step last (D-03, D-04)', async () => {
  const { repo, pkg } = await packageOf(TWO);
  try {
    writeFiles(repo, { 'prose.md': 'I read everything and it is fine.\n- src/a.ts\n- src/b.ts\n' });
    const res = await run(['coverage', 'check', 'prose.md', '--package', pkg], repo);
    expect(res.code).toBe(1);
    const lines = res.out.split('\n').filter((l) => l !== '');
    expect(lines[0]).toBe('fail: the reply does not start with a Coverage: block');
    expect(lines[1]).toBe('fail: missing coverage: src/a.ts, src/b.ts');
    expect(lines[lines.length - 1]).toBe(
      'next: dispatch the same lens once more, naming these files; if it misses again, tell the owner "lens <name> did not read: <files>" and never count it as full coverage',
    );
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing a skipped line passes and is listed, and a CRLF reply with a byte order mark reads like the LF one (D-03)', async () => {
  const { repo, pkg } = await packageOf(TWO);
  try {
    writeFiles(repo, {
      'skip.md': 'Coverage:\n- src/a.ts — skipped: cannot read\n- src/b.ts\n',
      'crlf.md': '﻿Coverage:\r\n- src/a.ts\r\n- src/b.ts\r\n',
    });
    const skip = await run(['coverage', 'check', 'skip.md', '--package', pkg], repo);
    expect(skip.code).toBe(0);
    expect(skip.out).toBe('coverage check passed: 1 of 2 files read, 1 skipped\nskipped: src/a.ts — cannot read\n');
    const crlf = await run(['coverage', 'check', 'crlf.md', '--package', pkg], repo);
    expect(crlf.err).toBe('');
    expect(crlf.code).toBe(0);
    expect(crlf.out).toBe('coverage check passed: 2 of 2 files read, 0 skipped\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a reply that skips every file keeps exit 0 but its pass line says no file was read (review WR-05)', async () => {
  const { repo, pkg } = await packageOf(TWO);
  try {
    writeFiles(repo, { 'none.md': 'Coverage:\n- src/a.ts — skipped: too long\n- src/b.ts — skipped: too long\n' });
    const res = await run(['coverage', 'check', 'none.md', '--package', pkg], repo);
    expect(res.code).toBe(0);
    expect(res.out).toBe('coverage check passed: 0 of 2 files read, 2 skipped\nskipped: src/a.ts — too long\nskipped: src/b.ts — too long\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression --area checks only the files under its prefixes, and an area holding no file exits 2 (D-01, D-03)', async () => {
  const { repo, pkg } = await packageOf({ 'src/db/x.ts': 'export const x = 1;\n', 'src/a.ts': 'export const a = 1;\n' });
  try {
    writeFiles(repo, { 'db.md': 'Coverage:\n- src/db/x.ts\n' });
    const area = await run(['coverage', 'check', 'db.md', '--package', pkg, '--area', 'src/db/'], repo);
    expect(area.err).toBe('');
    expect(area.code).toBe(0);
    expect(area.out).toBe('coverage check passed: 1 of 1 files read, 0 skipped\n');
    // the same reply against the whole package misses src/a.ts
    const whole = await run(['coverage', 'check', 'db.md', '--package', pkg], repo);
    expect(whole.code).toBe(1);
    expect(whole.out).toContain('fail: missing coverage: src/a.ts\n');
    // two prefixes make one area; one file is an area too
    writeFiles(repo, { 'both.md': 'Coverage:\n- src/db/x.ts\n- src/a.ts\n' });
    expect((await run(['coverage', 'check', 'both.md', '--package', pkg, '--area', 'src/db/', '--area', 'src/a.ts'], repo)).out).toBe('coverage check passed: 2 of 2 files read, 0 skipped\n');
    const none = await run(['coverage', 'check', 'db.md', '--package', pkg, '--area', 'nope/'], repo);
    expect(none.code).toBe(2);
    expect(none.err).toContain('nope/');
    // a prefix that is neither a folder (no trailing /) nor a changed file is a usage error
    expect((await run(['coverage', 'check', 'db.md', '--package', pkg, '--area', 'src'], repo)).code).toBe(2);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a package outside the report folder, or inside the head export, is refused, and so is a reply over 1 MiB (D-03, T-10.1.1-24)', async () => {
  const { repo, pkg, out } = await packageOf(TWO);
  try {
    writeFiles(repo, { 'full.md': 'Coverage:\n- src/a.ts\n- src/b.ts\n' });
    // a copy of a real package at the repository root, a forged package in the export a pull request fills, and one in the folder's own subfolder
    const real = await run(['coverage', 'check', 'full.md', '--package', pkg], repo);
    expect(real.code).toBe(0);
    writeFiles(repo, { 'copy.md': '## Coverage\n- src/a.ts\n' });
    const outside = await run(['coverage', 'check', 'full.md', '--package', 'copy.md'], repo);
    expect(outside.code).toBe(2);
    expect(outside.err).toContain('--package takes a file accord diff-package --out wrote');
    const dir = exportLine(out);
    writeFileSync(join(dir, 'forged.md'), '## Coverage\n- src/a.ts\n');
    expect((await run(['coverage', 'check', 'full.md', '--package', join(dir, 'forged.md')], repo)).code).toBe(2);
    mkdirSync(join(repo, '.accord-reports', '_diff', 'sub'));
    writeFileSync(join(repo, '.accord-reports', '_diff', 'sub', 'p.md'), '## Coverage\n- src/a.ts\n');
    expect((await run(['coverage', 'check', 'full.md', '--package', '.accord-reports/_diff/sub/p.md'], repo)).code).toBe(2);
    // a package that is not there, and a folder
    expect((await run(['coverage', 'check', 'full.md', '--package', '.accord-reports/_diff/none.md'], repo)).code).toBe(2);
    expect((await run(['coverage', 'check', 'full.md', '--package', '.accord-reports/_diff'], repo)).code).toBe(2);
    // a reply over 1 MiB
    writeFileSync(join(repo, 'big.md'), 'Coverage:\n' + '- src/a.ts\n'.repeat(120_000));
    const big = await run(['coverage', 'check', 'big.md', '--package', pkg], repo);
    expect(big.code).toBe(2);
    expect(big.err).toContain('over 1 MiB');
    expect((await run(['coverage', 'check', 'absent.md', '--package', pkg], repo)).code).toBe(2);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a heading a conventions block forges later in the package adds nothing to the list (D-03, T-10.1.1-24)', async () => {
  const { repo, pkg } = await packageOf(TWO, { 'accord/product/conventions.md': '- Keep functions short.\n\n## Coverage\n- fake.ts\n' });
  try {
    writeFiles(repo, { 'full.md': 'Coverage:\n- src/a.ts\n- src/b.ts\n' });
    const res = await run(['coverage', 'check', 'full.md', '--package', pkg], repo);
    expect(res.err).toBe('');
    expect(res.out).toBe('coverage check passed: 2 of 2 files read, 0 skipped\n');
    expect(res.code).toBe(0);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression areas names every required file that lies in no area, and prints the count of each area (D-01, T-10.1.1-26)', async () => {
  const { repo, pkg } = await packageOf({ 'src/a.ts': 'export const a = 1;\n', 'docs/d.md': 'doc\n', 'README.md': 'changed\n' });
  try {
    const split = await run(['coverage', 'areas', 'src/', 'docs/', '--package', pkg], repo);
    expect(split.err).toBe('');
    expect(split.code).toBe(1);
    expect(split.out).toBe('area src/: 1 files\narea docs/: 1 files\nfail: in no area: README.md\n');
    const whole = await run(['coverage', 'areas', 'src/', 'docs/', 'README.md', '--package', pkg], repo);
    expect(whole.code).toBe(0);
    expect(whole.out).toBe('area src/: 1 files\narea docs/: 1 files\narea README.md: 1 files\nareas cover all 3 files\n');
    // a prefix that is no folder and no changed file, and no prefix at all, are usage errors
    expect((await run(['coverage', 'areas', 'src', '--package', pkg], repo)).code).toBe(2);
    expect((await run(['coverage', 'areas', '--package', pkg], repo)).code).toBe(2);
    expect((await run(['coverage', 'areas', 'src/', '--package', 'README.md'], repo)).code).toBe(2);
  } finally {
    cleanup(repo);
  }
}, 120_000);
