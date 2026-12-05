// Phase 10.1.1 plan 09 (D-20): `accord config areas` lists accord's built-in review lenses, the five pull request lenses and the repository's own lens files (read at the default branch), and says how to add one.
// Real git in temporary sandboxes; nothing here writes.
import { rmSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { BUILT_IN_LENS_NAMES, PR_LENS_IDS } from '@accord-dev/accord-core';
import { CONFIG } from '../../../test/helpers/lane.js';
import { commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) rmSync(repos.pop() as string, { recursive: true, force: true });
});

/** A repository whose `main` holds the config and the given lens files (name to full text); the checkout is on main. */
function sandbox(lenses: Record<string, string> = {}, extra: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  writeFiles(repo, {
    'accord/config.yml': CONFIG,
    ...Object.fromEntries(Object.entries(lenses).map(([name, text]) => [`accord/lenses/${name}.md`, text])),
    ...extra,
  });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  return repo;
}

const ARCH = '---\npaths:\n  - src/domain/\non_finding: warn\n---\n- Domain code imports nothing from infrastructure\n';
const BUILT_IN = `lenses: built in - ${BUILT_IN_LENS_NAMES.join(', ')} (accord's own review lenses; a team lens may not take these names)`;
const PULL_REQUEST = `lenses: pull request reviews (/accord-review-pr) - ${PR_LENS_IDS.join(', ')} and the team lenses whose paths match`;
const ADD =
  'lenses: to add one, write accord/lenses/<name>.md: paths and on_finding in its frontmatter, then one check per list item; the review package prints it for every round whose changes its paths match';

it('risk:regression config areas prints the built-in lenses, the pull request lenses and each team lens file with its paths and on_finding (D-20)', async () => {
  const repo = sandbox({ arch: ARCH });
  const before = gitRun(repo, 'status', '--porcelain');
  const out = await run(['config', 'areas'], repo);
  expect([out.code, out.err]).toEqual([0, '']);
  const lines = out.out.split('\n');
  expect(lines).toContain(BUILT_IN);
  expect(lines).toContain(PULL_REQUEST);
  expect(lines).toContain('lens: arch - paths: src/domain/; on_finding: warn');
  expect(lines).toContain(ADD);
  // the lenses block follows the last area row
  const lastArea = lines.map((l, i) => (l.startsWith('  ') || l.startsWith('area: ') ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  expect(lines.indexOf(BUILT_IN)).toBeGreaterThan(lastArea);
  // it writes nothing
  expect(gitRun(repo, 'status', '--porcelain')).toBe(before);
});

it('risk:regression config areas --json carries a lenses object beside areas (D-20)', async () => {
  const repo = sandbox({ arch: ARCH });
  const out = await run(['config', 'areas', '--json'], repo);
  expect([out.code, out.err]).toEqual([0, '']);
  const json = JSON.parse(out.out) as { areas: unknown[]; lenses: { builtIn: string[]; pullRequest: string[]; team: unknown[]; add: string; error?: string } };
  expect(Object.keys(json)).toEqual(['areas', 'lenses']);
  expect(json.lenses.builtIn).toEqual([...BUILT_IN_LENS_NAMES]);
  expect(json.lenses.pullRequest).toEqual([...PR_LENS_IDS]);
  expect(json.lenses.team[0]).toEqual({ name: 'arch', paths: ['src/domain/'], onFinding: 'warn', problems: 0 });
  expect(json.lenses.team).toHaveLength(1);
  expect(json.lenses.add).toContain('accord/lenses/<name>.md');
  expect(json.lenses.error).toBeUndefined();
});

it('risk:regression a repository with no lens folder prints one line saying there are no team lens files (D-20)', async () => {
  const repo = sandbox();
  const out = await run(['config', 'areas'], repo);
  const lines = out.out.split('\n');
  expect(lines).toContain('lenses: no team lens files');
  expect(lines.filter((l) => l.startsWith('lens: '))).toEqual([]);
  expect(lines).toContain(ADD);
  const json = JSON.parse((await run(['config', 'areas', '--json'], repo)).out) as { lenses: { team: unknown[] } };
  expect(json.lenses.team).toEqual([]);
});

it('risk:regression a lens with no paths runs on every lane M ticket and a named area other than review prints no lenses block (D-20)', async () => {
  const repo = sandbox({ everyone: '---\non_finding: block\n---\n- Every public function has a doc comment\n' });
  const all = await run(['config', 'areas'], repo);
  expect(all.out.split('\n')).toContain('lens: everyone - paths: every lane M ticket; on_finding: block');
  const review = await run(['config', 'areas', 'review'], repo);
  expect(review.out).toContain(BUILT_IN);
  const tests = await run(['config', 'areas', 'tests'], repo);
  expect(tests.code).toBe(0);
  expect(tests.out).not.toContain('lens');
  const json = JSON.parse((await run(['config', 'areas', 'tests', '--json'], repo)).out) as object;
  expect(Object.keys(json)).toEqual(['areas']);
});

it('risk:regression a lens file named smell lists with its problem count and a lens file that has problems says to run accord lint (D-20)', async () => {
  const repo = sandbox({ smell: '---\non_finding: block\n---\n- A team smell check\n' });
  const out = await run(['config', 'areas'], repo);
  const line = out.out.split('\n').find((l) => l.startsWith('lens: smell - '));
  expect(line).toMatch(/; \d+ problems?: run accord lint$/);
  const json = JSON.parse((await run(['config', 'areas', '--json'], repo)).out) as { lenses: { team: { name: string; problems: number }[] } };
  expect(json.lenses.team[0].name).toBe('smell');
  expect(json.lenses.team[0].problems).toBeGreaterThan(0);
});

it('risk:security a lens file whose paths hold a bidi control character prints it through shown (D-20)', async () => {
  const repo = sandbox({ weird: '---\npaths:\n  - "src/\\u202Edomain/"\n---\n- Check it\n' });
  const out = await run(['config', 'areas'], repo);
  const line = out.out.split('\n').find((l) => l.startsWith('lens: weird - '));
  expect(line).toBe('lens: weird - paths: src/<U+202E>domain/; on_finding: ask');
  expect(out.out).not.toContain(String.fromCodePoint(0x202e));
  const json = JSON.parse((await run(['config', 'areas', '--json'], repo)).out) as { lenses: { team: { paths: string[] }[] } };
  expect(json.lenses.team[0].paths).toEqual(['src/<U+202E>domain/']);
});

it('risk:regression a lens read that fails prints one line saying so, the areas still print and the exit code is 0 (D-20)', async () => {
  const repo = sandbox({ arch: ARCH });
  // a listed lens whose blob is gone: the tree lists it, git cannot read it
  const oid = gitRun(repo, 'rev-parse', 'main:accord/lenses/arch.md').trim();
  rmSync(`${repo}/.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`, { force: true });
  const out = await run(['config', 'areas'], repo);
  expect(out.code).toBe(0);
  const lines = out.out.split('\n');
  expect(lines.some((l) => l.startsWith('area: '))).toBe(true);
  const cannot = lines.filter((l) => l.startsWith('lenses: cannot read the team lenses at the default branch: '));
  expect(cannot).toHaveLength(1);
  expect(lines.filter((l) => l.startsWith('lens: '))).toEqual([]);
  const json = JSON.parse((await run(['config', 'areas', '--json'], repo)).out) as { areas: unknown[]; lenses: { error?: string; team: unknown[] } };
  expect(json.areas.length).toBeGreaterThan(0);
  expect(json.lenses.error).toBeDefined();
});
