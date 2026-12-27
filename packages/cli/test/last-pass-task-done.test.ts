// Phase 10 D-14 and 10-ac-24: for a ticket claimed at or after 0.24.0, `accord task-done <id> <n>` takes the test report of the executor's own run as fresh when it was written after the author time of the task's last commit,
// even when HEAD's committer time is later (a merge or the ledger moved it), so the session runs no test again; a report older than that commit is refused, naming the report and the commit. A ticket claimed under 0.23.1 keeps the
// rule of b4477211: the report newer than HEAD's commit (10-ac-11). Real git; the CLI runs no test command.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { claimedUnder, cleanup, gitRun, makeLaneRepo, writeFiles, run } from './helpers/repo.js';
import { junit, REPORT, writeReport } from '../../../test/helpers/lane.js';

const ID = 'T-1';
const LEDGER = (repo: string): string => join(repo, 'accord', 'tickets', ID, 'ledger.md');
const sec = (s: number): Date => new Date(s * 1000);
const touch = (file: string, s: number): void => utimesSync(file, sec(s), sec(s));

/** A commit whose author time is `author` and whose committer time is `committer`, as a rebase or a merge leaves one (the author time is kept, the committer time moves). */
function commitAt(repo: string, text: string, author: number, committer: number): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-msg-'));
  try {
    const file = join(folder, 'msg.txt');
    writeFileSync(file, text + '\n');
    gitRun(repo, 'add', '-A');
    execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-F', file, '--cleanup=verbatim'], {
      cwd: repo,
      env: { ...process.env, GIT_AUTHOR_DATE: `@${author} +0000`, GIT_COMMITTER_DATE: `@${committer} +0000` },
    });
    return gitRun(repo, 'rev-parse', 'HEAD').trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

interface Built {
  repo: string;
  /** The first twelve characters of HEAD, the last commit of the checkout (its author time is the task's). */
  head: string;
}

/**
 * A lane M ticket claimed under `pin` whose task 2 was committed at author and committer time T (two minutes ago), the test report written at T + `reportAt` and the executor report just after it, then a later commit (the
 * ledger of another task) whose author time is T and whose committer time is T + 60: HEAD's committer time is later than the report, the task's last commit is not.
 */
function built(pin: string, o: { reportAt: number; cases?: Record<string, 'passed' | 'failed'> }): Built {
  const repo = makeLaneRepo({ [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed', ...o.cases }) });
  claimedUnder(repo, pin, ID);
  const t = Math.floor(Date.now() / 1000) - 600;
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  commitAt(repo, 'feat: task 2 escapes commas', t, t);
  writeReport(repo, ID, 2);
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': ['# Ledger', '', '## Rulings', '', '## Tasks', ''].join('\n') });
  commitAt(repo, 'accord: ledger', t, t + 60);
  // commits leave the files' times alone; the two reports are set last
  touch(join(repo, REPORT), t + o.reportAt);
  touch(join(repo, '.accord-reports', ID, 'task-2.md'), t + 6);
  return { repo, head: gitRun(repo, 'rev-parse', 'HEAD').trim().slice(0, 12) };
}

it('risk:regression task-done records a task whose executor ran the tests after its last commit, though HEAD was committed a minute later (10-ac-24, D-14)', async () => {
  const b = built('0.24.0', { reportAt: 5 });
  try {
    const r = await run(['task-done', ID, '2'], b.repo);
    expect({ code: r.code, out: r.out }).toEqual({ code: 0, out: `recorded task 2 done at ${b.head} in accord/tickets/T-1/ledger.md\n` });
    expect(existsSync(LEDGER(b.repo))).toBe(true);
  } finally {
    cleanup(b.repo);
  }
}, 120_000);

it('risk:regression task-done refuses a report written before the last commit of the task, naming the report and the commit, and records nothing (10-ac-24, D-14)', async () => {
  const b = built('0.24.0', { reportAt: -5 });
  try {
    const r = await run(['task-done', ID, '2'], b.repo);
    expect(r.code, r.out + r.err).toBe(1);
    expect(r.out).toBe(`task 2 of ${ID} is not done:\n  reports/junit.xml was written before the last commit ${b.head} of the task: the executor runs the tests after its last commit\nnext: run the tests the brief names, then run the same accord task-done T-1 2 command again\n`);
    expect(gitRun(b.repo, 'status', '--porcelain', '--', 'accord/tickets/T-1/ledger.md').trim()).toBe('');
  } finally {
    cleanup(b.repo);
  }
}, 120_000);

it('risk:regression task-done refuses a fresh report in which a verify case fails, naming the case (10-ac-24, D-14)', async () => {
  const b = built('0.24.0', { reportAt: 5, cases: { 'export#escapes-commas': 'failed' } });
  try {
    const r = await run(['task-done', ID, '2'], b.repo);
    expect({ code: r.code, out: r.out }).toEqual({ code: 1, out: `task 2 of ${ID} is not done:\n  export#escapes-commas is recorded failed in reports/junit.xml\nnext: dispatch one fresh executor with the same brief and the reasons above\n` });
  } finally {
    cleanup(b.repo);
  }
}, 120_000);

it('risk:regression a ticket claimed under 0.23.1 keeps the rule of b4477211: the report written after the task but before HEAD is stale, byte for byte (10-ac-11)', async () => {
  const b = built('0.23.1', { reportAt: 5 });
  try {
    const r = await run(['task-done', ID, '2'], b.repo);
    // Captured from `node packages/cli/dist/cli.js task-done T-1 2` of the CLI built at b4477211 (0.23.1) on this fixture, claimed under 0.23.1.
    expect({ code: r.code, out: r.out }).toEqual({ code: 1, out: 'task 2 of T-1 is not done:\n  reports/junit.xml was written before the last commit; run the tests again\nnext: run the tests the brief names, then run the same accord task-done T-1 2 command again\n' });
    expect(gitRun(b.repo, 'status', '--porcelain', '--', 'accord/tickets/T-1/ledger.md').trim()).toBe('');
  } finally {
    cleanup(b.repo);
  }
}, 120_000);

interface Worktree extends Built {
  /** The task's worktree `<main>-t-1+t2` on `accord-task/T-1/2`, where the executor ran its tests. */
  wt: string;
}

/**
 * The wave case: the executor built task 2 in its own worktree and ran its tests there (a report written at T + `workAt` under that folder, the executor report at T + 6), the task was merged into the ticket checkout, and the
 * ticket checkout's own report is the old failing one, written a hundred seconds before the task; a later commit of the ledger moved the ticket checkout's HEAD (committer time T + 60).
 */
function builtInWorktree(pin: string, o: { workAt: number; workCases?: Record<string, 'passed' | 'failed'> }): Worktree {
  const repo = makeLaneRepo({ [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'failed' }) });
  claimedUnder(repo, pin, ID);
  const wt = `${repo}-t-1+t2`;
  gitRun(repo, 'worktree', 'add', '-q', '-b', 'accord-task/T-1/2', wt, 'HEAD');
  const t = Math.floor(Date.now() / 1000) - 600;
  writeFiles(wt, { 'src/export.ts': 'export const write = 2;\n' });
  commitAt(wt, 'feat: task 2 escapes commas', t, t);
  writeFiles(wt, { [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed', ...o.workCases }) });
  writeReport(wt, ID, 2);
  gitRun(repo, 'merge', '--ff-only', '-q', 'accord-task/T-1/2');
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': ['# Ledger', '', '## Rulings', '', '## Tasks', ''].join('\n') });
  commitAt(repo, 'accord: ledger', t, t + 60);
  touch(join(wt, REPORT), t + o.workAt);
  touch(join(wt, '.accord-reports', ID, 'task-2.md'), t + 6);
  touch(join(repo, REPORT), t - 100);
  return { repo, wt, head: gitRun(wt, 'rev-parse', 'HEAD').trim().slice(0, 12) };
}

it('risk:regression task-done reads the report the executor left in its task worktree, not the ticket checkout\'s old one, and records the task (10-ac-24, D-14)', async () => {
  const b = builtInWorktree('0.24.0', { workAt: 5 });
  try {
    const r = await run(['task-done', ID, '2'], b.repo);
    expect({ code: r.code, out: r.out }).toEqual({ code: 0, out: `recorded task 2 done at ${gitRun(b.repo, 'rev-parse', 'HEAD').trim().slice(0, 12)} in accord/tickets/T-1/ledger.md\n` });
  } finally {
    cleanup(b.repo);
    cleanup(b.wt);
  }
}, 120_000);

it('risk:regression task-done refuses a task worktree report written before the task\'s last commit, naming the report and that commit, and one with a failing case, naming the case (10-ac-24, D-14)', async () => {
  const stale = builtInWorktree('0.24.0', { workAt: -5 });
  const failing = builtInWorktree('0.24.0', { workAt: 5, workCases: { 'export#escapes-commas': 'failed' } });
  try {
    const r = await run(['task-done', ID, '2'], stale.repo);
    expect({ code: r.code, out: r.out }).toEqual({ code: 1, out: `task 2 of ${ID} is not done:\n  reports/junit.xml was written before the last commit ${stale.head} of the task: the executor runs the tests after its last commit\nnext: run the tests the brief names, then run the same accord task-done T-1 2 command again\n` });
    const f = await run(['task-done', ID, '2'], failing.repo);
    expect({ code: f.code, out: f.out }).toEqual({ code: 1, out: `task 2 of ${ID} is not done:\n  export#escapes-commas is recorded failed in reports/junit.xml\nnext: dispatch one fresh executor with the same brief and the reasons above\n` });
  } finally {
    for (const b of [stale, failing]) {
      cleanup(b.repo);
      cleanup(b.wt);
    }
  }
}, 120_000);
