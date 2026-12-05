// Phase 10.1.1 plan 10 (D-03, D-04): `accord coverage check <reply> --package <file>` refuses a reviewer reply that skips a file its package requires, the way
// `accord scout check` refuses a scout report; `accord coverage areas` proves an area split leaves no file out.
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const fileLine = (out: string): string => /^file: (.+)$/m.exec(out)?.[1] ?? '';

/** A repository whose head commit on `t/x` writes `files`; the package of base...head is written with `--out p.md` and its path returned. */
async function packageOf(files: Record<string, string>): Promise<{ repo: string; pkg: string }> {
  const repo = makeEmptyRepo();
  try {
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    gitRun(repo, 'config', 'user.name', 'an');
    gitRun(repo, 'config', 'commit.gpgsign', 'false');
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'README.md': 'base\n' });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/x');
    writeFiles(repo, files);
    const head = commitMsg(repo, 'head');
    const made = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(made.code).toBe(0);
    return { repo, pkg: fileLine(made.out) };
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

it('risk:regression a reply that skips a changed file fails the check and names it, a full reply passes (D-03)', async () => {
  const { repo, pkg } = await packageOf({ 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n' });
  try {
    writeFiles(repo, { 'short.md': 'Coverage:\n- src/a.ts\n', 'full.md': 'Coverage:\n- src/a.ts\n- src/b.ts\n' });
    const short = await run(['coverage', 'check', 'short.md', '--package', pkg], repo);
    expect(short.err).toBe('');
    expect(short.code).toBe(1);
    expect(short.out).toContain('fail: missing coverage: src/b.ts\n');
    const full = await run(['coverage', 'check', 'full.md', '--package', pkg], repo);
    expect(full.err).toBe('');
    expect(full.code).toBe(0);
    expect(full.out).toContain('coverage check passed: 2 files\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);
