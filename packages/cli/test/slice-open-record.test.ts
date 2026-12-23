// Phase 22 D-04, WR-01: a slice's start must be committed, so CI and a fresh clone can read it (the local index `<git common dir>/accord/slices` is in neither). `accord worktree slice <id> <n>` writes
// `- slice <n> start <sha>` under `## Slices` of the record file of the branch it runs on (`slices/<n>.md`, or `slices/claim.md` on the claim branch) and commits that one file alone; it never writes ledger.md.
// D-04a (outcome unchanged): when ledger.md or the record file already holds a person's change, the line is written and left uncommitted; a done ticket's record is never written.
// Opening slice n+1 also records slice n's pull request in the same commit, in the opened slice's own record file, when one that holds slice n's commits is found by its branch name (`gh` is intercepted as in
// pr-wait-repos.test.ts: a recorded argv array, never a spawn); a missing or failing `gh` is a note and the slice still opens. Real git in temporary sandboxes.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { loadSnapshot, prOf, REPOS_FROM, startOf, workOf } from '@accord-dev/accord-core';
import { loadFromFs } from '../src/load/fs.js';
import { recordedStart } from '../src/load/slice-pr.js';
import { claimedUnder, cleanup, commitAll, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { doneTicket, verifyStage } from './helpers/worktree.js';

/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: (() => '[]') as (args: string[]) => string | Error,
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
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '[]';
});

useRepoSandboxes();

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const SLICES = ['## Slice 1: Export', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 2', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 3', 'covers: @ac-2', ''].join('\n');
const PLAN = ['---', 'baseline: abc1234', '---', '', '# Plan', '', task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 2), task(3, 'src/c.ts', 2), SLICES].join('\n');

const boxes: string[] = [];
afterEach(() => {
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

interface Box {
  main: string;
  /** The ticket's worktree on t/ST-9, holding its `claim: ST-9` commit and one commit of slice 1's work. */
  wt: string;
  tip: string;
}

/** A main checkout with a bare origin, ticket ST-9 with a three-slice plan, and the ticket's worktree on t/ST-9. */
function sandbox(files: Record<string, string> = {}): Box {
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-so-remote-')));
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  boxes.push(remote);
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-so-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  writeFiles(main, { 'accord/config.yml': CONFIG, '.gitignore': 'reports/\n', 'accord/tickets/ST-9.md': laneTicket('ST-9'), 'accord/tickets/ST-9/plan.md': PLAN, 'src/a.ts': 'a\n', ...files });
  commitMsg(main, 'base');
  gitRun(main, 'remote', 'add', 'origin', remote);
  gitRun(main, 'push', '-q', '-u', 'origin', 'main');
  gitRun(main, 'remote', 'set-head', 'origin', 'main');
  const wt = `${main}-st-9`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/ST-9', wt, 'main');
  commitMsg(wt, 'claim: ST-9', undefined, true);
  writeFiles(wt, { 'src/a.ts': 'a1\n' });
  const tip = commitMsg(wt, 'slice 1 work');
  return { main, wt, tip };
}

const recordAt = (dir: string, ref: string, key: string): string => gitRun(dir, 'show', `${ref}:accord/tickets/ST-9/slices/${key}.md`).replace(/\r\n/g, '\n');
const changedBy = (dir: string, ref: string): string[] => gitRun(dir, 'diff-tree', '--no-commit-id', '--name-only', '-r', ref).trim().split('\n');
const read = (dir: string, file: string): string => readFileSync(join(dir, ...file.split('/')), 'utf8').replace(/\r\n/g, '\n');
const count = (text: string, needle: string): number => text.split(needle).length - 1;

it('risk:regression slice open commits its start to its record file and that commit changes nothing else (D-04)', async () => {
  const box = sandbox();
  const r = await run(['worktree', 'slice', 'ST-9', '2'], box.wt);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(r.out).toBe('branch: slice/ST-9/2\nbase: t/ST-9\n');
  // the claim branch was never pushed, so no pull request can exist and gh is not asked
  expect(gh.calls).toEqual([]);
  expect(changedBy(box.wt, 'HEAD')).toEqual(['accord/tickets/ST-9/slices/2.md']);
  expect(gitRun(box.wt, 'log', '-1', '--format=%s', 'HEAD').trim()).toBe('accord: ST-9 slice 2 start');
  const text = recordAt(box.wt, 'HEAD', '2');
  expect(text).toBe('## Slices\n- slice 2 start ' + box.tip + '\n');
  // the start is the merge-base the local index records too
  expect(readFileSync(join(box.main, '.git', 'accord', 'slices'), 'utf8')).toBe(`ST-9 2 ${box.tip}\n`);
  expect(gitRun(box.wt, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
}, 120_000);

it('risk:regression a staged unrelated file is not in accord\'s record commit and stays staged (D-04, T-22-04)', async () => {
  const box = sandbox();
  const { writeSliceRecord } = await import('../src/load/ledger-commit.js');
  const { recordSliceStart } = await import('@accord-dev/accord-core');
  writeFiles(box.wt, { 'src/staged.ts': 'staged\n' });
  gitRun(box.wt, 'add', 'src/staged.ts');
  const before = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  const sha = 'a'.repeat(40);
  expect(writeSliceRecord(box.wt, 'ST-9', '2', (t) => recordSliceStart(t, 2, sha), 'accord: ST-9 slice 2 start')).toBe('committed');
  expect(gitRun(box.wt, 'rev-parse', 'HEAD~1').trim()).toBe(before);
  expect(changedBy(box.wt, 'HEAD')).toEqual(['accord/tickets/ST-9/slices/2.md']);
  expect(gitRun(box.wt, 'diff', '--cached', '--name-only').trim()).toBe('src/staged.ts');
}, 120_000);

it('risk:regression running the open again adds no second start line and no second commit (D-04)', async () => {
  const box = sandbox();
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  const head = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  // from the claim branch again the existing slice branch is switched to; the line is not written twice
  gitRun(box.wt, 'switch', '-q', 't/ST-9');
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  expect(gitRun(box.wt, 'rev-parse', 'HEAD').trim()).toBe(head);
  expect(count(recordAt(box.wt, 'HEAD', '2'), '- slice 2 start')).toBe(1);
  expect(gitRun(box.wt, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
}, 120_000);

// a `repo:` slice: this repository's ticket checkout records where the other repository's slice starts
const CLAIM = 't/ST-9';
const aTask = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const aSlice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 claimed on t/ST-9 of the svc clone and planned with `slices` (`[number, repository?]`; by default slice 1 in tools and slice 2 here), the plan committed. Returns the tools baseline. */
async function repoPlanned(r: Repos, slices: [n: number, repo?: string][] = [[1, 'tools'], [2]]): Promise<string> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', ...slices.map(([n, repo]) => aTask(n, repo === undefined ? 'src/svc.ts' : `${repo}:src/Tools.cs`)), ...slices.map(([n, repo]) => aSlice(n, repo))].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
  return toolsSha;
}

it('risk:regression opening a repository slice writes its start with the repository name into this repository\'s claim record file and commits it alone (D-04)', async () => {
  const r = reposCopy();
  const toolsSha = await repoPlanned(r);
  const before = r.git(r.svc, 'rev-parse', 'HEAD').trim();
  const res = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).not.toContain('note');
  expect(r.git(r.svc, 'rev-parse', 'HEAD~1').trim()).toBe(before);
  expect(r.git(r.svc, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD').trim()).toBe('accord/tickets/ST-9/slices/claim.md');
  expect(r.git(r.svc, 'show', 'HEAD:accord/tickets/ST-9/slices/claim.md').replace(/\r\n/g, '\n')).toContain(`## Slices\n- slice 1 start ${toolsSha} tools\n`);
  expect(r.git(r.svc, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
  // run again: no second line, no second commit
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r.svc)).code).toBe(0);
  expect(r.git(r.svc, 'rev-parse', 'HEAD~1').trim()).toBe(before);
}, 120_000);

/** ledger.md, when there is one, and every record file of ST-9 as the checkout at `dir` holds them. */
function records(dir: string): string {
  const folder = join(dir, 'accord', 'tickets', 'ST-9');
  const files = readdirSync(join(folder, 'slices')).map((name) => 'slices/' + name);
  if (existsSync(join(folder, 'ledger.md'))) files.push('ledger.md');
  return files.map((file) => read(folder, file)).join('\n');
}

/** `accord worktree slice ST-9 <n>` from the ticket's checkout, which must succeed. */
async function open(r: Repos, n: number): Promise<string> {
  const res = await run(['worktree', 'slice', 'ST-9', String(n)], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  return res.out;
}

it('risk:regression opening a repository slice again from another slice branch writes no second start line and no commit', async () => {
  const r = reposCopy();
  await repoPlanned(r, [[1], [2, 'tools'], [3]]);
  const first = await open(r, 2);
  await open(r, 3);
  expect(r.git(r.svc, 'branch', '--show-current').trim()).toBe('slice/ST-9/3');
  const head = r.git(r.svc, 'rev-parse', 'HEAD').trim();
  expect(await open(r, 2)).toBe(first);
  expect(r.git(r.svc, 'rev-parse', 'HEAD').trim()).toBe(head);
  // slices/3.md is there with slice 3's own start and nothing of slice 2
  expect(read(r.svc, 'accord/tickets/ST-9/slices/3.md')).not.toContain('- slice 2 ');
  expect(count(records(r.svc), '- slice 2 start')).toBe(1);
}, 120_000);

it('risk:regression a repository slice opened again from a branch without its first record gets the first start, so merging the two reads as one start', async () => {
  const r = reposCopy();
  await repoPlanned(r, [[1], [2, 'tools'], [3], [4, 'tools']]);
  await open(r, 2);
  await open(r, 3);
  await open(r, 1);
  const wt = /^worktree: (.*)$/m.exec(await open(r, 4))?.[1] ?? '';
  const first = /- slice 4 start ([0-9a-f]{40}) tools/.exec(read(r.svc, 'accord/tickets/ST-9/slices/claim.md'))?.[1] ?? '';
  // slice 2 gets a commit that is merged forward into slice 4, so their merge base moves
  r.git(wt, 'switch', '-q', 'slice/ST-9/2');
  writeFiles(wt, { 'src/Tools.cs': 'class Tools { int More; }\n' });
  commitAll(wt);
  r.git(wt, 'switch', '-q', 'slice/ST-9/4');
  r.git(wt, 'merge', '-q', '--no-edit', 'slice/ST-9/2');
  expect(r.git(wt, 'merge-base', 'slice/ST-9/2', 'slice/ST-9/4').trim()).not.toBe(first);
  // slice 3's branch was cut before slice 4 was recorded
  await open(r, 3);
  await open(r, 4);
  expect(read(r.svc, 'accord/tickets/ST-9/slices/3.md')).toContain(`- slice 4 start ${first} tools\n`);
  r.git(r.svc, 'merge', '-q', '--no-edit', 't/ST-9');
  const held = workOf(loadSnapshot(loadFromFs(r.svc)), 'ST-9')?.ledger?.slices;
  expect(held && startOf(held, 4, 'tools')).toEqual({ sha: first });
}, 120_000);

it('risk:regression a repository slice opened again after its branch was rebased gets the start the branch holds now, not the first one this clone recorded', async () => {
  const r = reposCopy();
  await repoPlanned(r, [[1], [2, 'tools'], [3], [4, 'tools']]);
  const wt = /^worktree: (.*)$/m.exec(await open(r, 2))?.[1] ?? '';
  writeFiles(wt, { 'src/Tools.cs': 'class Tools { int More; }\n' });
  commitAll(wt);
  await open(r, 3);
  await open(r, 4);
  const first = /- slice 4 start ([0-9a-f]{40}) tools/.exec(read(r.svc, 'accord/tickets/ST-9/slices/3.md'))?.[1] ?? '';
  writeFiles(wt, { 'src/Four.cs': 'class Four { }\n' });
  commitAll(wt);
  // slice 2's commit is rewritten and slice 4 is rebased onto it, so slice 4's history no longer holds its first start
  r.git(wt, 'switch', '-q', 'slice/ST-9/2');
  r.git(wt, 'commit', '-q', '--amend', '-m', 'reworded');
  const moved = r.git(wt, 'rev-parse', 'HEAD').trim();
  r.git(wt, 'rebase', '-q', '--onto', 'slice/ST-9/2', first, 'slice/ST-9/4');
  expect(moved).not.toBe(first);
  // the claim branch holds no record of slice 4
  await open(r, 1);
  await open(r, 4);
  expect(read(r.svc, 'accord/tickets/ST-9/slices/claim.md')).toContain(`- slice 4 start ${moved} tools\n`);
  // once both record files are in one tree their two starts disagree, and pr link and gate done fall back to what this clone recorded
  const claim = r.git(r.svc, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  r.git(r.svc, 'switch', '-q', 'slice/ST-9/3');
  r.git(r.svc, 'merge', '-q', '--no-edit', claim);
  expect(recordedStart(r.svc, loadSnapshot(loadFromFs(r.svc)), 'ST-9', 4, 'tools', wt)).toBe(moved);
}, 120_000);

it('risk:regression a ledger a person already changed gets the line written into the record file and left uncommitted, with a note, and the command exits 0 (D-04a)', async () => {
  const r = reposCopy();
  const toolsSha = await repoPlanned(r);
  writeFiles(r.svc, { 'accord/tickets/ST-9/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
  commitAll(r.svc);
  writeFiles(r.svc, { 'accord/tickets/ST-9/ledger.md': '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n' });
  const head = r.git(r.svc, 'rev-parse', 'HEAD').trim();
  const res = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('note: commit accord/tickets/ST-9/slices/claim.md with your next commit\n');
  expect(r.git(r.svc, 'rev-parse', 'HEAD').trim()).toBe(head);
  expect(r.git(r.svc, 'diff', '--cached', '--name-only').trim()).toBe('');
  // the person's text stays in ledger.md, unstaged and untouched; the line is in the record file
  expect(read(r.svc, 'accord/tickets/ST-9/ledger.md')).toBe('## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n');
  expect(read(r.svc, 'accord/tickets/ST-9/slices/claim.md')).toBe(`## Slices\n- slice 1 start ${toolsSha} tools\n`);
  expect(r.git(r.svc, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('M accord/tickets/ST-9/ledger.md');
}, 120_000);

it('risk:data-loss a record file a person already changed gets the line after theirs, left uncommitted, with a note, and their text is never committed under accord\'s subject (D-04a)', async () => {
  const r = reposCopy();
  const toolsSha = await repoPlanned(r);
  // the person's own uncommitted line in the record file; ledger.md is clean
  writeFiles(r.svc, { 'accord/tickets/ST-9/slices/claim.md': '## Notes\n- a person wrote this\n' });
  const head = r.git(r.svc, 'rev-parse', 'HEAD').trim();
  const res = await run(['worktree', 'slice', 'ST-9', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('note: commit accord/tickets/ST-9/slices/claim.md with your next commit\n');
  expect(r.git(r.svc, 'rev-parse', 'HEAD').trim()).toBe(head);
  expect(r.git(r.svc, 'diff', '--cached', '--name-only').trim()).toBe('');
  expect(read(r.svc, 'accord/tickets/ST-9/slices/claim.md')).toBe(`## Notes\n- a person wrote this\n\n## Slices\n- slice 1 start ${toolsSha} tools\n`);
  expect(r.git(r.svc, 'log', '--format=%s', '-1').trim()).not.toBe('accord: ST-9 slice 1 start');
}, 120_000);

it('risk:regression slice open of a done ticket does not touch its ledger or write a record file and still exits 0 (D-04, T-22-04)', async () => {
  const box = sandbox();
  verifyStage(box.wt, 'ST-9');
  // the sandbox plan has three tasks, so all three are done
  writeFiles(box.wt, { 'accord/tickets/ST-9/plan.md': PLAN, 'accord/tickets/ST-9/ledger.md': '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n- task 3 done abc1234\n' });
  commitMsg(box.wt, 'plan');
  const v = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  writeFiles(box.wt, { 'accord/tickets/ST-9.md': doneTicket('ST-9', v) });
  commitMsg(box.wt, 'verify: ST-9');
  const ledger = gitRun(box.wt, 'show', 'HEAD:accord/tickets/ST-9/ledger.md').replace(/\r\n/g, '\n');
  const r = await run(['worktree', 'slice', 'ST-9', '2'], box.wt);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('note: ST-9 is done; its ledger is not written\n');
  expect(readFileSync(join(box.wt, 'accord', 'tickets', 'ST-9', 'ledger.md'), 'utf8').replace(/\r\n/g, '\n')).toBe(ledger);
  expect(changedBy(box.wt, 'HEAD')).toEqual(['accord/tickets/ST-9.md']);
  expect(existsSync(join(box.wt, 'accord', 'tickets', 'ST-9', 'slices', '2.md'))).toBe(false);
}, 120_000);

// the previous slice's pull request is recorded when the next slice opens (D-04)

/** The sandbox with slice 2 opened and one commit of slice 2's own: returns the box and slice 2's tip, the commit a pull request of slice 2 stands at. */
async function sliceTwoBuilt(): Promise<{ box: Box; tip: string }> {
  const box = sandbox();
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  writeFiles(box.wt, { 'src/b.ts': 'b1\n' });
  const tip = commitMsg(box.wt, 'slice 2 work');
  // a pull request is opened from a pushed branch
  gitRun(box.wt, 'push', '-q', 'origin', 'slice/ST-9/2');
  return { box, tip };
}

/** The fake gh lists these rows for `pr list --head slice/ST-9/2` and nothing for any other branch. */
function listsForTwo(rows: unknown[]): void {
  gh.answer = (args) => (args[0] === 'pr' && args[1] === 'list' ? JSON.stringify(args[args.indexOf('--head') + 1] === 'slice/ST-9/2' ? rows : []) : new Error('unexpected gh call: ' + args.join(' ')));
}

it("risk:regression opening slice 3 records slice 2's pull request that holds its commits, in the one commit that records slice 3's start (D-04)", async () => {
  const { box, tip } = await sliceTwoBuilt();
  listsForTwo([{ number: 20, state: 'OPEN', headRefOid: tip }]);
  gh.calls.length = 0;
  const before = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  const r = await run(['worktree', 'slice', 'ST-9', '3'], box.wt);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe('branch: slice/ST-9/3\nbase: slice/ST-9/2\n');
  expect(gitRun(box.wt, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe('1');
  expect(changedBy(box.wt, 'HEAD')).toEqual(['accord/tickets/ST-9/slices/3.md']);
  expect(gitRun(box.wt, 'log', '-1', '--format=%s', 'HEAD').trim()).toBe('accord: ST-9 slice 3 start');
  expect(recordAt(box.wt, 'HEAD', '3')).toContain(`- slice 2 pr #20\n- slice 3 start ${tip}\n`);
  expect(gh.calls).toEqual([['pr', 'list', '--head', 'slice/ST-9/2', '--state', 'all', '--json', 'number,state,headRefOid', '--limit', '30']]);
  // a second run finds the pull request already recorded and asks gh nothing
  gh.calls.length = 0;
  expect((await run(['worktree', 'slice', 'ST-9', '3'], box.wt)).code).toBe(0);
  expect(count(recordAt(box.wt, 'HEAD', '3'), '- slice 2 pr #20'), 'no second line').toBe(1);
  expect(gh.calls.filter((c) => c.includes('slice/ST-9/2'))).toEqual([]);
}, 120_000);

it("risk:regression a gh that fails prints a note naming its first line, and slice 3 still opens with its start committed (D-04)", async () => {
  const { box, tip } = await sliceTwoBuilt();
  gh.answer = () => Object.assign(new Error('Command failed: gh pr list'), { stderr: 'You are not logged into any GitHub hosts.\nsecond line\n' });
  const r = await run(['worktree', 'slice', 'ST-9', '3'], box.wt);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe("note: slice 2's pull request was not recorded: You are not logged into any GitHub hosts.\nbranch: slice/ST-9/3\nbase: slice/ST-9/2\n");
  expect(gitRun(box.wt, 'log', '-1', '--format=%s', 'HEAD').trim()).toBe('accord: ST-9 slice 3 start');
  const text = recordAt(box.wt, 'HEAD', '3');
  expect(text).toContain(`- slice 3 start ${tip}\n`);
  expect(text).not.toContain('- slice 2 pr');
}, 120_000);

it("risk:regression a branch-name hit whose head is a sibling ticket's unrelated history is not recorded as slice 2's pull request (D-02, D-04)", async () => {
  const { box } = await sliceTwoBuilt();
  const sibling = gitRun(box.wt, 'commit-tree', 'HEAD^{tree}', '-m', 'sibling ticket').trim();
  listsForTwo([{ number: 20, state: 'OPEN', headRefOid: sibling }]);
  const r = await run(['worktree', 'slice', 'ST-9', '3'], box.wt);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain("note: slice 2's pull request was not recorded: no pull request from slice/ST-9/2 is shown to hold slice 2's commits\n");
  expect(recordAt(box.wt, 'HEAD', '3')).not.toContain('- slice 2 pr');
}, 120_000);

// a closed pull request found at open is on record too, marked `(closed)`, and never outranks one a person links (WR-01, D-04, GitHub #512)

/** `gh pr list --head slice/ST-9/2` lists `rows`; `gh pr view <n>` answers an open pull request of slice 2 whose head is `head`, for the numbers in `open`. */
function listsAndViews(rows: unknown[], open: Record<number, string>): void {
  gh.answer = (args) => {
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify(args[args.indexOf('--head') + 1] === 'slice/ST-9/2' ? rows : []);
    const n = Number(args[2]);
    if (args[0] === 'pr' && args[1] === 'view' && open[n] !== undefined) return JSON.stringify({ number: n, state: 'OPEN', headRefOid: open[n], headRefName: 'slice/ST-9/2', baseRefName: 't/ST-9' });
    return new Error('unexpected gh call: ' + args.join(' '));
  };
}

const linkOf = (dir: string, n: number): number | undefined => {
  const slices = workOf(loadSnapshot(loadFromFs(dir)), 'ST-9')?.ledger?.slices;
  return slices === undefined ? undefined : prOf(slices, n);
};

it("risk:regression gh lists #21 CLOSED and #20 OPEN, both holding slice 2: both are recorded, the closed one marked, in the one commit with slice 3's start, and the link reads #20", async () => {
  const { box, tip } = await sliceTwoBuilt();
  listsForTwo([
    { number: 21, state: 'CLOSED', headRefOid: tip },
    { number: 20, state: 'OPEN', headRefOid: tip },
  ]);
  const before = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  const r = await run(['worktree', 'slice', 'ST-9', '3'], box.wt);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe('branch: slice/ST-9/3\nbase: slice/ST-9/2\n');
  expect(gitRun(box.wt, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe('1');
  expect(changedBy(box.wt, 'HEAD')).toEqual(['accord/tickets/ST-9/slices/3.md']);
  expect(recordAt(box.wt, 'HEAD', '3')).toBe(`## Slices\n- slice 2 pr #20\n- slice 2 pr #21 (closed)\n- slice 3 start ${tip}\n`);
  expect(linkOf(box.wt, 2)).toBe(20);
}, 120_000);

it("risk:regression (the #512 flow) gh lists only #21 CLOSED, holding: it is recorded marked with a note, and a pull request linked later takes its place although its number is lower", async () => {
  const { box, tip } = await sliceTwoBuilt();
  listsAndViews([{ number: 21, state: 'CLOSED', headRefOid: tip }], { 20: tip });
  const r = await run(['worktree', 'slice', 'ST-9', '3'], box.wt);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe("note: slice 2's pull request #21 is closed; it is recorded as closed, and a pull request linked later takes its place\nbranch: slice/ST-9/3\nbase: slice/ST-9/2\n");
  expect(recordAt(box.wt, 'HEAD', '3')).toBe(`## Slices\n- slice 2 pr #21 (closed)\n- slice 3 start ${tip}\n`);
  expect(linkOf(box.wt, 2)).toBe(21);
  const linked = await run(['pr', 'link', 'ST-9', '--slice', '2', '20'], box.wt);
  expect(linked.code, linked.out + linked.err).toBe(0);
  expect(linked.out).toContain('linked: slice 2 of ST-9 -> #20\n');
  expect(read(box.wt, 'accord/tickets/ST-9/slices/3.md')).toContain('- slice 2 pr #20\n');
  expect(linkOf(box.wt, 2)).toBe(20);
}, 180_000);
