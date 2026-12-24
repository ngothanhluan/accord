// The stage times of a ticket as `accord show <id> --json` and the dashboard's `currentDetail` carry them, over a real git history with fixed author times.
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { laneTicket, PLAN, ready } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const BASE = Date.parse('2026-03-01T08:00:00Z') / 1000;
/** The moment `m` minutes after the claim. */
const at = (m: number): Date => new Date((BASE + m * 60) * 1000);

const TICKET = 'accord/tickets/T-1.md';
const PLAN_FILE = 'accord/tickets/T-1/plan.md';
const LEDGER = 'accord/tickets/T-1/ledger.md';

/** The ticket as `accord approve` and `accord gate ready` leave it. */
function approvedTicket(): string {
  const files: Files = {};
  ready(files, 'T-1');
  return files[TICKET];
}

/** Writes `files` and commits them `m` minutes after the claim; returns the new HEAD. */
function step(repo: string, m: number, subject: string, files: Record<string, string> = {}): string {
  writeFiles(repo, files);
  return commitMsg(repo, subject, at(m), true);
}

/** A lane sandbox on `main` with `origin/main` there, an unapproved T-1, then the ticket's branch `t/T-1`. */
function branchRepo(extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ [TICKET]: laneTicket('T-1'), [PLAN_FILE]: '', ...extra });
  commitMsg(repo, 'chore: base', at(-60));
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  return repo;
}

const ledger = (shas: string[]): string => '## Tasks\n' + shas.map((s, i) => `- task ${i + 1} done ${s.slice(0, 12)}\n`).join('');

/** One task: its commit at `m`, then the ledger line naming it, recorded a few seconds later. */
function task(repo: string, m: number, n: number, done: string[]): void {
  done.push(step(repo, m, `task ${n}: T-1`, { 'src/export.ts': `export const write = ${n + 1};\n` }));
  step(repo, m + 0.25, `ledger: T-1 task ${n}`, { [LEDGER]: ledger(done) });
}

/**
 * Claim at 0, approval at 30, plan ready at 50, then the build: a commit at 100, task 1 at 150, its ledger line just after, nothing for 5 h 33, task 2 at 525.
 * The build is 2 h 22 of work and 5 h 33 with no commits.
 */
function built(repo: string, subjects: { claim: string; ready: string } = { claim: 'claim: T-1', ready: 'plan: T-1 ready' }): string {
  step(repo, 0, subjects.claim);
  step(repo, 30, 'intent: T-1', { [TICKET]: approvedTicket() });
  step(repo, 50, subjects.ready, { [PLAN_FILE]: PLAN });
  const done: string[] = [];
  step(repo, 100, 'wip: T-1', { 'src/export.ts': 'export const write = 10;\n' });
  task(repo, 150, 1, done);
  step(repo, 483.25, 'wip: T-1 again',{ 'src/export.ts': 'export const write = 11;\n' });
  task(repo, 525, 2, done);
  return repo;
}

type Entry = { stage: string; text: string };
const timesIn = (out: string): Entry[] | undefined => (JSON.parse(out) as { stageTimes?: Entry[] }).stageTimes;
const BUILD: Entry = { stage: 'build', text: '~2h22 (+5h33 no commits)' };

async function show(repo: string): Promise<Entry[] | undefined> {
  const r = await run(['show', 'T-1', '--json'], repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  return timesIn(r.out);
}

it('risk:regression show json and the dashboard current detail say how long the finished build took', async () => {
  const repo = built(branchRepo());
  try {
    const entries = await show(repo);
    expect(entries?.find((e) => e.stage === 'build')).toEqual(BUILD);
    const dashboard = await run(['dashboard', '--json', '--no-fetch'], repo);
    expect(dashboard.code).toBe(0);
    const parsed = JSON.parse(dashboard.out) as { current?: string; currentDetail?: { stageTimes?: Entry[] } };
    expect(parsed.current).toBe('T-1');
    expect(parsed.currentDetail?.stageTimes).toEqual(entries);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket with no claim commit has no stage times, and the text of show has none either way', async () => {
  const unclaimed = built(branchRepo(), { claim: 'chore: start', ready: 'plan: T-1 ready' });
  const claimed = built(branchRepo());
  try {
    expect(await show(unclaimed)).toBeUndefined();
    const before = await run(['show', 'T-1'], unclaimed);
    const after = await run(['show', 'T-1'], claimed);
    expect(after.code).toBe(0);
    // the two repositories differ in the claim subject alone, and the text form reads no commit time
    expect(after.out).toBe(before.out);
  } finally {
    cleanup(unclaimed);
    cleanup(claimed);
  }
}, 120_000);
