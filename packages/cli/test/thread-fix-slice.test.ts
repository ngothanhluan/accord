// `accord pr thread-fix` names the slice the claim branch holds as the first slice of THIS repository, not slice 1: a plan whose first slice is built in another repository (`repo: web`) puts its own first slice on the claim
// branch, so the steps it prints (`accord worktree slice <id> <n>`) must name that slice. `gh` is intercepted as in thread-fix.test.ts (a recorded argv array, never a spawn); `git` stays real. The running release is
// mocked as 0.34.0, the cut-off of the verb.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
beforeEach(() => {
  gh.answer = () => '';
});
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LEDGER = 'accord/tickets/T-1/ledger.md';
const LINK = 'https://github.com/o/r/pull/7#discussion_r101';

/** Slice 1 is built in the repository `web`; slice 2 is this repository's first slice, so the claim branch holds it. */
const WEB_FIRST = ['## Slice 1: Web', 'repo: web', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', ''].join('\n');

/** The claim branch t/T-1 holds one code commit; the pull request on it stands at that commit. Returns the repository and a commit that is on no branch of the ticket. */
function webFirst(): { repo: string; elsewhere: string } {
  const repo = claimedRepo('0.34.0', {}, WEB_FIRST);
  dirs.push(repo);
  writeFiles(repo, { [LEDGER]: '# Ledger\n\n## Tasks\n- task 1 done abc1234abc12\n' });
  commitMsg(repo, 'ledger');
  const onClaim = codeCommit(repo, 'one');
  const main = gitRun(repo, 'rev-parse', 'main').trim();
  gitRun(repo, 'switch', '-q', '-c', 'side');
  writeFiles(repo, { 'src/side.ts': 'export const side = 1;\n' });
  const elsewhere = commitMsg(repo, 'feat: a fix made elsewhere');
  gitRun(repo, 'switch', '-q', 't/T-1');
  gh.answer = (args) => (args[0] === 'pr' && args[1] === 'view' ? JSON.stringify({ headRefName: 't/T-1', headRefOid: onClaim, baseRefName: 'main', baseRefOid: main }) : '');
  return { repo, elsewhere };
}

it("risk:regression a plan whose slice 1 is a `repo: web` slice puts slice 2 on the claim branch: the refusal names `accord worktree slice T-1 2`, not slice 1", async () => {
  const { repo, elsewhere } = webFirst();
  const r = await run(['pr', 'thread-fix', 'T-1', '--pr', '7', '--thread', LINK, '--commit', elsewhere], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('thread-fix: refused:');
  expect(r.out).toContain('commit the fix on t/T-1 (accord worktree slice T-1 2, slice 2 being the claim branch)');
  expect(r.out).not.toContain('accord worktree slice T-1 1');
}, 300_000);

it('risk:regression the same checkout on a branch of no slice is refused naming the claim branch as slice 2', async () => {
  const { repo, elsewhere } = webFirst();
  gitRun(repo, 'switch', '-q', 'side');
  const r = await run(['pr', 'thread-fix', 'T-1', '--pr', '7', '--thread', LINK, '--commit', elsewhere], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('slice 2 being the claim branch t/T-1');
}, 300_000);
