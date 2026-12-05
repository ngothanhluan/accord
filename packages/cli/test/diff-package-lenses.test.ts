// Phase 10.1.1 plan 10 (D-01, D-02, D-03, D-05): `accord diff-package` prints the lenses to dispatch and the files every reviewer reply must cover, decided by the CLI
// from git and never by the model.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const fileLine = (out: string): string => /^file: (.+)$/m.exec(out)?.[1] ?? '';

/** A repository with a base commit on main and a head commit on `t/x` that writes `files`. */
function twoCommits(files: Record<string, string>, onBase: Record<string, string> = {}): { repo: string; base: string; head: string } {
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
    return { repo, base, head };
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

it('risk:regression a package lists its coverage files and the five core lenses, coverage first and both before the stat (D-01, D-03)', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n' });
  try {
    const res = await run(['diff-package', base, head, '--out', 'p.md'], repo);
    expect(res.err).toBe('');
    expect(res.code).toBe(0);
    const pkg = readFileSync(fileLine(res.out), 'utf8');
    expect(pkg).toContain('\n## Coverage\n- src/a.ts\n- src/b.ts\n');
    expect(pkg).toContain('\n## Exempt from coverage\n(none)\n');
    const order = ['intent', 'failure-paths', 'tests', 'docs', 'design'].map((n) => pkg.indexOf(`### Lens ${n} (core)\n`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(pkg.indexOf('\n## Coverage\n')).toBeLessThan(pkg.indexOf('\n## Lenses\n'));
    expect(pkg.indexOf('\n## Lenses\n')).toBeLessThan(pkg.indexOf('\n## Stat\n'));
  } finally {
    cleanup(repo);
  }
}, 120_000);
