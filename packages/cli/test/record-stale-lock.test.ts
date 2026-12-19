// A record lock left by a run that is gone must not wedge every later record verb: a lock whose pid is not alive, or that is older than the bound, is removed and the verb writes; a lock held by a live, young run still refuses and names the lock path.
// The tests run on real git, with the lock file placed where the verb looks for it. The tests state behaviour only.
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { cleanup, gitRun, run } from './helpers/repo.js';
import { REVIEW, reviewed, should } from './helpers/review-budget.js';
import { takeLock } from '../src/load/lock.js';

const lockOf = (repo: string): string => join(repo, gitRun(repo, 'rev-parse', '--git-path', 'accord-record-T-1.lock').trim());
const MARK = ['record', 'mark', 'T-1', '1.1', 'judge', 'holds'];

/** The pid of a child that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ['-e', '']);
  if (child.pid === undefined) throw new Error('no pid for the child');
  return child.pid;
}

it('risk:concurrency a lock holding the pid of a run that is gone is removed and the verb writes (IN-03)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const lock = lockOf(repo);
    writeFileSync(lock, String(deadPid()));
    const answer = await run(MARK, repo);
    expect(answer.code).toBe(0);
    expect(answer.out).toContain(`wrote ${REVIEW}`);
    expect(readFileSync(join(repo, REVIEW), 'utf8')).toContain('holds');
    expect(existsSync(lock)).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:concurrency an empty lock older than the bound is removed and the verb writes (IN-03)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const lock = lockOf(repo);
    writeFileSync(lock, '');
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(lock, old, old);
    const answer = await run(MARK, repo);
    expect(answer.code).toBe(0);
    expect(answer.out).toContain(`wrote ${REVIEW}`);
    expect(existsSync(lock)).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:concurrency a fresh lock holding a live pid still refuses, names the lock and leaves the record as it was (IN-03)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const before = readFileSync(join(repo, REVIEW), 'utf8');
    const lock = lockOf(repo);
    writeFileSync(lock, String(process.pid));
    const answer = await run(MARK, repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toMatch(/^refused: another accord record run holds the lock .*accord-record-T-1\.lock; wait for it, or remove the file when no run is left\n$/);
    expect(answer.out).not.toContain('\\');
    expect(readFileSync(join(repo, REVIEW), 'utf8')).toBe(before);
    expect(existsSync(lock)).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a verb removes its lock when it ends, and while it holds the lock the file holds its pid (IN-03)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const lock = lockOf(repo);
    const taken = takeLock(lock, 120_000);
    expect('release' in taken).toBe(true);
    expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
    expect(takeLock(lock, 120_000)).toEqual({ held: true, pid: process.pid });
    if ('release' in taken) taken.release();
    expect(existsSync(lock)).toBe(false);
    const answer = await run(MARK, repo);
    expect(answer.code).toBe(0);
    expect(existsSync(lock)).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);
