// GitHub #523 (item 2): `accord pr thread-fix` records a review thread's fixed answer in the ticket's ledger only when the fix commit is on the branch of the pull request that carries the thread. `gh` is intercepted as in
// pr-wait-closing.test.ts (a recorded argv array, never a spawn); `git` stays real in temporary sandboxes. The running release is mocked as 0.34.0, the cut-off of the verb.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, SLICES } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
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
const HEADING = '## Thread answers';

/** `gh pr view <n> --json headRefName` answers with `head` as the pull request's head branch. */
const headIs = (head: string): void => {
  gh.answer = (args) => (args[0] === 'pr' && args[1] === 'view' ? JSON.stringify({ headRefName: head }) : '');
};

const read = (repo: string): string => readFileSync(join(repo, LEDGER), 'utf8');
const sha12 = (sha: string): string => sha.slice(0, 12);

/**
 * Two slices of T-1 as in slice-touched.test.ts: slice 1 on the claim branch t/T-1 holds one code commit; `slice/T-1/2` is cut at its tip. Returns the repository with the checkout on `onBranch`, a commit made only on
 * slice 2 (`onTwo`), the claim branch's tip (`onOne`), and a ledger already committed on slice 1.
 */
function twoSlices(onBranch: string, pin = '0.34.0'): { repo: string; onOne: string; onTwo: string } {
  const repo = claimedRepo(pin, {}, SLICES);
  dirs.push(repo);
  writeFiles(repo, { [LEDGER]: '# Ledger\n\n## Tasks\n- task 1 done abc1234abc12\n' });
  commitMsg(repo, 'ledger');
  const onOne = codeCommit(repo, 'one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  const onTwo = commitMsg(repo, 'feat: slice two');
  gitRun(repo, 'switch', '-q', onBranch);
  return { repo, onOne, onTwo };
}

const fix = (repo: string, commit: string, more: string[] = []) => run(['pr', 'thread-fix', 'T-1', '--pr', '7', '--thread', 'discussion_r101', '--commit', commit, ...more], repo);

it('risk:regression a fix commit that sits only on slice 2 is refused for a pull request on slice 1: the steps are named, exit 1, and the ledger is byte for byte as it was (#523 item 2)', async () => {
  const { repo, onTwo } = twoSlices('t/T-1');
  headIs('t/T-1');
  const before = read(repo);
  const r = await fix(repo, onTwo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('thread-fix: refused:');
  expect(r.out).toContain(`${sha12(onTwo)} is not on t/T-1, the branch of pull request #7`);
  expect(r.out).toContain('accord worktree slice T-1 1');
  expect(r.out).toContain('nothing was recorded');
  expect(read(repo)).toBe(before);
  expect(gh.calls).toEqual([['pr', 'view', '7', '--json', 'headRefName']]);
}, 300_000);

it('risk:regression a fix commit on the pull request\'s branch is recorded as one line under `## Thread answers` and printed back (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1');
  const r = await fix(repo, onOne);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`thread-fix: recorded #7 discussion_r101: fixed in ${sha12(onOne)} on t/T-1`);
  expect(r.out).toContain(`wrote ${LEDGER}`);
  const text = read(repo);
  expect(text).toContain(`${HEADING}\n- thread #7 discussion_r101: fixed in ${sha12(onOne)} on t/T-1\n`);
  // the earlier lines of the ledger stay
  expect(text.startsWith('# Ledger\n\n## Tasks\n- task 1 done abc1234abc12\n')).toBe(true);
}, 300_000);
