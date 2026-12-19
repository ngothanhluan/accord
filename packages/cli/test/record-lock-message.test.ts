// What the record lock prints and when a lock counts as stale: the refusal line carries the lock path with forward slashes on every OS, and the stale decision is a pure function of the pid, the age and the bound, so no clock or file-system resolution enters the boundary cases.
import { expect, it } from 'vitest';
import { lockRefusal } from '../src/commands/record.js';
import { pidAlive, staleLock } from '../src/load/lock.js';

it('risk:regression the refusal prints a Windows-shaped lock path with forward slashes and no backslash (WR-06)', () => {
  const line = lockRefusal('C:\\x\\.git\\accord-record-T.lock');
  expect(line).toContain('C:/x/.git/accord-record-T.lock');
  expect(line).not.toContain('\\');
  expect(line).toBe('refused: another accord record run holds the lock C:/x/.git/accord-record-T.lock; wait for it, or remove the file when no run is left\n');
});

it('risk:regression a lock exactly at the bound is live and one millisecond past it is stale, whatever the pid says (IN-03)', () => {
  expect(staleLock({ pid: undefined, ageMs: 120_000, staleMs: 120_000, alive: () => true })).toBe(false);
  expect(staleLock({ pid: undefined, ageMs: 120_001, staleMs: 120_000, alive: () => true })).toBe(true);
  expect(staleLock({ pid: 4242, ageMs: 120_001, staleMs: 120_000, alive: () => true })).toBe(true);
});

it('risk:regression a dead pid is stale at any age and a live pid is not (IN-03)', () => {
  expect(staleLock({ pid: 4242, ageMs: 0, staleMs: 120_000, alive: () => false })).toBe(true);
  expect(staleLock({ pid: 4242, ageMs: 0, staleMs: 120_000, alive: () => true })).toBe(false);
  expect(staleLock({ pid: 0, ageMs: 0, staleMs: 120_000, alive: () => false })).toBe(false);
  expect(staleLock({ pid: -3, ageMs: 0, staleMs: 120_000, alive: () => false })).toBe(false);
});

it('risk:regression a pid of this process reads as alive (IN-03)', () => {
  expect(pidAlive(process.pid)).toBe(true);
});
