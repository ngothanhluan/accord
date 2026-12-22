// Phase 22 D-04, WR-01: a slice's start must be committed, so CI and a fresh clone can read it (the local index `<git common dir>/accord/slices` is in neither). `accord worktree slice <id> <n>` writes
// `- slice <n> start <sha>` under `## Slices` of the record file of the branch it runs on (`slices/<n>.md`, or `slices/claim.md` on the claim branch) and commits that one file alone; it never writes ledger.md.
// D-04a (outcome unchanged): when ledger.md or the record file already holds a person's change, the line is written and left uncommitted; a done ticket's record is never written. Real git in temporary sandboxes.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { loadSnapshot, REPOS_FROM, startOf, workOf } from '@accord-dev/accord-core';
import { loadFromFs } from '../src/load/fs.js';
import { claimedUnder, cleanup, commitAll, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { doneTicket, verifyStage } from './helpers/worktree.js';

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
