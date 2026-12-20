// A slice is pointed at the pull request that holds its commits, checked before it is written: `accord pr link <id> --slice <n> <PR>` reads the pull request with `gh pr view`, asks `prHoldsSlice` whether its head
// holds the slice's commits, and only then writes one `- slice <n> pr #<N>` line under `## Slices` of the ledger and commits it alone. `gh` is intercepted as in thread-fix.test.ts (a recorded argv array, never a
// spawn); `git` stays real in temporary sandboxes with a bare origin that plays the forge.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordSliceStart } from '@accord-dev/accord-core';
import { RUNNING } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, SLICES } from './helpers/review-budget.js';

const gh = vi.hoisted(() => ({
  calls: [] as { args: string[]; env: Record<string, string | undefined> }[],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push({ args, env: (opts as { env?: Record<string, string | undefined> }).env ?? {} });
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
});
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LEDGER = 'accord/tickets/T-1/ledger.md';
const VIEW = ['pr', 'view', '12', '--json', 'number,state,headRefOid,headRefName,baseRefName'];

/** What `gh pr view <n>` says: pull request `n` is open with `head` as its tip on `branch`. */
const viewIs = (n: number, head: string, branch = 'slice/T-1/2'): void => {
  gh.answer = (args) => (args[0] === 'pr' && args[1] === 'view' ? JSON.stringify({ number: n, state: 'OPEN', headRefOid: head, headRefName: branch, baseRefName: 't/T-1' }) : new Error('unexpected gh call: ' + args.join(' ')));
};

/** A temporary folder of its own, removed after the test. */
function folder(prefix: string): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

interface Sliced {
  repo: string;
  origin: string;
  /** Slice 1's tip: where slice 2 starts, and what its start line records. */
  start: string;
  /** Slice 2's tip. */
  head: string;
}

/**
 * Two slices of T-1: slice 1 on the claim branch `t/T-1` holds one code commit, `slice/T-1/2` is cut at its tip, carries the committed start line and one commit of its own. A bare origin holds the claim branch and
 * slice 2; the checkout is left on slice 2.
 */
function sliced(): Sliced {
  const repo = claimedRepo(RUNNING, {}, SLICES);
  dirs.push(repo);
  const origin = folder('accord-link-origin-');
  gitRun(origin, 'init', '--bare', '-q', '-b', 'main');
  gitRun(repo, 'remote', 'add', 'origin', origin);
  gitRun(repo, 'push', '-q', 'origin', 'main', 't/T-1');
  const start = codeCommit(repo, 'one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { [LEDGER]: recordSliceStart(undefined, 2, start) as string });
  commitMsg(repo, 'accord: T-1 slice 2 start');
  const head = codeCommit(repo, 'two');
  gitRun(repo, 'push', '-q', 'origin', 't/T-1', 'slice/T-1/2');
  return { repo, origin, start, head };
}

const link = (repo: string, pr = '12', slice = '2') => run(['pr', 'link', 'T-1', '--slice', slice, pr], repo);
const read = (repo: string): string => readFileSync(join(repo, LEDGER), 'utf8');

it('risk:regression a slice is linked to the pull request whose head holds its commits: one ledger line, committed alone, the next step printed, nothing pushed', async () => {
  const { repo, origin, head } = sliced();
  viewIs(12, head);
  const pushed = gitRun(origin, 'for-each-ref', '--format=%(refname) %(objectname)').trim();
  const r = await link(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('linked: slice 2 of T-1 -> #12\n');
  expect(r.out).toContain('next: push this commit (accord worktree push T-1)\n');
  expect(read(repo)).toContain('## Slices\n');
  expect(read(repo)).toContain('- slice 2 pr #12\n');
  // the commit holds the ledger and nothing else
  expect(gitRun(repo, 'log', '-1', '--format=%s', 'HEAD').trim()).toBe('accord: T-1 slice 2 pr #12');
  expect(gitRun(repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim().split('\n')).toEqual([LEDGER]);
  // origin is as it was: the command never pushes
  expect(gitRun(origin, 'for-each-ref', '--format=%(refname) %(objectname)').trim()).toBe(pushed);
}, 300_000);

it('risk:regression `#12` is read as 12, and the only gh call is `pr view 12` with the five fields', async () => {
  const { repo, head } = sliced();
  viewIs(12, head);
  const r = await link(repo, '#12');
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('linked: slice 2 of T-1 -> #12\n');
  expect(gh.calls.map((c) => c.args)).toEqual([VIEW]);
}, 300_000);

it("risk:regression a pull request head that is not in this clone is fetched from refs/pull/<n>/head of origin, then checked", async () => {
  const { repo, origin, head } = sliced();
  // a teammate pushed one more commit to the pull request: its head is on origin only
  const other = folder('accord-link-other-');
  gitRun(other, 'clone', '-q', origin, 'c');
  const clone = join(other, 'c');
  for (const [k, v] of [['user.email', 'fixture@example.invalid'], ['user.name', 'fixture'], ['commit.gpgsign', 'false']]) gitRun(clone, 'config', k, v);
  gitRun(clone, 'switch', '-q', '-c', 'work', 'origin/slice/T-1/2');
  writeFiles(clone, { 'src/more.ts': 'export const more = 1;\n' });
  const ahead = commitMsg(clone, 'teammate commit');
  gitRun(clone, 'push', '-q', 'origin', 'HEAD:refs/pull/12/head');
  expect(ahead).not.toBe(head);
  expect(() => gitRun(repo, 'cat-file', '-e', `${ahead}^{commit}`)).toThrow();
  viewIs(12, ahead);
  const r = await link(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(read(repo)).toContain('- slice 2 pr #12\n');
  expect(gitRun(repo, 'rev-parse', 'refs/accord/pull/12').trim()).toBe(ahead);
}, 300_000);
