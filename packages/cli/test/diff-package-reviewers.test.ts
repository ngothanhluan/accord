// `accord diff-package` prints `## Reviewers`, every reviewer to dispatch, and with `--out` names them on stdout with the command for the second package when the security reviewer is one of them. Real git.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const CORE = ['intent', 'failure-paths', 'tests', 'docs', 'design'];
const THIS = 'https://github.com/acme/widget/pull/7';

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
    gitRun(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widget.git');
    gitRun(repo, 'switch', '-q', '-c', 't/x');
    writeFiles(repo, files);
    const head = commitMsg(repo, 'head');
    return { repo, base, head };
  } catch (e) {
    cleanup(repo);
    throw e;
  }
}

/** The lines of `## Reviewers`, or undefined when the package has no such section. */
const reviewers = (pkg: string): string[] | undefined => {
  const at = pkg.indexOf('\n## Reviewers\n');
  if (at < 0) return undefined;
  const rest = pkg.slice(at + '\n## Reviewers\n'.length);
  return rest.slice(0, rest.indexOf('\n## ')).split('\n').filter((l) => l !== '');
};
const namesOf = (pkg: string): string[] => (reviewers(pkg) ?? []).map((l) => l.slice(2, l.indexOf(' — ')));
const lines = (n: number): string => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';

it('risk:regression a change of 40 lines with no security match lists one reviewer per lens, right after the lenses', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': lines(40) });
  try {
    const r = await run(['diff-package', base, head], repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(reviewers(r.out)).toEqual(CORE.map((n) => `- ${n} — this package`));
    const at = r.out.indexOf('\n## Reviewers\n');
    expect(at).toBeGreaterThan(r.out.indexOf('\n## Lenses\n'));
    expect(r.out.slice(r.out.indexOf('\n## Lenses\n') + 1, at)).not.toContain('\n## ');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the integration reviewer joins at 1501 changed lines, not at 1500, judged on the number the title prints', async () => {
  for (const [n, want] of [[1500, CORE], [1501, [...CORE, 'integration']]] as const) {
    const { repo, base, head } = twoCommits({ 'src/a.ts': lines(n) });
    try {
      const r = await run(['diff-package', base, head], repo);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toContain(`\nChanged lines: ${n}\n`);
      expect(namesOf(r.out)).toEqual(want);
    } finally {
      cleanup(repo);
    }
  }
}, 180_000);

it('risk:security a match, a file that cannot be scanned and a security line that does not read each list the security reviewer', async () => {
  const cases: [string, Record<string, string>, Record<string, string>][] = [
    ['a match', { 'src/a.ts': 'export const token = 1;\n' }, {}],
    ['a binary file', { 'run.sh': 'echo\0\n' }, {}],
    ['a pattern that does not read', { 'src/a.ts': 'export const a = 1;\n' }, { 'accord/product/security.md': '## Patterns\n\n- broken: line /(/ — does not compile\n' }],
  ];
  for (const [what, files, onBase] of cases) {
    const { repo, base, head } = twoCommits(files, onBase);
    try {
      const r = await run(['diff-package', base, head], repo);
      expect(r.code, r.err).toBe(0);
      expect(reviewers(r.out)?.at(-1), what).toBe('- security — the second package (--security)');
      const second = await run(['diff-package', base, head, '--security'], repo);
      expect(second.out, what).not.toContain('## Security triggers\n(none: no pattern matched)\n\n');
      expect(reviewers(second.out), what).toBeUndefined();
    } finally {
      cleanup(repo);
    }
  }
}, 180_000);

it('risk:security with --out stdout names the reviewers and the command for the second package, which runs as printed', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const password = 1;\n' });
  try {
    const r = await run(['diff-package', 'main', 't/x', '--pr', THIS, '--out', 'package.md'], repo);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const out = r.out.split('\n').filter((l) => l !== '');
    expect(out.slice(3)).toEqual([
      `reviewers: ${[...CORE, 'security'].join(', ')}`,
      `security package: accord diff-package ${base} ${head} --security --out security-package.md --pr ${THIS}`,
    ]);
    const file = /^file: (.+)$/m.exec(r.out)?.[1] ?? '';
    expect(namesOf(readFileSync(file, 'utf8'))).toEqual([...CORE, 'security']);
    const second = await run(out[4].slice('security package: accord '.length).split(' '), repo);
    expect(second.err).toBe('');
    expect(second.code).toBe(0);
    expect(readFileSync(/^file: (.+)$/m.exec(second.out)?.[1] ?? '', 'utf8')).toContain('## Security triggers');
    expect(second.out).not.toContain('reviewers:');
  } finally {
    cleanup(repo);
  }
}, 180_000);

it('risk:regression with --out and no security match stdout names the reviewers and no second command', async () => {
  const { repo, base, head } = twoCommits({ 'src/a.ts': 'export const a = 1;\n' });
  try {
    const r = await run(['diff-package', base, head, '--out', 'package.md'], repo);
    expect(r.code, r.err).toBe(0);
    expect(r.out.split('\n').filter((l) => l !== '').slice(3)).toEqual([`reviewers: ${CORE.join(', ')}`]);
  } finally {
    cleanup(repo);
  }
}, 120_000);
