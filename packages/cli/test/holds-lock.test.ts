// A holds lock left by an accord command that was killed must not wedge the next command: a lock whose pid is gone, or that is older than the bound, is taken over and the write goes through; a lock held by a
// live, young process still refuses with the sentence every accord command has always printed. The cases run on a real temporary clone with the lock file placed where the slice-open writer looks for it.
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { afterEach, expect, it } from 'vitest';
import { withHoldsLock } from '../src/load/lock.js';
import { readSlices, recordSlice } from '../src/load/slices.js';
import { cleanup, makeEmptyRepo } from './helpers/repo.js';

const repos: string[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) cleanup(repo);
});

/** A clone with its accord folder made, and the path of the holds lock inside it. */
function clone(): { repo: string; dir: string; lock: string } {
  const repo = makeEmptyRepo();
  repos.push(repo);
  const dir = repo.replace(/\\/g, '/') + '/.git/accord';
  mkdirSync(dir, { recursive: true });
  return { repo, dir, lock: dir + '/holds.lock' };
}

/** The pid of a child that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ['-e', '']);
  if (child.pid === undefined) throw new Error('no pid for the child');
  return child.pid;
}

it('risk:concurrency a lock holding the pid of a command that is gone is taken over and the slice line is written', () => {
  const { repo, lock } = clone();
  writeFileSync(lock, String(deadPid()));
  recordSlice(repo, 'ST-9', 2, 'abc1234');
  expect(readSlices(repo)).toEqual([{ id: 'ST-9', n: 2, start: 'abc1234' }]);
  expect(existsSync(lock)).toBe(false);
});

it('risk:concurrency an empty lock ten minutes old, as an older accord leaves it, is taken over', () => {
  const { repo, lock } = clone();
  writeFileSync(lock, '');
  const old = new Date(Date.now() - 10 * 60 * 1000);
  utimesSync(lock, old, old);
  recordSlice(repo, 'ST-9', 2, 'abc1234');
  expect(readFileSync(repo + '/.git/accord/slices', 'utf8')).toBe('ST-9 2 abc1234\n');
  expect(existsSync(lock)).toBe(false);
});

it('risk:concurrency a young lock held by a live process refuses after about two seconds with the old sentence and a forward-slash path', () => {
  const { dir, lock } = clone();
  writeFileSync(lock, String(process.pid));
  const started = Date.now();
  let message = '';
  try {
    withHoldsLock(dir, () => 'never');
  } catch (e) {
    message = (e as Error).message;
  }
  expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
  expect(message).toBe(`the hold file is locked by another accord command: ${lock} - if none is running, delete that file`);
  expect(message.endsWith('/holds.lock - if none is running, delete that file')).toBe(true);
  expect(message).not.toContain('\\');
  expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
}, 20_000);

it('risk:regression the lock file is gone after the callback returns and after it throws', () => {
  const { dir, lock } = clone();
  expect(withHoldsLock(dir, (d) => d)).toBe(dir);
  expect(existsSync(lock)).toBe(false);
  expect(() =>
    withHoldsLock(dir, () => {
      expect(existsSync(lock)).toBe(true);
      throw new Error('boom');
    }),
  ).toThrow('boom');
  expect(existsSync(lock)).toBe(false);
});
