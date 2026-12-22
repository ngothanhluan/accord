// Each slice of a plan that spans repositories has its own stage. A slice built in another repository is at build while one of its tasks is open and at verify once its pull request is known from a record (a ledger
// `pr` line, or the `PR:` or `Merged:` line of its verification group); a slice of this repository is judged by its own tasks and review, whose rounds start after the slices before it; anything git or the records cannot
// decide is no stage, and the whole ticket's stage stands. `accord anchor` names the stage file from it and `accord worktree sync` judges the claim branch's slice by it. Real git in temporary sandboxes.
import { existsSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { approvedHash, loadSnapshot, setFrontmatterKey } from '@accord-dev/accord-core';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { loadFromFs } from '../src/load/fs.js';
import { sliceStageOf } from '../src/load/slice-stage.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { reviewText } from './helpers/review-budget.js';

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const TASKS = [task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 1), task(3, 'src/c.ts', 2), task(4, 'src/d.ts', 2)];
// slice 1 is built in the web repository, slice 2 is the claim branch's, slice 3 stacks on it
const SLICES = ['## Slice 1: Export', 'repo: web', 'tasks: 1, 2', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 3', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 4', 'covers: @ac-2', ''].join('\n');
const PLAN = ['---', 'baseline: abc1234', '---', '', '# Plan', '', ...TASKS, SLICES].join('\n');

const ledger = (done: number[], pr?: string): string => '## Tasks\n' + done.map((n) => `- task ${n} done abc1234\n`).join('') + (pr === undefined ? '' : `\n## Slices\n${pr}\n`);
const REFUSAL = (who: string, stage: string): string => `${who} is at stage ${stage}, and accord worktree sync runs only at verify, after review - nothing was merged\n`;
const GROUP = (lines: string[]): string => ['## Repository web', '', 'Suite: passed node -e "process.exit(0)"', '', 'Slice: 1', ...lines, ''].join('\n');

interface Box {
  main: string;
  wt: string;
}
const boxes: string[] = [];
afterEach(() => {
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

interface Options {
  done?: number[];
  /** The `## Slices` line of the ledger, as `- slice 1 pr #9 web`. */
  pr?: string;
  /** The text of verification.md. */
  verification?: string;
  /** The text of review.md, committed after the slice's work; a function gets the sha of that work. */
  review?: string | ((work: string) => string);
  /** The `verified:` ticks of the ticket. */
  verified?: string;
}

/** An approved ticket ST-9 whose plan (slices as above) is committed ready on t/ST-9 with the ledger lines and records of `o`, all committed. */
function sandbox(o: Options = {}): Box {
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-sr-remote-')));
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  boxes.push(remote);
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-sr-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  let ticket = laneTicket('ST-9', { frontmatter: o.verified === undefined ? [] : [`verified: [${o.verified}]`] });
  ticket = setFrontmatterKey(ticket, 'approved_hash', approvedHash(loadSnapshot({ files: { 'accord/config.yml': CONFIG, 'accord/tickets/ST-9.md': ticket }, tree: [] }).tickets['ST-9']));
  writeFiles(main, { 'accord/config.yml': CONFIG, '.gitignore': 'reports/\n', 'accord/tickets/ST-9.md': ticket, 'src/a.ts': 'a\n' });
  commitMsg(main, 'base');
  gitRun(main, 'remote', 'add', 'origin', remote);
  gitRun(main, 'push', '-q', '-u', 'origin', 'main');
  gitRun(main, 'remote', 'set-head', 'origin', 'main');
  const wt = `${main}-st-9`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/ST-9', wt, 'main');
  commitMsg(wt, 'claim: ST-9', undefined, true);
  writeFiles(wt, { 'accord/tickets/ST-9/plan.md': PLAN });
  commitMsg(wt, 'plan: ST-9 ready');
  writeFiles(wt, {
    'src/a.ts': 'a1\n',
    'accord/tickets/ST-9/ledger.md': ledger(o.done ?? [], o.pr),
    ...(o.verification === undefined ? {} : { 'accord/tickets/ST-9/verification.md': o.verification }),
  });
  const work = commitMsg(wt, 'slice work');
  if (o.review !== undefined) {
    writeFiles(wt, { 'accord/tickets/ST-9/review.md': typeof o.review === 'string' ? o.review : o.review(work) });
    commitMsg(wt, 'review: ST-9');
  }
  return { main, wt };
}

/** A commit on origin's main the ticket branch does not hold. */
function pushMain(box: Box, file: string): void {
  writeFiles(box.main, { [file]: file + '\n' });
  commitMsg(box.main, file);
  gitRun(box.main, 'push', '-q', 'origin', 'main');
}

const head = (dir: string): string => gitRun(dir, 'rev-parse', 'HEAD').trim();
const stageFile = (out: string): string | undefined => /^Stage file: (.+)$/m.exec(out)?.[1];
const anchorFile = async (box: Box): Promise<string | undefined> => stageFile((await run(['anchor', 'ST-9'], box.wt)).out);
/** The stage of one slice as the host reads it. */
const stageOf = (box: Box, n: number, tasks: number[], claim: boolean) => sliceStageOf(box.wt, loadSnapshot(loadFromFs(box.wt)), 'ST-9', { n, tasks, claim });

it('risk:regression a slice built in another repository is at build while one of its tasks is open, and the anchor names build.md', async () => {
  const box = sandbox({ done: [1] });
  expect(stageOf(box, 1, [1, 2], false)).toBe('build');
  const anchor = await run(['anchor', 'ST-9'], box.wt);
  expect(anchor.code, anchor.err).toBe(0);
  expect(anchor.out).toContain('Slice: 1 of 3 in repository web');
  expect(stageFile(anchor.out)).toBe('build.md');
}, 120_000);

it('risk:regression a slice of another repository is at verify once its pull request is known from the ledger or from its verification group, and the anchor names verify.md', async () => {
  const records: [string, Options][] = [
    ['the ledger pr line', { pr: '- slice 1 pr #9 web' }],
    ['the group PR line', { verification: GROUP(['PR: #9']) }],
    ['the group Merged line', { verification: GROUP([`Merged: ${'a'.repeat(40)}`]) }],
  ];
  for (const [what, o] of records) {
    const box = sandbox({ done: [1, 2], ...o });
    expect(stageOf(box, 1, [1, 2], false), what).toBe('verify');
    expect(await anchorFile(box), what).toBe('verify.md');
  }
}, 240_000);

it('risk:regression a slice of another repository with every task done and no pull request record has no stage of its own: the whole ticket stage stands and the anchor names build.md', async () => {
  const box = sandbox({ done: [1, 2], verification: GROUP(['Verified head: ' + 'b'.repeat(40)]) });
  expect(stageOf(box, 1, [1, 2], false)).toBeUndefined();
  expect(await anchorFile(box)).toBe('build.md');
  // a pull request line of another slice or another repository names nothing for this one
  const other = sandbox({ done: [1, 2], pr: '- slice 2 pr #9' });
  expect(stageOf(other, 1, [1, 2], false)).toBeUndefined();
}, 180_000);

it('risk:regression a slice of this repository in a plan that spans repositories is judged as a later slice is, never as the claim branch alone: a record with no round is at review', async () => {
  // slice 1 (web) is verified, so slice 2, the claim branch's first slice of this repository, is the slice in work
  const box = sandbox({ done: [1, 2, 3], pr: '- slice 1 pr #9 web', verified: 'ac-1', review: 'verdict: converged\n' });
  // the claim flag the old sync passed says "every round of review.md is the slice's own", which a plan with a slice in another repository cannot say
  expect(stageOf(box, 2, [3], true)).toBe('review');
  expect(stageOf(box, 2, [3], false)).toBe('review');
  const anchor = await run(['anchor', 'ST-9'], box.wt);
  expect(anchor.out).toContain('Slice: 2 of 3');
  expect(stageFile(anchor.out)).toBe('review.md');
  // a slice with an open task is at build whatever review.md holds
  expect(stageOf(sandbox({ done: [1, 2], verified: 'ac-1', review: 'verdict: converged\n' }), 2, [3], true)).toBe('build');
}, 240_000);

it('risk:regression a plan with no slice in another repository keeps the claim branch reading: slice 1 with a converged verdict is at verify', async () => {
  const sameRepo = PLAN.replace('repo: web\n', '');
  expect(sameRepo).not.toBe(PLAN);
  const box = sandbox({ done: [1, 2], review: 'verdict: converged\n' });
  writeFiles(box.wt, { 'accord/tickets/ST-9/plan.md': sameRepo });
  commitMsg(box.wt, 'plan: ST-9 ready');
  expect(stageOf(box, 1, [1, 2], true)).toBe('verify');
  expect(await anchorFile(box)).toBe('verify.md');
}, 120_000);

/** A review.md of one round that names the work commit as its head and ends in a converged verdict. */
const reviewed = (work: string): string => reviewText([{ lines: [], head: work }], 'verdict: converged\n', true);

it('risk:regression worktree sync on the claim branch of a plan that spans repositories proceeds once its slice is at verify, instead of refusing with the whole ticket stage', async () => {
  const box = sandbox({ done: [1, 2, 3], pr: '- slice 1 pr #9 web', verified: 'ac-1', review: reviewed });
  // slice 3's task is still open, so the whole ticket is at build; slice 2, the claim branch's, is reviewed
  expect(await anchorFile(box)).toBe('verify.md');
  pushMain(box, 'next.txt');
  const r = await run(['worktree', 'sync', 'ST-9'], box.wt);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(existsSync(join(box.wt, 'next.txt'))).toBe(true);
  expect(gitRun(box.wt, 'status', '--porcelain')).toBe('');
}, 240_000);

it('risk:regression worktree sync on the claim branch of a plan that spans repositories names the slice and its stage while a task of that slice is open or it has no review round', async () => {
  const open = sandbox({ done: [1, 2], pr: '- slice 1 pr #9 web', verified: 'ac-1', review: reviewed });
  pushMain(open, 'next.txt');
  const before = head(open.wt);
  const a = await run(['worktree', 'sync', 'ST-9'], open.wt);
  expect([a.code, a.out, a.err]).toEqual([2, '', REFUSAL('slice 2 of ST-9', 'build')]);
  expect(head(open.wt)).toBe(before);

  // the converged verdict of a record with no round is nobody's review: in this plan it says nothing of slice 2
  const unreviewed = sandbox({ done: [1, 2, 3], pr: '- slice 1 pr #9 web', verified: 'ac-1', review: 'verdict: converged\n' });
  pushMain(unreviewed, 'next.txt');
  const tip = head(unreviewed.wt);
  const b = await run(['worktree', 'sync', 'ST-9'], unreviewed.wt);
  expect([b.code, b.out, b.err]).toEqual([2, '', REFUSAL('slice 2 of ST-9', 'review')]);
  expect(head(unreviewed.wt)).toBe(tip);
  expect(existsSync(join(unreviewed.wt, 'next.txt'))).toBe(false);
}, 240_000);
