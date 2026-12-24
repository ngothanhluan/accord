// The stage times of a ticket as `accord show <id> --json` and the dashboard's `currentDetail` carry them, over a real git history with fixed author times.
import { expect, it, vi } from 'vitest';
import { laneRHash, loadSnapshot, setFrontmatterKey } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { readStageTimes } from '../src/load/stage-times.js';
import { countedSync } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG, gateReadyIn, LANE_BODY, LANE_S_BODY, laneTicket, PLAN, ready } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const BASE = Date.parse('2026-03-01T08:00:00Z') / 1000;
/** The moment `m` minutes after the claim. */
const at = (m: number): Date => new Date((BASE + m * 60) * 1000);

const TICKET = 'accord/tickets/T-1.md';
const PLAN_FILE = 'accord/tickets/T-1/plan.md';
const LEDGER = 'accord/tickets/T-1/ledger.md';
const REVIEW = 'accord/tickets/T-1/review.md';
const SECOND = 1 / 60;

/** The body holds a line of prose that reads like the approval key: only the frontmatter key may end the intent stage. */
const BODY = LANE_BODY + '\n## Notes\napproved_hash: fnv1a64:1111111111111111\n';

/** The ticket as `accord approve` and `accord gate ready` leave it. */
function approvedTicket(): string {
  const files: Files = {};
  ready(files, 'T-1', { body: BODY });
  return files[TICKET];
}

/** Writes `files` and commits them `m` minutes after the claim; returns the new HEAD. */
function step(repo: string, m: number, subject: string, files: Record<string, string> = {}): string {
  writeFiles(repo, files);
  return commitMsg(repo, subject, at(m), true);
}

/** A lane sandbox on its first branch with `origin/main` there, an unapproved T-1, then the ticket's branch `t/T-1`. */
function branchRepo(extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ [TICKET]: laneTicket('T-1'), [PLAN_FILE]: '', ...extra });
  commitMsg(repo, 'chore: base', at(-60));
  // the dashboard refuses a clone with no user.email, and a CI runner has no global one
  gitRun(repo, 'config', 'user.email', 'fixture@example.invalid');
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  return repo;
}

const ledger = (shas: string[]): string => '## Tasks\n' + shas.map((s, i) => `- task ${i + 1} done ${s.slice(0, 12)}\n`).join('');

/** One task: its commit at `m`, then the ledger line naming it, recorded a second later. */
function task(repo: string, m: number, n: number, done: string[]): void {
  done.push(step(repo, m, `task ${n}: T-1`, { 'src/export.ts': `export const write = ${n + 1};\n` }));
  step(repo, m + SECOND, `ledger: T-1 task ${n}`, { [LEDGER]: ledger(done) });
}

interface Subjects {
  claim: string;
  ready: string;
}
const OWN: Subjects = { claim: 'claim: T-1', ready: 'plan: T-1 ready' };

/**
 * Claim at 0, approval at 30 (rewritten at 40 and 45), plan ready at 50, then the build: a commit at 100, task 1 at 150, nothing for 5 h 33, task 2 at 525.5.
 * A claim and a plan-ready commit of the ticket T-10 stand beside them. Stops after task 1 when `tasks` is 1.
 */
function built(repo: string, subjects: Subjects = OWN, tasks = 2): string {
  step(repo, -30, 'claim: T-10');
  step(repo, 0, subjects.claim);
  step(repo, 10, 'docs: T-1 notes', { [TICKET]: laneTicket('T-1', { body: BODY }) });
  step(repo, 30, 'intent: T-1', { [TICKET]: approvedTicket() });
  step(repo, 40, 'docs: T-1 withdraw', { [TICKET]: setFrontmatterKey(approvedTicket(), 'approved_hash', 'fnv1a64:0000000000000000') });
  step(repo, 45, 'docs: T-1 approve again', { [TICKET]: approvedTicket() });
  step(repo, 50, subjects.ready, { [PLAN_FILE]: PLAN });
  step(repo, 55, 'plan: T-10 ready');
  const done: string[] = [];
  step(repo, 100, 'wip: T-1', { 'src/export.ts': 'export const write = 10;\n' });
  task(repo, 150, 1, done);
  if (tasks === 1) return repo;
  step(repo, 483.1, 'wip: T-1 again', { 'src/export.ts': 'export const write = 11;\n' });
  task(repo, 525.5, 2, done);
  return repo;
}

const round = (n: number, head: string): string => `\n## Round ${n} head ${head.slice(0, 12)}\n\nNo findings\n\nverdict: converged\n`;

/** Review: a verdict at 535 and a second round with its verdict at 545.75. */
function reviewed(repo: string): string {
  const first = 'Round record: 2\n' + round(1, gitRun(repo, 'rev-parse', 'HEAD').trim());
  const head = step(repo, 535, 'review: T-1', { [REVIEW]: first });
  step(repo, 545.75, 'review: T-1 again', { [REVIEW]: first + round(2, head) });
  return repo;
}

/** Verify at 600.75; then a rebind at 700 and 701 writes the same hash line a second time. */
function verified(repo: string): string {
  let text = approvedTicket();
  const hash = /^ac_hash: "?([^"\r\n]+)"?$/m.exec(text)?.[1] as string;
  text = setFrontmatterKey(text, 'verified', ['ac-1', 'ac-2']);
  const ticked = setFrontmatterKey(text, 'verified_hash', hash);
  step(repo, 600.75, 'verify: T-1', { [TICKET]: ticked });
  step(repo, 700, 'verify: T-1 unbind', { [TICKET]: text });
  step(repo, 701, 'verify: T-1 rebound after rebase', { [TICKET]: ticked });
  return repo;
}

const whole = (repo: string, subjects: Subjects = OWN): string => verified(reviewed(built(repo, subjects)));

type Entry = { stage: string; text: string };
const timesIn = (out: string): Entry[] | undefined => (JSON.parse(out) as { stageTimes?: Entry[] }).stageTimes;

const INTENT: Entry = { stage: 'intent', text: '~30m' };
const PLANNED: Entry = { stage: 'plan', text: '~20m' };
const BUILD: Entry = { stage: 'build', text: '~2h22 (+5h33 no commits)' };
const REVIEWING: Entry = { stage: 'review', text: '~20m' };
const VERIFY: Entry = { stage: 'verify', text: '~55m' };
const ALL = [INTENT, PLANNED, BUILD, REVIEWING, VERIFY];

async function show(repo: string): Promise<Entry[] | undefined> {
  const r = await run(['show', 'T-1', '--json'], repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  return timesIn(r.out);
}

/** Builds a repository, hands it to `body` and removes it. */
async function inRepo(extra: Record<string, string>, body: (repo: string) => Promise<void>): Promise<void> {
  const repo = branchRepo(extra);
  try {
    await body(repo);
  } finally {
    cleanup(repo);
  }
}

const LIMIT = 180_000;

it('risk:regression show json and the dashboard current detail say how long the finished build took', async () => {
  await inRepo({}, async (repo) => {
    built(repo);
    const entries = await show(repo);
    expect(entries?.find((e) => e.stage === 'build')).toEqual(BUILD);
    const dashboard = await run(['dashboard', '--json', '--no-fetch'], repo);
    expect(dashboard.code).toBe(0);
    const parsed = JSON.parse(dashboard.out) as { current?: string; currentDetail?: { stageTimes?: Entry[] } };
    expect(parsed.current).toBe('T-1');
    expect(parsed.currentDetail?.stageTimes).toEqual(entries);
  });
}, LIMIT);

it('risk:regression a ticket with no claim commit has no stage times, and the text of show has none either way', async () => {
  await inRepo({}, async (unclaimed) => {
    built(unclaimed, { claim: 'chore: start', ready: OWN.ready });
    await inRepo({}, async (claimed) => {
      built(claimed);
      expect(await show(unclaimed)).toBeUndefined();
      const before = await run(['show', 'T-1'], unclaimed);
      const after = await run(['show', 'T-1'], claimed);
      expect(after.code).toBe(0);
      // the two repositories differ in the claim subject alone, and the text form reads no commit time
      expect(after.out).toBe(before.out);
    });
  });
}, LIMIT);

it('risk:regression a lane M ticket from claim to verify has a figure per finished stage, none for the stage in work, and keeps them across a rebase', async () => {
  await inRepo({}, async (repo) => {
    const main = gitRun(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/main', 'refs/heads/master').trim().split('\n')[0];
    step(repo, 0, 'claim: T-1');
    // at intent nothing is finished
    expect(await show(repo)).toBeUndefined();
    gitRun(repo, 'reset', '-q', '--hard', main);

    built(repo, OWN, 1);
    expect(await show(repo)).toEqual([INTENT, PLANNED]);
    const done = [gitRun(repo, 'log', '-1', '--format=%H', '--grep=^task 1: T-1$').trim()];
    step(repo, 483.1, 'wip: T-1 again', { 'src/export.ts': 'export const write = 11;\n' });
    task(repo, 525.5, 2, done);
    expect(await show(repo)).toEqual([INTENT, PLANNED, BUILD]);
    reviewed(repo);
    expect(await show(repo)).toEqual([INTENT, PLANNED, BUILD, REVIEWING]);
    verified(repo);
    expect(await show(repo)).toEqual(ALL);

    // the default branch moves and the branch is rebased onto it: the committer times are now, and the ledger still names the old commits
    gitRun(repo, 'switch', '-q', main);
    commitMsg(repo, 'chore: main moves', at(900), true);
    gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    gitRun(repo, 'switch', '-q', 't/T-1');
    const before = gitRun(repo, 'rev-parse', 'HEAD').trim();
    gitRun(repo, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', '-c', 'commit.gpgsign=false', 'rebase', '-q', main);
    expect(gitRun(repo, 'rev-parse', 'HEAD').trim()).not.toBe(before);
    expect(await show(repo)).toEqual(ALL);
  });
}, LIMIT);

it('risk:data-loss an approval the default branch already holds leaves intent blank and is not timed to a later one', async () => {
  // the branch takes the approval away and approves again
  await inRepo({ [TICKET]: approvedTicket() }, async (repo) => {
    built(repo);
    expect(await show(repo)).toEqual([BUILD]);
  });
  // the branch only approves again, hours after the build
  await inRepo({ [TICKET]: approvedTicket() }, async (repo) => {
    step(repo, 0, 'claim: T-1');
    step(repo, 20, 'plan: T-1 ready', { [PLAN_FILE]: PLAN });
    const done: string[] = [];
    task(repo, 60, 1, done);
    task(repo, 100, 2, done);
    step(repo, 360, 'docs: T-1 amend', { [TICKET]: setFrontmatterKey(approvedTicket(), 'approved_hash', 'fnv1a64:0000000000000000') });
    step(repo, 370, 'docs: T-1 approve again', { [TICKET]: approvedTicket() });
    expect(await show(repo)).toEqual([{ stage: 'build', text: '~1h20' }]);
  });
  // lane R approves by its ac_hash
  const laneR = laneTicket('T-1', { lane: 'R', body: '## Question\nWhich csv dialect do the owners use?\n' });
  const loaded = loadSnapshot({ files: { 'accord/config.yml': CONFIG, [TICKET]: laneR }, tree: [TICKET] });
  const bound = setFrontmatterKey(laneR, 'ac_hash', laneRHash(loaded.tickets['T-1']) as string);
  await inRepo({ [TICKET]: bound }, async (repo) => {
    step(repo, 0, 'claim: T-1');
    step(repo, 200, 'ticket: T-1 amend', { [TICKET]: setFrontmatterKey(laneR, 'ac_hash', 'fnv1a64:0000000000000000') });
    step(repo, 210, 'ticket: T-1 bound again', { [TICKET]: bound });
    expect(await show(repo)).toBeUndefined();
  });
}, LIMIT);

// git prints every `-` line before the first `+` line when all lines of a file change, so a removed line is judged by the frontmatter of the old file
it('risk:data-loss a re-approval that changes the line endings too is not timed as the first approval', async () => {
  await inRepo({ [TICKET]: setFrontmatterKey(approvedTicket(), 'approved_hash', 'fnv1a64:0000000000000000') }, async (repo) => {
    gitRun(repo, 'config', 'core.autocrlf', 'false');
    step(repo, 0, 'claim: T-1');
    step(repo, 20, 'plan: T-1 ready', { [PLAN_FILE]: PLAN });
    const done: string[] = [];
    task(repo, 60, 1, done);
    task(repo, 100, 2, done);
    step(repo, 370, 'docs: T-1 approve again', { [TICKET]: approvedTicket().replace(/\r?\n/g, '\r\n') });
    expect(await show(repo)).toEqual([{ stage: 'build', text: '~1h20' }]);
  });
}, LIMIT);

it("risk:parsing a team's claim and plan-ready subjects are recognised, the current ones and a legacy one", async () => {
  const config = [
    CONFIG.trimEnd(),
    'commits:',
    '  subjects:',
    '    claim: "chore({id}): claim"',
    '    plan_ready: "chore({id}): plan ready"',
    '  legacy_subjects:',
    '    claim: ["take {id}"]',
    '    plan_ready: ["planned {id}"]',
    '',
  ].join('\n');
  for (const subjects of [{ claim: 'chore(T-1): claim', ready: 'chore(T-1): plan ready' }, { claim: 'take T-1', ready: 'planned T-1' }]) {
    await inRepo({ 'accord/config.yml': config }, async (repo) => {
      built(repo, subjects);
      expect(await show(repo), subjects.claim).toEqual([INTENT, PLANNED, BUILD]);
    });
  }
}, LIMIT);

it('risk:data-loss a missing plan-ready commit and a squash merge leave the figures blank, never guessed', async () => {
  await inRepo({}, async (repo) => {
    const main = gitRun(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/main', 'refs/heads/master').trim().split('\n')[0];
    whole(repo, { claim: OWN.claim, ready: 'plan: T-1 draft' });
    // the plan stage has no end, so it and the build after it have no figure
    expect(await show(repo)).toEqual([INTENT, REVIEWING, VERIFY]);
    gitRun(repo, 'switch', '-q', main);
    gitRun(repo, 'merge', '-q', '--squash', 't/T-1');
    commitMsg(repo, 'feat: T-1', at(900));
    gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    expect(await show(repo)).toBeUndefined();
  });
}, LIMIT);

it('risk:complex-branching a stage that is turned off has no figure and the next one starts where the one before it ended', async () => {
  const config = CONFIG.trimEnd() + '\nstrictness:\n  stages:\n    M:\n      review: off\n';
  await inRepo({ 'accord/config.yml': config }, async (repo) => {
    whole(repo);
    expect(await show(repo)).toEqual([INTENT, PLANNED, BUILD, { stage: 'verify', text: '~1h15' }]);
  });
}, LIMIT);

it('risk:regression a lane S ticket has intent, build and review, and a lane R ticket intent only', async () => {
  const laneS = laneTicket('T-1', { lane: 'S', body: LANE_S_BODY + '\n## Scope\nsrc/export.ts\n' });
  await inRepo({ [TICKET]: laneS }, async (repo) => {
    const files: Files = { 'accord/config.yml': CONFIG, [TICKET]: laneS };
    expect(gateReadyIn(files, 'T-1')).toBe('pass');
    step(repo, 0, 'claim: T-1');
    step(repo, 20, 'ticket: T-1 understood', { [TICKET]: files[TICKET] });
    const head = step(repo, 50, 'change: T-1', { 'src/export.ts': 'export const write = 2;\n' });
    step(repo, 65, 'review: T-1', { [REVIEW]: 'Round record: 2\n' + round(1, head) });
    expect(await show(repo)).toEqual([{ stage: 'intent', text: '~20m' }, { stage: 'build', text: '~30m' }, { stage: 'review', text: '~15m' }]);
  });
  const laneR = laneTicket('T-1', { lane: 'R', body: '## Question\nWhich csv dialect do the owners use?\n' });
  await inRepo({ [TICKET]: laneR }, async (repo) => {
    const loaded = loadSnapshot({ files: { 'accord/config.yml': CONFIG, [TICKET]: laneR }, tree: [TICKET] });
    step(repo, 0, 'claim: T-1');
    step(repo, 15, 'ticket: T-1 question', { [TICKET]: setFrontmatterKey(laneR, 'ac_hash', laneRHash(loaded.tickets['T-1']) as string) });
    expect(await show(repo)).toEqual([{ stage: 'intent', text: '~15m' }]);
  });
}, LIMIT);

it('risk:security an id that is no safe id and a ticket still at intent start no git process', async () => {
  await inRepo({}, async (repo) => {
    step(repo, 0, 'claim: T-1');
    const loaded = loadSnapshot({ files: { 'accord/config.yml': CONFIG, [TICKET]: laneTicket('T-1') }, tree: [TICKET] });
    for (const id of ['--all', ':(glob)*', '../T-1']) {
      const snapshot = { ...loaded, tickets: { [id]: loaded.tickets['T-1'] } } as RepoSnapshot;
      const read = countedSync(() => readStageTimes(repo, snapshot, id, 'refs/heads/main'));
      expect(read.value, id).toEqual([]);
      expect(read.argv, id).toEqual([]);
    }
    const atIntent = countedSync(() => readStageTimes(repo, loaded, 'T-1', 'refs/heads/main'));
    expect(atIntent.value).toEqual([]);
    expect(atIntent.argv).toEqual([]);
  });
}, LIMIT);
