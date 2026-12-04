// Phase 9 D-10, 9-ac-6 and Rulings R9 to R11: a done ticket's scout recall and the kinds of files it missed are computed from git, from its saved `scout.md` and the diff of its own pull requests; nothing is written.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { ticketScore, ticketTruthAt } from '../src/load/scout-truth.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** main holds the config, four source files and a test; the repository is on main. */
function base(): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n', 'src/gone.ts': 'export const g = 1;\n', 'test/a.test.ts': 'a\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  return repo;
}

/** The ticket's own branch: the saved scout.md first, then the work (a changed source, a changed test, a created file, the verification record, `extra`, and the files in `drop` deleted); the repository ends on main. */
function ticketBranch(repo: string, branch: string, id: string, scout: string, extra: Record<string, string> = {}, drop: string[] = []): void {
  gitRun(repo, 'switch', '-q', '-c', branch);
  writeFiles(repo, { [`accord/tickets/${id}/scout.md`]: scout });
  commitMsg(repo, `scout: ${id}`);
  workCommit(repo, id, extra, drop);
  gitRun(repo, 'switch', '-q', 'main');
}

/** One commit of the ticket's work on the current branch. */
function workCommit(repo: string, id: string, extra: Record<string, string>, drop: string[]): void {
  writeFiles(repo, { 'src/a.ts': 'export const a = 2;\n', 'test/a.test.ts': 'b\n', 'src/new.ts': 'export const n = 1;\n', [`accord/tickets/${id}/verification.md`]: 'ok\n', ...extra });
  for (const path of drop) rmSync(join(repo, ...path.split('/')));
  commitMsg(repo, `work: ${id}`);
}

const SCOUT = '## Files\n- `src/a.ts`\n\n## Facts\n- the export sits at src/a.ts:1\n';
const merge = (repo: string, branch: string, id: string): string => mergeMsg(repo, branch, `Merge branch '${branch}'\n\nthe work of ${id}`);

it('risk:calculation a merged ticket that missed its test scores recall 0.5 and the missed kind test, and a created file does not count (9-ac-6, D-10)', () => {
  const repo = base();
  ticketBranch(repo, 't/T-1', 'T-1', SCOUT);
  mergeMsg(repo, 't/T-1', 'Merge pull request #1 from t/T-1');

  const score = ticketScore(repo, { ref: 'main', id: 'T-1', rendered: [] });
  expect(score).toBeDefined();
  expect(score?.truth).toEqual(['src/a.ts', 'test/a.test.ts']);
  expect(score?.recall).toBe(0.5);
  expect(score?.missed).toEqual([{ path: 'test/a.test.ts', kind: 'test' }]);
  expect(score?.named).toEqual(['src/a.ts']);
  // src/new.ts was created by the diff: it is in neither list
  expect(score?.truth).not.toContain('src/new.ts');
  expect(score?.missed.map((m) => m.path)).not.toContain('src/new.ts');
});

it('risk:complex-branching the same branch squashed into one commit gives the same truth as its merge, deleted files included (9-ac-6, D-10)', () => {
  const merged = base();
  ticketBranch(merged, 't/T-1', 'T-1', SCOUT, {}, ['src/gone.ts']);
  merge(merged, 't/T-1', 'T-1');
  const squashed = base();
  ticketBranch(squashed, 't/T-1', 'T-1', SCOUT, {}, ['src/gone.ts']);
  gitRun(squashed, 'merge', '--squash', '-q', 't/T-1');
  commitMsg(squashed, 'T-1: the work (#1)');

  const a = ticketScore(merged, { ref: 'main', id: 'T-1', rendered: [] });
  const b = ticketScore(squashed, { ref: 'main', id: 'T-1', rendered: [] });
  expect(a?.truth).toEqual(['src/a.ts', 'src/gone.ts', 'test/a.test.ts']);
  expect(b?.truth).toEqual(a?.truth);
  expect(b?.missed).toEqual([
    { path: 'src/gone.ts', kind: 'other' },
    { path: 'test/a.test.ts', kind: 'test' },
  ]);
});

it('risk:complex-branching a ticket merged in two pull requests gives the union of both diffs (9-ac-6, D-10)', () => {
  const repo = base();
  ticketBranch(repo, 't/T-1', 'T-1', SCOUT);
  merge(repo, 't/T-1', 'T-1');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/b.ts': 'export const b = 2;\n', 'accord/tickets/T-1/slice-2.md': 'second slice\n' });
  commitMsg(repo, 'slice 2');
  gitRun(repo, 'switch', '-q', 'main');
  merge(repo, 'slice/T-1/2', 'T-1');

  const score = ticketScore(repo, { ref: 'main', id: 'T-1', rendered: [] });
  expect(score?.truth).toEqual(['src/a.ts', 'src/b.ts', 'test/a.test.ts']);
  expect(score?.missed.map((m) => m.path)).toEqual(['src/b.ts', 'test/a.test.ts']);
});

it('risk:complex-branching a backlog commit that only adds the ticket file and another ticket\'s merge add nothing to the truth, and the ticket\'s own file is dropped (9-ac-6, D-10)', () => {
  const repo = base();
  writeFiles(repo, { 'accord/tickets/T-1.md': 'draft\n' });
  commitMsg(repo, 'backlog: queue T-1');
  ticketBranch(repo, 't/T-1', 'T-1', SCOUT, { 'accord/tickets/T-1.md': 'claimed\n' });
  merge(repo, 't/T-1', 'T-1');
  ticketBranch(repo, 't/T-2', 'T-2', '## Files\n- `src/b.ts`\n', { 'src/b.ts': 'export const b = 3;\n' });
  merge(repo, 't/T-2', 'T-2');

  const one = ticketScore(repo, { ref: 'main', id: 'T-1', rendered: [] });
  expect(one?.truth).toEqual(['src/a.ts', 'test/a.test.ts']);
  const two = ticketScore(repo, { ref: 'main', id: 'T-2', rendered: [] });
  expect(two?.truth).toContain('src/b.ts');
  expect(two?.named).toEqual(['src/b.ts']);
});

it('risk:regression a later bulk commit that edits files in many ticket folders and adds none to this one adds nothing to the truth or the recall (PR #84: 237 files; 9-ac-6, D-09, D-10)', () => {
  const repo = base();
  const bulk: Record<string, string> = {};
  for (let i = 0; i < 40; i += 1) bulk[`src/old${i}.ts`] = `export const o${i} = 1;\n`;
  writeFiles(repo, { ...bulk, 'accord/tickets/T-2/scout.md': 'two\n', 'accord/tickets/T-3/scout.md': 'three\n' });
  commitMsg(repo, 'more source');
  ticketBranch(repo, 't/T-1', 'T-1', SCOUT);
  merge(repo, 't/T-1', 'T-1');
  // the repository-wide edit: every old file, both other tickets' records and this ticket's verification.md change; no file is added under accord/tickets/T-1/
  const edited: Record<string, string> = { 'accord/tickets/T-2/scout.md': 'two, edited\n', 'accord/tickets/T-3/scout.md': 'three, edited\n', 'accord/tickets/T-1/verification.md': 'ok, in English\n' };
  for (let i = 0; i < 40; i += 1) edited[`src/old${i}.ts`] = `export const o${i} = 2;\n`;
  writeFiles(repo, edited);
  commitMsg(repo, 'docs: English only');

  const score = ticketScore(repo, { ref: 'main', id: 'T-1', rendered: [] });
  expect(score?.truth).toEqual(['src/a.ts', 'test/a.test.ts']);
  expect(score?.recall).toBe(0.5);
  expect(score?.missed).toEqual([{ path: 'test/a.test.ts', kind: 'test' }]);
  expect(ticketTruthAt(repo, 'main', 'T-1')?.truth).toEqual(['src/a.ts', 'test/a.test.ts']);
});

it('risk:regression a file created on main after the scout commit and changed by the branch after it merged main in is left out, which is how a finder with no tracked filter counts more than truthOf (ST-LN-30: 16 against 14) (9-ac-6, D-10)', async () => {
  const repo = base();
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'accord/tickets/T-1/scout.md': SCOUT });
  commitMsg(repo, 'scout: T-1');
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, { 'src/late.ts': 'export const l = 1;\n' });
  commitMsg(repo, 'late: a file another ticket created');
  gitRun(repo, 'switch', '-q', 't/T-1');
  mergeMsg(repo, 'main', "Merge branch 'main' into t/T-1");
  workCommit(repo, 'T-1', { 'src/late.ts': 'export const l = 2;\n' }, []);
  gitRun(repo, 'switch', '-q', 'main');
  mergeMsg(repo, 't/T-1', "Merge branch 't/T-1'");

  // the unfiltered first-parent diff of the merge names the late file; the truth does not
  const raw = gitRun(repo, 'diff', '--name-only', '--no-renames', '--diff-filter=MD', 'main^1', 'main').split('\n');
  expect(raw).toContain('src/late.ts');
  const found = ticketTruthAt(repo, 'main', 'T-1');
  expect(found?.truth).toEqual(['src/a.ts', 'test/a.test.ts']);

  // truthOf, scored at the scout commit, lists the same files
  const { truthOf } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as { truthOf: (repo: string, ticket: string, base: string) => string[] | null };
  expect(truthOf(repo, 'T-1', found?.scoutCommit as string)).toEqual(found?.truth);
});

it('risk:regression on a squash merge truthOf finds no merge named after the ticket and ticketTruthAt still returns the list (9-ac-6, D-10)', async () => {
  const repo = base();
  ticketBranch(repo, 't/T-1', 'T-1', SCOUT);
  gitRun(repo, 'merge', '--squash', '-q', 't/T-1');
  commitMsg(repo, 'T-1: the work (#1)');
  const { truthOf } = (await import(new URL('../../../scripts/benchmark.mjs', import.meta.url).href)) as { truthOf: (repo: string, ticket: string, base: string) => string[] | null };
  const found = ticketTruthAt(repo, 'main', 'T-1');
  expect(truthOf(repo, 'T-1', found?.scoutCommit as string)).toBeNull();
  expect(found?.truth).toEqual(['src/a.ts', 'test/a.test.ts']);
});

it('risk:complex-branching a ticket with no commit touching its folder, or with no saved scout.md, or a bad id or ref, scores undefined (9-ac-6, D-10)', () => {
  const repo = base();
  ticketBranch(repo, 't/T-3', 'T-3', SCOUT);
  // a ticket whose branch saved no scout.md: rebuild T-3's folder content as verification only
  gitRun(repo, 'switch', '-q', '-c', 't/T-4');
  writeFiles(repo, { 'accord/tickets/T-4/verification.md': 'ok\n', 'src/b.ts': 'export const b = 9;\n' });
  commitMsg(repo, 'work: T-4');
  gitRun(repo, 'switch', '-q', 'main');
  merge(repo, 't/T-3', 'T-3');
  merge(repo, 't/T-4', 'T-4');

  expect(ticketScore(repo, { ref: 'main', id: 'T-3', rendered: [] })).toBeDefined();
  expect(ticketScore(repo, { ref: 'main', id: 'T-9', rendered: [] })).toBeUndefined();
  expect(ticketScore(repo, { ref: 'main', id: 'T-4', rendered: [] })).toBeUndefined();
  expect(ticketScore(repo, { ref: 'main', id: '../T-3', rendered: [] })).toBeUndefined();
  expect(ticketScore(repo, { ref: 'refs/heads/nope', id: 'T-3', rendered: [] })).toBeUndefined();
  expect(ticketScore(repo, { ref: '--all', id: 'T-3', rendered: [] })).toBeUndefined();
});

it('risk:complex-branching a ## Files row of another repository is reported in otherRows and only this repository\'s rows are scored (9-ac-6, D-10)', () => {
  const repo = base();
  ticketBranch(repo, 't/T-1', 'T-1', '## Files\n- `src/a.ts`\n- `tools:src/X.cs`\n');
  merge(repo, 't/T-1', 'T-1');
  const score = ticketScore(repo, { ref: 'main', id: 'T-1', rendered: [] });
  expect(score?.otherRows).toBe(1);
  expect(score?.recall).toBe(0.5);
  expect(score?.missed).toEqual([{ path: 'test/a.test.ts', kind: 'test' }]);
});

it('risk:data-loss computing a score writes nothing to the repository and leaves no ref or file behind (9-ac-6, D-10)', () => {
  const repo = base();
  ticketBranch(repo, 't/T-1', 'T-1', SCOUT);
  merge(repo, 't/T-1', 'T-1');
  const before = { status: gitRun(repo, 'status', '--porcelain'), head: gitRun(repo, 'rev-parse', 'HEAD'), refs: gitRun(repo, 'for-each-ref') };
  ticketScore(repo, { ref: 'main', id: 'T-1', rendered: [] });
  expect({ status: gitRun(repo, 'status', '--porcelain'), head: gitRun(repo, 'rev-parse', 'HEAD'), refs: gitRun(repo, 'for-each-ref') }).toEqual(before);
});

it('risk:calculation a done ticket whose own commits only created files has an empty truth and is not scored: no recall of 1 for a list that measured nothing (WR-06, 9-ac-6, 9-ac-7, D-10, D-13)', () => {
  const repo = base();
  gitRun(repo, 'switch', '-q', '-c', 't/T-5');
  writeFiles(repo, { 'accord/tickets/T-5/scout.md': SCOUT });
  commitMsg(repo, 'scout: T-5');
  writeFiles(repo, { 'src/created.ts': 'export const c = 1;\n', 'accord/tickets/T-5/verification.md': 'ok\n' });
  commitMsg(repo, 'work: T-5');
  gitRun(repo, 'switch', '-q', 'main');
  merge(repo, 't/T-5', 'T-5');

  expect(ticketTruthAt(repo, 'main', 'T-5')?.truth).toEqual([]);
  expect(ticketScore(repo, { ref: 'main', id: 'T-5', rendered: [] })).toBeUndefined();
});
