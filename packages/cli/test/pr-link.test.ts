// A slice is pointed at the pull request that holds its commits, checked before it is written: `accord pr link <id> --slice <n> <PR>` reads the pull request with `gh pr view`, asks `prHoldsSlice` whether its head
// holds the slice's commits, and only then writes one `- slice <n> pr #<N>` line under `## Slices` of the record file of the branch it runs on (`slices/<k>.md`, `slices/claim.md` on the claim branch) and commits it alone. `gh` is intercepted as in thread-fix.test.ts (a recorded argv array, never a
// spawn); `git` stays real in temporary sandboxes with a bare origin that plays the forge.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isDone, loadSnapshot, prOf, recordSlicePr, recordSliceStart, REPOS_FROM, sliceRecords } from '@accord-dev/accord-core';
import { RUNNING } from '../../../test/helpers/lane.js';
import { loadFromFs } from '../src/load/fs.js';
import { claimedUnder, cleanup, commitAll, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { claimedRepo, codeCommit, SLICES } from './helpers/review-budget.js';
import { doneTicket, verifyStage } from './helpers/worktree.js';

useRepoSandboxes();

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
const RECORDS = 'accord/tickets/T-1/slices/';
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
const read = (repo: string, key = '2'): string => readFileSync(join(repo, RECORDS + key + '.md'), 'utf8');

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
  // the commit holds the record file of slice 2's branch and nothing else; the ledger is not written
  expect(gitRun(repo, 'log', '-1', '--format=%s', 'HEAD').trim()).toBe('accord: T-1 slice 2 pr #12');
  expect(gitRun(repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim().split('\n')).toEqual([RECORDS + '2.md']);
  expect(read(repo)).toBe('## Slices\n- slice 2 pr #12\n');
  expect(gitRun(repo, 'show', 'HEAD~1:' + LEDGER)).toBe(gitRun(repo, 'show', 'HEAD:' + LEDGER));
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

it("risk:regression a pull request ref cached at an older head is refreshed from origin, so the head gh reports is the one checked (IN-01)", async () => {
  const { repo, origin, head } = sliced();
  const other = folder('accord-link-other-');
  gitRun(other, 'clone', '-q', origin, 'c');
  const clone = join(other, 'c');
  for (const [k, v] of [['user.email', 'fixture@example.invalid'], ['user.name', 'fixture'], ['commit.gpgsign', 'false']]) gitRun(clone, 'config', k, v);
  gitRun(clone, 'switch', '-q', '-c', 'work', 'origin/slice/T-1/2');
  writeFiles(clone, { 'src/more.ts': 'export const more = 1;\n' });
  const ahead = commitMsg(clone, 'teammate commit');
  gitRun(clone, 'push', '-q', 'origin', 'HEAD:refs/pull/12/head');
  expect(ahead).not.toBe(head);
  // this clone cached the pull request at an older head (slice 2's tip) and lacks the teammate's newer commit
  gitRun(repo, 'update-ref', 'refs/accord/pull/12', head);
  expect(() => gitRun(repo, 'cat-file', '-e', `${ahead}^{commit}`)).toThrow();
  viewIs(12, ahead);
  const r = await link(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('linked: slice 2 of T-1 -> #12');
  expect(gitRun(repo, 'rev-parse', 'refs/accord/pull/12').trim()).toBe(ahead);
}, 300_000);

/** The ledger and the history as they are, to prove a refusal changed neither. */
const stateOf = (repo: string): { ledger: string | undefined; head: string; status: string } => {
  const file = join(repo, LEDGER);
  return { ledger: existsSync(file) ? readFileSync(file, 'utf8') : undefined, head: gitRun(repo, 'rev-parse', 'HEAD').trim(), status: gitRun(repo, 'status', '--porcelain') };
};

it("risk:regression a pull request whose head is slice 2's start holds none of the slice: refused with exit 1, and the ledger, the history and the tree are as they were", async () => {
  const { repo, start } = sliced();
  viewIs(13, start, 't/T-1');
  const before = stateOf(repo);
  const r = await link(repo, '13');
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain("#13 does not hold slice 2's commits");
  expect(r.out).toContain('nothing was linked');
  expect(stateOf(repo)).toEqual(before);
}, 300_000);

it("risk:fail-open a head on an unrelated history, as a sibling ticket's slice/T-1/2 in another repository has, is refused and never linked", async () => {
  const { repo } = sliced();
  gitRun(repo, 'switch', '-q', '--orphan', 'sibling');
  writeFiles(repo, { 'other.txt': 'a sibling repository\n' });
  const sibling = commitMsg(repo, 'sibling slice 2');
  gitRun(repo, 'switch', '-q', 'slice/T-1/2');
  viewIs(13, sibling);
  const before = stateOf(repo);
  const r = await link(repo, '13');
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain("#13 does not hold slice 2's commits");
  expect(stateOf(repo)).toEqual(before);
}, 300_000);

it('risk:regression a link that cannot be checked is exit 2 and writes nothing: no recorded start and no slice branch here', async () => {
  const { repo, head } = sliced();
  // the claim branch's checkout, the slice's branch gone from here and from origin, and no start line: nothing says where slice 2 starts or ends
  gitRun(repo, 'switch', '-q', 't/T-1');
  gitRun(repo, 'branch', '-D', 'slice/T-1/2');
  gitRun(repo, 'update-ref', '-d', 'refs/remotes/origin/slice/T-1/2');
  writeFiles(repo, { [LEDGER]: '# Ledger\n\n## Tasks\n' });
  commitMsg(repo, 'a ledger with no slice lines');
  viewIs(13, head);
  const before = stateOf(repo);
  const r = await link(repo, '13');
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toContain("could not check that #13 holds slice 2's commits: no recorded start and no slice branch in this clone");
  expect(stateOf(repo)).toEqual(before);
}, 300_000);

it('risk:regression a gh that cannot answer is exit 2 with its first line, and writes nothing', async () => {
  const { repo } = sliced();
  gh.answer = () => new Error('HTTP 404: Not Found (https://api.github.com/repos/o/r/pulls/13)\nsecond line');
  const before = stateOf(repo);
  const r = await link(repo, '13');
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toContain('could not read #13: HTTP 404: Not Found');
  expect(r.out).not.toContain('second line');
  expect(stateOf(repo)).toEqual(before);
}, 300_000);

it('risk:regression a pull request argument that is no plain number, a slice the plan does not list and an extra argument are refused with exit 2, gh is never asked and nothing is written', async () => {
  const { repo, head } = sliced();
  viewIs(12, head);
  const before = stateOf(repo);
  for (const bad of ['0', '012', '12a', '1000000000', '#', '12 13', '+12', '1e3']) {
    const r = await link(repo, bad);
    expect(r.code, `${bad}: ${r.out}${r.err}`).toBe(2);
    expect(r.err, bad).toContain('not a pull request number');
  }
  const flag = await run(['pr', 'link', 'T-1', '--slice', '2', '-1'], repo);
  expect(flag.code, flag.out + flag.err).toBe(2);
  const extra = await run(['pr', 'link', 'T-1', '12', '13', '--slice', '2'], repo);
  expect(extra.code, extra.out + extra.err).toBe(2);
  const noSlice = await link(repo, '12', '9');
  expect(noSlice.code, noSlice.out + noSlice.err).toBe(2);
  expect(noSlice.err).toContain('is not one of T-1\'s slices');
  const wordy = await link(repo, '12', 'two');
  expect(wordy.code, wordy.out + wordy.err).toBe(2);
  expect(gh.calls).toEqual([]);
  expect(stateOf(repo)).toEqual(before);
}, 300_000);

it("risk:regression a done ticket's ledger is never written: exit 2, gh is not asked", async () => {
  const { repo, head } = sliced();
  const plan = readFileSync(join(repo, 'accord/tickets/T-1/plan.md'), 'utf8');
  verifyStage(repo, 'T-1');
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': plan });
  commitMsg(repo, 'the plan with its slices');
  writeFiles(repo, { 'accord/tickets/T-1.md': doneTicket('T-1', gitRun(repo, 'rev-parse', 'HEAD').trim()) });
  commitMsg(repo, 'verify: T-1');
  expect(isDone(loadSnapshot(loadFromFs(repo)), 'T-1')).toBe(true);
  viewIs(12, head);
  const before = stateOf(repo);
  const r = await link(repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('T-1 is done');
  expect(gh.calls).toEqual([]);
  expect(stateOf(repo)).toEqual(before);
}, 300_000);

it('risk:regression a checkout on a branch that is none of the ticket\'s is refused: the link is committed on a branch of the ticket only', async () => {
  const { repo, head } = sliced();
  gitRun(repo, 'switch', '-q', '-c', 'feature/other');
  viewIs(12, head);
  const before = stateOf(repo);
  const r = await link(repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('which is no branch of T-1');
  expect(gh.calls).toEqual([]);
  expect(stateOf(repo)).toEqual(before);
}, 300_000);

const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const part = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 claimed on t/ST-9 of the svc clone, planned with slice 1 built in the tools clone and slice 2 here; the tools clone's path is stored. */
async function toolsFirst(r: Repos): Promise<void> {
  r.git(r.svc, 'switch', '-q', '-c', 't/ST-9');
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'src/svc.ts'), part(1, 'tools'), part(2)].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
}

it("risk:regression a slice built in the tools repository is read with gh aimed at acme/tools, its head is checked in the tools clone, and the line carries the repository's name", async () => {
  const r = reposCopy();
  await toolsFirst(r);
  const opened = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(opened.code, opened.out + opened.err).toBe(0);
  const wt = join(r.parent, 'tools-st-9');
  writeFiles(wt, { 'src/Tools.cs': 'class Tools { int one; }\n' });
  const head = commitMsg(wt, 'tools slice one');
  gh.calls.length = 0;
  gh.answer = (args) =>
    args[0] === 'pr' && args[1] === 'view' ? JSON.stringify({ number: 4, state: 'OPEN', headRefOid: head, headRefName: 'slice/ST-9/1', baseRefName: 'main' }) : new Error('unexpected gh call: ' + args.join(' '));
  // the head is a commit of the tools clone only: this checkout's repository has never seen it
  expect(() => gitRun(r.svc, 'cat-file', '-e', `${head}^{commit}`)).toThrow();
  const res = await run(['pr', 'link', 'ST-9', '--slice', '1', '4'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('linked: slice 1 of ST-9 -> #4\n');
  expect(gh.calls.map((c) => c.args)).toEqual([['pr', 'view', '4', '--json', 'number,state,headRefOid,headRefName,baseRefName']]);
  expect(gh.calls[0].env.GH_REPO).toBe('acme/tools');
  expect(readFileSync(join(r.svc, 'accord/tickets/ST-9/slices/claim.md'), 'utf8')).toContain('- slice 1 pr #4 tools\n');
  expect(gitRun(r.svc, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim()).toBe('accord/tickets/ST-9/slices/claim.md');
}, 300_000);

const commitsOf = (repo: string): number => Number(gitRun(repo, 'rev-list', '--count', 'HEAD').trim());
const lines = (text: string, line: string): number => text.split('\n').filter((l) => l === line).length;

it('risk:concurrency running the same link twice leaves one line and one accord commit, and the second run says it is already linked', async () => {
  const { repo, head } = sliced();
  viewIs(12, head);
  const before = commitsOf(repo);
  const first = await link(repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(first.out).toContain('linked: slice 2 of T-1 -> #12\n');
  const second = await link(repo);
  expect(second.code, second.out + second.err).toBe(0);
  expect(second.out).toContain('linked: slice 2 of T-1 is already #12\n');
  expect(second.out).not.toContain('next:');
  expect(lines(read(repo), '- slice 2 pr #12')).toBe(1);
  expect(commitsOf(repo)).toBe(before + 1);
  expect(gitRun(repo, 'status', '--porcelain').trim()).toBe('');
}, 300_000);

it('risk:concurrency two processes linking the same pull request at once leave one line and one accord commit', async () => {
  const { repo, head } = sliced();
  // the spawned accord has no gh of its own to ask: a preload answers `gh` calls with the pull request's JSON, and every other program runs for real
  const dir = folder('accord-link-preload-');
  const preload = join(dir, 'fake-gh.cjs');
  writeFileSync(
    preload,
    [
      "const cp = require('node:child_process');",
      'const real = cp.execFileSync;',
      "cp.execFileSync = function (file) { return file === 'gh' ? process.env.FAKE_GH_ANSWER : real.apply(this, arguments); };",
      "require('node:module').syncBuiltinESMExports();",
      '',
    ].join('\n'),
  );
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const answer = JSON.stringify({ number: 12, state: 'OPEN', headRefOid: head, headRefName: 'slice/T-1/2', baseRefName: 't/T-1' });
  const once = (): Promise<{ code: number | null; out: string; err: string }> =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--require', preload, cli, 'pr', 'link', 'T-1', '--slice', '2', '12'], { cwd: repo, env: { ...process.env, FAKE_GH_ANSWER: answer } });
      let out = '';
      let err = '';
      child.stdout.on('data', (d: Buffer) => (out += d));
      child.stderr.on('data', (d: Buffer) => (err += d));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, out, err }));
    });
  const before = commitsOf(repo);
  const both = await Promise.all([once(), once()]);
  for (const r of both) expect(r.code, r.out + r.err).toBe(0);
  const said = both.map((r) => r.out).join('');
  expect(said).toContain('linked: slice 2 of T-1 -> #12\n');
  expect(said.match(/^linked: /gm)?.length).toBe(2);
  expect(lines(read(repo), '- slice 2 pr #12')).toBe(1);
  expect(commitsOf(repo)).toBe(before + 1);
  expect(gitRun(repo, 'status', '--porcelain').trim()).toBe('');
}, 300_000);

it("risk:regression linking #14 after #12 appends a line that supersedes the earlier one, and the earlier line stays as history", async () => {
  const { repo, head } = sliced();
  viewIs(12, head);
  expect((await link(repo)).code).toBe(0);
  viewIs(14, head);
  const r = await link(repo, '14');
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('linked: slice 2 of T-1 -> #14\n');
  const text = read(repo);
  expect(text).toContain('- slice 2 pr #12\n- slice 2 pr #14\n');
  expect(prOf(sliceRecords(text), 2)).toBe(14);
}, 300_000);

it("risk:regression (D-04a) a ledger a person already changed gets the link line written into the record file and left uncommitted, with a note naming that file, and the command exits 0", async () => {
  const { repo, head } = sliced();
  viewIs(12, head);
  // the person's own uncommitted line in ledger.md
  const mine = readFileSync(join(repo, LEDGER), 'utf8') + '- a person wrote this\n';
  writeFiles(repo, { [LEDGER]: mine });
  const before = gitRun(repo, 'rev-parse', 'HEAD').trim();
  const r = await link(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('linked: slice 2 of T-1 -> #12\n');
  expect(r.out).toContain('note: commit accord/tickets/T-1/slices/2.md with your next commit\n');
  expect(gitRun(repo, 'rev-parse', 'HEAD').trim()).toBe(before);
  expect(read(repo)).toBe('## Slices\n- slice 2 pr #12\n');
  expect(readFileSync(join(repo, LEDGER), 'utf8')).toBe(mine);
  expect(gitRun(repo, 'diff', '--cached', '--name-only').trim()).toBe('');
}, 300_000);

it("risk:regression a number lower than the slice's recorded link is refused with exit 1, the message names the newer pull request and the hand edit, and the record files, the history and the tree are as they were", async () => {
  const { repo, head } = sliced();
  viewIs(14, head);
  expect((await link(repo, '14')).code).toBe(0);
  const before = { ...stateOf(repo), record: read(repo) };
  viewIs(12, head);
  const r = await link(repo, '12');
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('pr link: refused: slice 2 of T-1 is linked to #14, a newer pull request than #12; nothing was linked');
  expect(r.out).toContain('(the highest number is the link: to point slice 2 at #12, delete each - slice 2 pr #14 line under accord/tickets/T-1/ and commit that, then run this again)');
  expect(r.out).not.toContain('linked: slice');
  expect({ ...stateOf(repo), record: read(repo) }).toEqual(before);
  expect(prOf(sliceRecords(read(repo)), 2)).toBe(14);
}, 300_000);

it("risk:regression a link recorded in ledger.md (the old form) and none in slices/2.md answers `already` from the merged records: exit 0, no record file, no commit", async () => {
  const { repo, head } = sliced();
  writeFiles(repo, { [LEDGER]: recordSlicePr(readFileSync(join(repo, LEDGER), 'utf8'), 2, 12) as string });
  commitMsg(repo, 'accord: T-1 slice 2 pr #12');
  viewIs(12, head);
  const before = stateOf(repo);
  const r = await link(repo, '12');
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('linked: slice 2 of T-1 is already #12\n');
  expect(existsSync(join(repo, RECORDS + '2.md'))).toBe(false);
  expect(stateOf(repo)).toEqual(before);
}, 300_000);
