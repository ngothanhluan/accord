// fetchPullHead: an earlier slice's pull request head, fetched from origin into refs/accord/pull/<n>. Only a plain pull request number reaches git; a hung or empty origin gives no answer, never a refusal.
// Real git against a bare origin that holds `refs/pull/<n>/head`.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { fetchPullHead } from '../src/load/pull-ref.js';
import { gitRun } from './helpers/repo.js';
import { cleanSlices, freshClone, pullRef, twoSlices } from './helpers/slice-merge.js';

afterEach(cleanSlices);

it('risk:parsing fetchPullHead refuses anything but a plain pull request number without running git (T-22-06)', () => {
  const box = twoSlices();
  pullRef(box.origin, 7, box.s1);
  const clone = freshClone(box.origin);
  const trace = join(mkdtempSync(join(tmpdir(), 'accord-trace-')), 'trace.txt');
  writeFileSync(trace, '');
  const was = process.env.GIT_TRACE;
  process.env.GIT_TRACE = trace;
  try {
    for (const n of ['0', '07', '1e3', '7 --upload-pack=x', '-1', '', '1000000000', ' 7', '7\n', 0, -3, 1.5, Number.NaN]) expect(fetchPullHead(clone, n), String(n)).toBeUndefined();
    expect(readFileSync(trace, 'utf8'), 'git was not run for a refused number').toBe('');
    // the same call with a real number does run git, so the trace above proves something
    expect(fetchPullHead(clone, 7)).toBe(box.s1);
    expect(readFileSync(trace, 'utf8')).not.toBe('');
  } finally {
    if (was === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = was;
  }
});

it('risk:regression fetchPullHead fetches the head into refs/accord/pull/<n> once and then reads the cached ref (T-22-05)', () => {
  const box = twoSlices();
  pullRef(box.origin, 7, box.s1);
  const clone = freshClone(box.origin);
  expect(fetchPullHead(clone, 7)).toBe(box.s1);
  expect(gitRun(clone, 'rev-parse', 'refs/accord/pull/7').trim()).toBe(box.s1);
  // origin cannot be reached now (the ref is gone from it), and the cached head still answers
  gitRun(box.origin, 'update-ref', '-d', 'refs/pull/7/head');
  expect(fetchPullHead(clone, '7')).toBe(box.s1);
  // the cache is a ref outside refs/heads and refs/remotes, so no branch reader counts it
  expect(gitRun(clone, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes').split('\n').some((r) => r.includes('accord/pull'))).toBe(false);
});

it('risk:regression fetchPullHead remembers a failed fetch per clone and number, and the second ask fetches nothing (WR-03, T-22-69)', () => {
  const box = twoSlices();
  const clone = freshClone(box.origin);
  const trace = join(mkdtempSync(join(tmpdir(), 'accord-trace-')), 'trace.txt');
  writeFileSync(trace, '');
  const was = process.env.GIT_TRACE;
  try {
    expect(fetchPullHead(clone, 9), 'origin has no refs/pull/9/head').toBeUndefined();
    // origin now holds the head; the same clone asking again in this process still gets no answer, and nothing is fetched
    pullRef(box.origin, 9, box.s1);
    process.env.GIT_TRACE = trace;
    expect(fetchPullHead(clone, 9)).toBeUndefined();
    expect(fetchPullHead(clone, '9')).toBeUndefined();
    expect(readFileSync(trace, 'utf8'), 'the second ask fetched nothing').not.toMatch(/\bfetch\b/);
    // another number of the same clone, and another clone of the same origin, are not remembered
    pullRef(box.origin, 10, box.s1);
    expect(fetchPullHead(clone, 10)).toBe(box.s1);
    expect(fetchPullHead(freshClone(box.origin), 9)).toBe(box.s1);
    expect(readFileSync(trace, 'utf8')).not.toBe('');
  } finally {
    if (was === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = was;
  }
});

it('risk:regression fetchPullHead reads a head this clone holds although the last fetch of that number failed, and fetches nothing', () => {
  const box = twoSlices();
  const clone = freshClone(box.origin);
  const trace = join(mkdtempSync(join(tmpdir(), 'accord-trace-')), 'trace.txt');
  writeFileSync(trace, '');
  const was = process.env.GIT_TRACE;
  try {
    expect(fetchPullHead(clone, 9), 'origin has no refs/pull/9/head').toBeUndefined();
    // another accord command of this clone fetched the head meanwhile
    gitRun(clone, 'update-ref', 'refs/accord/pull/9', box.s1);
    process.env.GIT_TRACE = trace;
    expect(fetchPullHead(clone, 9)).toBe(box.s1);
    expect(readFileSync(trace, 'utf8'), 'the local ref was read').toContain('rev-parse');
    expect(readFileSync(trace, 'utf8'), 'no fetch').not.toMatch(/\bfetch\b/);
  } finally {
    if (was === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = was;
  }
});

it('risk:regression fetchPullHead remembers a failed fetch for 30 seconds, then asks origin again', () => {
  const box = twoSlices();
  const clone = freshClone(box.origin);
  const trace = join(mkdtempSync(join(tmpdir(), 'accord-trace-')), 'trace.txt');
  writeFileSync(trace, '');
  const was = process.env.GIT_TRACE;
  // only the clock is faked: it stands still until the test moves it
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    expect(fetchPullHead(clone, 9), 'origin has no refs/pull/9/head').toBeUndefined();
    const failed = Date.now();
    pullRef(box.origin, 9, box.s1);
    vi.setSystemTime(failed + 29_000);
    process.env.GIT_TRACE = trace;
    expect(fetchPullHead(clone, 9), '29 seconds after the failure').toBeUndefined();
    expect(readFileSync(trace, 'utf8'), 'no fetch yet').not.toMatch(/\bfetch\b/);
    vi.setSystemTime(failed + 60_000);
    expect(fetchPullHead(clone, 9), '60 seconds after the failure').toBe(box.s1);
  } finally {
    vi.useRealTimers();
    if (was === undefined) delete process.env.GIT_TRACE;
    else process.env.GIT_TRACE = was;
  }
});

it('risk:regression fetchPullHead asks origin again when the clock was set back before the failure', () => {
  const box = twoSlices();
  const clone = freshClone(box.origin);
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    expect(fetchPullHead(clone, 9), 'origin has no refs/pull/9/head').toBeUndefined();
    pullRef(box.origin, 9, box.s1);
    vi.setSystemTime(Date.now() - 3_600_000);
    expect(fetchPullHead(clone, 9)).toBe(box.s1);
  } finally {
    vi.useRealTimers();
  }
});

it('risk:regression fetchPullHead against an origin with no such pull request returns undefined within its bound and leaves no ref (T-22-05)', () => {
  const box = twoSlices();
  const clone = freshClone(box.origin);
  const started = Date.now();
  expect(fetchPullHead(clone, 9)).toBeUndefined();
  expect(Date.now() - started).toBeLessThan(20_000);
  expect(existsSync(join(clone, '.git', 'refs', 'accord', 'pull', '9'))).toBe(false);
  // a folder that is no repository, and a repository with no origin, give no answer either
  expect(fetchPullHead(mkdtempSync(join(tmpdir(), 'accord-pr-none-')), 9)).toBeUndefined();
});

it('risk:regression fetchPullHead still reads the cached head on a plain ask after a refresh of that number failed', () => {
  const box = twoSlices();
  pullRef(box.origin, 7, box.s1);
  const clone = freshClone(box.origin);
  expect(fetchPullHead(clone, 7)).toBe(box.s1);
  gitRun(box.origin, 'update-ref', '-d', 'refs/pull/7/head');
  const why: string[] = [];
  const failed = (reason: 'no-ref' | 'unreachable'): void => void why.push(reason);
  expect(fetchPullHead(clone, 7, { refresh: true, failed }), 'a refresh asks origin, which has lost the ref').toBeUndefined();
  expect(why).toEqual(['no-ref']);
  expect(fetchPullHead(clone, 7, { failed }), 'the cached head answers the next plain ask').toBe(box.s1);
  expect(why, 'the plain ask reported no failure').toEqual(['no-ref']);
});
