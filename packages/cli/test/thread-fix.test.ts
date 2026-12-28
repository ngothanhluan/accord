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

/** What the sandbox's pull requests stand on: the default branch's tip, slice 1's tip and the commit a reviewer's comment is anchored to (the default branch's tip unless a test says otherwise). */
const world = { main: '', one: '', commented: '' };

/**
 * `gh pr view <n> --json headRefName,headRefOid,baseRefOid with `head` as the pull request's head branch and `oid` as the commit GitHub holds at its tip; the base is the default branch for slice 1's pull request and
 * slice 1's tip for slice 2's. `gh api` answers with the commit the comment was made on.
 */
const headIs = (head: string, oid: string): void => {
  gh.answer = (args) => {
    if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ headRefName: head, headRefOid: oid, baseRefName: head === 'slice/T-1/2' ? 't/T-1' : 'main', baseRefOid: head === 'slice/T-1/2' ? world.one : world.main });
    // GitHub moves a review comment's commit_id to the newest pushed commit while its lines are unchanged; original_commit_id stays on the commit it was made on
    if (args[0] === 'api') return JSON.stringify({ commit_id: oid, original_commit_id: world.commented });
    return '';
  };
};
const VIEW = ['pr', 'view', '7', '--json', 'headRefName,headRefOid,baseRefName,baseRefOid'];
const LINK = 'https://github.com/o/r/pull/7#discussion_r101';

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
  world.main = gitRun(repo, 'rev-parse', 'main').trim();
  world.one = onOne;
  world.commented = world.main;
  return { repo, onOne, onTwo };
}

const fix = (repo: string, commit: string, more: string[] = []) => run(['pr', 'thread-fix', 'T-1', '--pr', '7', '--thread', LINK, '--commit', commit, ...more], repo);

it('risk:regression a fix commit that sits only on slice 2 is refused for a pull request on slice 1: the steps are named, exit 1, and the ledger is byte for byte as it was (#523 item 2)', async () => {
  const { repo, onOne, onTwo } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  const before = read(repo);
  const r = await fix(repo, onTwo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('thread-fix: refused:');
  expect(r.out).toContain(`${sha12(onTwo)} is not on t/T-1, the branch of pull request #7`);
  expect(r.out).toContain('accord worktree slice T-1 1');
  expect(r.out).toContain('nothing was recorded');
  expect(read(repo)).toBe(before);
  expect(gh.calls).toEqual([VIEW]);
}, 300_000);

it('risk:regression a fix commit on the pull request\'s branch is recorded as one line under `## Thread answers` and printed back (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  const r = await fix(repo, onOne);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`thread-fix: recorded #7 discussion_r101: fixed in ${sha12(onOne)} on t/T-1`);
  expect(r.out).toContain(`wrote ${LEDGER}`);
  const text = read(repo);
  expect(text).toContain(`${HEADING}\n- thread #7 discussion_r101: fixed in ${sha12(onOne)} on t/T-1\n`);
  // the earlier lines of the ledger stay
  expect(text.startsWith('# Ledger\n\n## Tasks\n- task 1 done abc1234abc12\n')).toBe(true);
}, 300_000);

it("risk:regression a pull request on slice 2 with the checkout on slice 2 records slice 2's own commit, naming slice/T-1/2 (#523 item 2)", async () => {
  const { repo, onTwo } = twoSlices('slice/T-1/2');
  headIs('slice/T-1/2', onTwo);
  const r = await fix(repo, onTwo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`thread-fix: recorded #7 discussion_r101: fixed in ${sha12(onTwo)} on slice/T-1/2`);
  expect(read(repo)).toContain(`- thread #7 discussion_r101: fixed in ${sha12(onTwo)} on slice/T-1/2\n`);
}, 300_000);

it("risk:fail-open a commit of slice 1, which is already on slice 2's base branch, is refused on slice 2's pull request, and so is the commit the comment was made on (#523 item 2)", async () => {
  const { repo, onOne, onTwo } = twoSlices('slice/T-1/2');
  headIs('slice/T-1/2', onTwo);
  const before = read(repo);
  const stacked = await fix(repo, onOne);
  expect(stacked.code, stacked.out + stacked.err).toBe(1);
  expect(stacked.out).toContain('thread-fix: refused:');
  expect(stacked.out).toContain('already on t/T-1');
  // the reviewer commented on slice 2's own first commit: that commit is what the thread is about, not its fix
  world.commented = onTwo;
  const commented = await fix(repo, onTwo);
  expect(commented.code, commented.out + commented.err).toBe(1);
  expect(commented.out).toContain('the commit the comment was made on');
  expect(read(repo)).toBe(before);
  // a commit made after the commented one is the fix
  const later = (writeFiles(repo, { 'src/two.ts': 'export const two = 3;\n' }), commitMsg(repo, 'fix: slice two'));
  headIs('slice/T-1/2', later);
  const fixed = await fix(repo, later);
  expect(fixed.code, fixed.out + fixed.err).toBe(0);
}, 300_000);

it('risk:regression a pull request whose branch is only on origin here is read through the commit GitHub holds at its tip (#523 item 2)', async () => {
  const { repo, onTwo } = twoSlices('t/T-1');
  gitRun(repo, 'update-ref', 'refs/remotes/origin/slice/T-1/2', onTwo);
  gitRun(repo, 'branch', '-D', 'slice/T-1/2');
  headIs('slice/T-1/2', onTwo);
  const r = await fix(repo, onTwo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`thread-fix: recorded #7 discussion_r101: fixed in ${sha12(onTwo)} on slice/T-1/2`);
}, 300_000);

it('risk:regression a second identical run prints `already recorded` and leaves the ledger byte for byte as it was; another commit for the thread adds a second line (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  expect((await fix(repo, onOne)).code).toBe(0);
  const once = read(repo);
  const again = await fix(repo, onOne);
  expect(again.code, again.out + again.err).toBe(0);
  expect(again.out).toContain(`thread-fix: already recorded #7 discussion_r101: fixed in ${sha12(onOne)} on t/T-1`);
  expect(again.out).not.toContain('wrote ');
  expect(read(repo)).toBe(once);
  const second = codeCommit(repo, 'two');
  headIs('t/T-1', second);
  expect((await fix(repo, second)).code).toBe(0);
  expect(read(repo).split('\n').filter((l) => l.startsWith('- thread #7 discussion_r101'))).toHaveLength(2);
}, 300_000);

it('risk:security a pull request whose head is another ticket\'s branch, or any branch the ticket does not hold, exits 2 and writes nothing (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  const before = read(repo);
  for (const head of ['t/T-9', 'slice/T-1/3', 'slice/T-9/2', 'main', '--upload-pack=x']) {
    headIs(head, onOne);
    const r = await fix(repo, onOne);
    expect(r.code, head + r.out + r.err).toBe(2);
    expect(r.out + r.err, head).not.toContain('recorded');
  }
  expect(read(repo)).toBe(before);
}, 300_000);

it('risk:security a bad sha, a sha git does not know, a bad number, a bad ref and a link of another pull request exit 2 with one line and call no gh (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  const before = read(repo);
  const cases: string[][] = [
    ['--pr', '7', '--thread', 'discussion_r101', '--commit', 'zzz'],
    ['--pr', '7', '--thread', 'discussion_r101', '--commit', 'deadbeef'.repeat(5)],
    ['--pr', '07', '--thread', 'discussion_r101', '--commit', onOne],
    ['--pr', 'x', '--thread', 'discussion_r101', '--commit', onOne],
    ['--pr', '7', '--thread', 'foo', '--commit', onOne],
    ['--pr', '7', '--thread', 'discussion_r101', '--commit', onOne],
    ['--pr', '7', '--thread', 'discussion_r0', '--commit', onOne],
    ['--pr', '7', '--thread', 'https://github.com/o/r/pull/8#discussion_r101', '--commit', onOne],
    ['--pr', '7', '--thread', 'https://github.com/o/r/pull/7#foo', '--commit', onOne],
    ['--pr', '7', '--thread', 'https://example.com/o/r/pull/7#discussion_r101', '--commit', onOne],
    ['--pr', '7', '--thread', 'discussion_r101\n- thread #9 issuecomment-1: fixed in 0123456789ab on t/T-1', '--commit', onOne],
  ];
  for (const argv of cases) {
    const r = await run(['pr', 'thread-fix', 'T-1', ...argv], repo);
    expect(r.code, argv.join(' ') + r.out + r.err).toBe(2);
  }
  expect(gh.calls).toEqual([]);
  expect(read(repo)).toBe(before);
}, 300_000);

it('risk:regression a comment link of the same pull request records only its ref (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  const r = await run(['pr', 'thread-fix', 'T-1', '--pr', '7', '--thread', 'https://github.com/o/r/pull/7#issuecomment-55', '--commit', onOne.slice(0, 9)], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`thread-fix: recorded #7 issuecomment-55: fixed in ${sha12(onOne)} on t/T-1`);
  // an issue comment is anchored to no commit by nature, so there is nothing to say about one
  expect(r.out).not.toContain('thread-fix: note:');
  expect(read(repo)).not.toContain('github.com');
}, 300_000);

it('risk:regression a gh that cannot answer prints `thread-fix: unavailable:` with its first line, exits 2 and writes nothing (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  const before = read(repo);
  gh.answer = () => Object.assign(new Error('Command failed'), { stderr: 'gh: not logged in\nrun gh auth login' });
  const r = await fix(repo, onOne);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toContain('thread-fix: unavailable: gh: not logged in');
  expect(r.out).not.toContain('gh auth login');
  gh.answer = () => 'not json';
  const bad = await fix(repo, onOne);
  expect(bad.code, bad.out + bad.err).toBe(2);
  expect(bad.out).toContain('thread-fix: unavailable:');
  expect(read(repo)).toBe(before);
}, 300_000);

it('risk:regression a review comment or a review for which GitHub names no commit prints a note that the fix was not compared with it, before the line that records the answer (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  const view = gh.answer;
  // each answer holds only the field the other kind is read from, so neither names the commit it was made on
  gh.answer = (args) => (args[0] !== 'api' ? view(args) : JSON.stringify(args[1].includes('/pulls/comments/') ? { commit_id: onOne } : { original_commit_id: onOne }));
  const note = `thread-fix: note: GitHub names no commit for this comment, so ${sha12(onOne)} was not compared with it\n`;
  for (const ref of ['discussion_r101', 'pullrequestreview-202']) {
    const r = await run(['pr', 'thread-fix', 'T-1', '--pr', '7', '--thread', `https://github.com/o/r/pull/7#${ref}`, '--commit', onOne], repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain(note + `thread-fix: recorded #7 ${ref}: fixed in ${sha12(onOne)} on t/T-1\n`);
    expect(r.out.split('names no commit')).toHaveLength(2);
    expect(read(repo)).toContain(`- thread #7 ${ref}: fixed in ${sha12(onOne)} on t/T-1\n`);
  }
}, 300_000);

it('risk:fail-open a bare --thread ref is refused with exit 2 and no gh call, because only a comment link ties the thread to the pull request: a thread of slice 1\'s pull request cannot be recorded against slice 2\'s (#523 item 2)', async () => {
  const { repo, onTwo } = twoSlices('slice/T-1/2');
  headIs('slice/T-1/2', onTwo);
  const before = read(repo);
  const r = await run(['pr', 'thread-fix', 'T-1', '--pr', '2', '--thread', 'discussion_r123', '--commit', onTwo], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out + r.err).toContain('comment link');
  expect(gh.calls).toEqual([]);
  expect(read(repo)).toBe(before);
}, 300_000);

it('risk:fail-open a commit that is already on the default branch is no fix of a thread: refused with exit 1 and the ledger as it was (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  const onMain = gitRun(repo, 'rev-parse', 'main').trim();
  const before = read(repo);
  const r = await fix(repo, onMain);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('thread-fix: refused:');
  expect(r.out).toContain('already on the default branch');
  expect(read(repo)).toBe(before);
}, 300_000);

it('risk:fail-open a fix committed here but not on the commit GitHub holds at the pull request\'s tip (an unpushed commit) is refused, though the local branch has it (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  headIs('t/T-1', onOne);
  const local = codeCommit(repo, 'unpushed');
  const before = read(repo);
  const r = await fix(repo, local);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('thread-fix: refused:');
  expect(r.out).toContain('push');
  expect(read(repo)).toBe(before);
  headIs('t/T-1', local);
  const after = await fix(repo, local);
  expect(after.code, after.out + after.err).toBe(0);
}, 300_000);

it('risk:fail-open a pull request answer with no head commit, or one this clone does not hold, exits 2 and writes nothing (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  const before = read(repo);
  gh.answer = () => JSON.stringify({ headRefName: 't/T-1' });
  const none = await fix(repo, onOne);
  expect(none.code, none.out + none.err).toBe(2);
  expect(none.out).toContain('thread-fix: unavailable:');
  headIs('t/T-1', 'a'.repeat(40));
  const unknown = await fix(repo, onOne);
  expect(unknown.code, unknown.out + unknown.err).toBe(2);
  expect(unknown.out + unknown.err).toContain('fetch');
  expect(read(repo)).toBe(before);
}, 300_000);

it('risk:compat a ticket claimed before 0.34.0 prints `not checked`, exits 0, calls no gh and leaves the ledger as it was (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1', '0.33.1');
  headIs('t/T-1', onOne);
  const before = read(repo);
  const r = await fix(repo, onOne);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('thread-fix: not checked: T-1 was claimed before 0.34.0; nothing was recorded');
  expect(gh.calls).toEqual([]);
  expect(read(repo)).toBe(before);
}, 300_000);

it('risk:regression a checkout on no branch of the ticket exits 2 naming `accord worktree slice` and calls no gh (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('main');
  headIs('t/T-1', onOne);
  const r = await fix(repo, onOne);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out + r.err).toContain('accord worktree slice T-1');
  expect(gh.calls).toEqual([]);
}, 300_000);

it('risk:data-loss a git-ignored ledger path is refused before gh is called or anything is written (#523 item 2)', async () => {
  const repo = claimedRepo('0.34.0', {}, SLICES);
  dirs.push(repo);
  const onOne = codeCommit(repo, 'one');
  writeFiles(repo, { '.gitignore': 'accord/tickets/T-1/ledger.md\n' });
  headIs('t/T-1', onOne);
  const r = await fix(repo, onOne);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out + r.err).toContain('ignored by git');
  expect(gh.calls).toEqual([]);
}, 300_000);

it('risk:fail-open a comment whose commit was rewritten away by a force-push prints a note and compares nothing with it, instead of asking for a fetch that cannot succeed (#523 item 2)', async () => {
  const { repo, onOne } = twoSlices('t/T-1');
  world.commented = 'a'.repeat(40);
  headIs('t/T-1', onOne);
  const r = await fix(repo, onOne);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('thread-fix: note: the commit the comment was made on (aaaaaaaaaaaa) is not in this clone');
  expect(r.out).toContain('thread-fix: recorded');
}, 300_000);
