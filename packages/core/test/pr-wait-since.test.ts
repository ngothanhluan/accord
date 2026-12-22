// `gh pr view --json commits` lists at most 100 commits, the first ones of a long pull request, so the newest listed date is an early commit's. `headCommitDate` then answers '' (the caller reads the head
// commit itself), and the date an item is compared with is precise: milliseconds, strictly after, an unreadable date never new.
import { expect, it } from 'vitest';
import { headCommitDate, newestCommitDate, prWaitVerdict } from '../src/index.js';
import type { PrView } from '../src/index.js';

/** `n` commits whose dates rise by one minute from 10:00; the last is the newest. */
function commits(n: number): { committedDate: string }[] {
  return Array.from({ length: n }, (_, i) => ({ committedDate: new Date(Date.UTC(2026, 10, 25, 10, i)).toISOString() }));
}
const open = (extra: Partial<PrView> = {}): PrView => ({ number: 7, state: 'OPEN', mergedAt: null, ...extra });
const ZED = { author: { login: 'zed' }, authorAssociation: 'COLLABORATOR' };
const SINCE = '2026-11-25T10:00:00Z';

it('risk:regression 99 listed commits give the newest date and 100 give an empty one, since the list is then cut', () => {
  expect(headCommitDate(open({ commits: commits(99) }))).toBe(commits(99)[98].committedDate);
  expect(headCommitDate(open({ commits: commits(100) }))).toBe('');
  expect(headCommitDate(open({ commits: commits(101) }))).toBe('');
  // the newest listed date stays readable for the caller whose read of the head commit failed
  expect(newestCommitDate(open({ commits: commits(100) }))).toBe(commits(100)[99].committedDate);
  expect(headCommitDate(open({ commits: [] }))).toBe('');
});

it('risk:regression the newest listed date is taken whatever the order of the list, and an unreadable date is skipped', () => {
  const list = [{ committedDate: '2026-11-25T12:00:00Z' }, { committedDate: 'not a date' }, { committedDate: '2026-11-25T09:00:00Z' }, {}];
  expect(headCommitDate(open({ commits: list }))).toBe('2026-11-25T12:00:00Z');
});

it('risk:regression an item dated exactly at since is not new and one millisecond later is', () => {
  const at = (createdAt: string): PrView => open({ comments: [{ ...ZED, createdAt }] });
  const gate = { since: SINCE, self: 'me' };
  expect(prWaitVerdict(at('2026-11-25T10:00:00.000Z'), [], gate)).toEqual({ kind: 'pending', ignored: 0 });
  expect(prWaitVerdict(at('2026-11-25T10:00:00.001Z'), [], gate)).toMatchObject({ kind: 'feedback', comments: 1 });
  // the same instant written with an offset is the same instant: compared as milliseconds, not as text
  expect(prWaitVerdict(at('2026-11-25T11:00:00+01:00'), [], gate)).toEqual({ kind: 'pending', ignored: 0 });
  expect(prWaitVerdict(at('2026-11-25T11:00:00.001+01:00'), [], gate)).toMatchObject({ kind: 'feedback', comments: 1 });
});

it('risk:regression an item with an unreadable date is never new, and with no since every readable item is new', () => {
  const gate = { since: SINCE, self: 'me' };
  expect(prWaitVerdict(open({ comments: [{ ...ZED, createdAt: 'yesterday' }, { ...ZED }] }), [], gate)).toEqual({ kind: 'pending', ignored: 0 });
  const early = open({ comments: [{ ...ZED, createdAt: '2020-01-01T00:00:00Z' }] });
  expect(prWaitVerdict(early, [], { since: '', self: 'me' })).toMatchObject({ kind: 'feedback', comments: 1 });
  expect(prWaitVerdict(early, [], gate)).toEqual({ kind: 'pending', ignored: 0 });
  expect(prWaitVerdict(open({ comments: [{ ...ZED, createdAt: 'yesterday' }] }), [], { since: '', self: 'me' })).toEqual({ kind: 'pending', ignored: 0 });
});
