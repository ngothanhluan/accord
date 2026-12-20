// A lock judged stale is taken over by exactly one run, and a run only ever removes a lock that still holds its own pid. The interleaving the review describes is replayed
// deterministically: the first removal the taker makes on the lock file is preceded by a second run taking the stale lock over and writing its own live lock.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** What runs once, just before the taker's first removal or rename of the lock file. */
const hook: { before?: () => void } = {};

vi.mock('node:fs', async (orig) => {
  const actual = await orig<typeof import('node:fs')>();
  const once = <A extends unknown[], R>(fn: (...a: A) => R) => (...a: A): R => {
    const run = hook.before;
    hook.before = undefined;
    run?.();
    return fn(...a);
  };
  return { ...actual, rmSync: once(actual.rmSync), renameSync: once(actual.renameSync) };
});

const { takeLock } = await import('../src/load/lock.js');
const real = await vi.importActual<typeof import('node:fs')>('node:fs');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'accord-lock-'));
});
afterEach(() => {
  hook.before = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** The pid of a child that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ['-e', '']);
  if (child.pid === undefined) throw new Error('no pid for the child');
  return child.pid;
}

it('risk:concurrency two runs judging one lock stale cannot both enter: the second one leaves the first one\'s live lock alone (WR-01)', () => {
  const file = join(dir, 'x.lock');
  real.writeFileSync(file, String(deadPid()));
  // the other run takes the stale lock over between the taker's re-check and its removal, and holds a lock of its own
  hook.before = () => {
    real.rmSync(file, { force: true });
    real.writeFileSync(file, String(process.pid));
  };
  const taken = takeLock(file, 600_000);
  expect('held' in taken).toBe(true);
  expect(real.readFileSync(file, 'utf8')).toBe(String(process.pid));
  expect(readdirSync(dir)).toEqual(['x.lock']);
});

it('risk:concurrency a stale lock is taken over, exactly once, and leaves no side file behind (WR-01)', () => {
  const file = join(dir, 'x.lock');
  real.writeFileSync(file, String(deadPid()));
  const taken = takeLock(file, 600_000);
  expect('held' in taken).toBe(false);
  expect(readFileSync(file, 'utf8')).toBe(String(process.pid));
  expect(readdirSync(dir)).toEqual(['x.lock']);
  (taken as { release(): void }).release();
  expect(existsSync(file)).toBe(false);
});

it('risk:concurrency a run whose lock was taken over as stale does not delete the new owner\'s lock when it releases (WR-01)', () => {
  const file = join(dir, 'x.lock');
  const mine = takeLock(file, 600_000);
  expect('held' in mine).toBe(false);
  // another run found the lock stale and holds its own now
  real.rmSync(file, { force: true });
  real.writeFileSync(file, '99999999');
  (mine as { release(): void }).release();
  expect(readFileSync(file, 'utf8')).toBe('99999999');
});

it('risk:concurrency a run releases its own lock (WR-01)', () => {
  const file = join(dir, 'x.lock');
  const mine = takeLock(file, 600_000);
  (mine as { release(): void }).release();
  expect(existsSync(file)).toBe(false);
});
