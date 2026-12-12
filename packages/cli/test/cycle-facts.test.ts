// claimTimesAt: when each ticket was claimed on a ref, read from the exact claim subject, else from the day its record folder first appeared, in two git processes.
import { afterEach, expect, it } from 'vitest';
import { claimTimesAt } from '../src/load/cycle-facts.js';
import { cleanup, commitMsg, makeEmptyRepo, writeFiles } from './helpers/repo.js';

const repos: string[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) cleanup(r);
});

const at = (iso: string): number => Date.parse(iso) / 1000;

it('risk:security the earliest exact claim subject counts, a subject that only contains one does not, and an unsafe id is dropped before it is looked for', () => {
  const root = makeEmptyRepo();
  repos.push(root);
  commitMsg(root, 'claim: S-2', new Date('2026-12-09T00:00:00Z'), true);
  commitMsg(root, 'claim: S-1', new Date('2026-12-10T00:00:00Z'), true);
  commitMsg(root, 'claim: S-1', new Date('2026-12-08T00:00:00Z'), true);
  commitMsg(root, 'claim: S-3 and more', new Date('2026-12-11T00:00:00Z'), true);
  commitMsg(root, 'claim: ../x', new Date('2026-12-11T00:00:00Z'), true);
  const times = claimTimesAt(root, 'HEAD', ['S-1', 'S-2', 'S-3', '../x', 'a b'], undefined);
  expect([...times.entries()].sort()).toEqual([
    ['S-1', at('2026-12-08T00:00:00Z')],
    ['S-2', at('2026-12-09T00:00:00Z')],
  ]);
});

it('risk:calculation a ticket with no claim commit takes the time its record folder first appeared, and one with neither is left out', () => {
  const root = makeEmptyRepo();
  repos.push(root);
  writeFiles(root, { 'accord/tickets/Q-1.md': 'x\n' });
  commitMsg(root, 'queue Q-1', new Date('2026-12-05T00:00:00Z'));
  writeFiles(root, { 'accord/tickets/Q-1/plan.md': 'p\n', 'accord/tickets/Q-2/plan.md': 'p\n' });
  commitMsg(root, 'squash Q-1', new Date('2026-12-10T12:00:00Z'));
  writeFiles(root, { 'accord/tickets/Q-2/review.md': 'r\n', 'accord/tickets/Q-1/review.md': 'r\n' });
  commitMsg(root, 'more', new Date('2026-12-12T00:00:00Z'));
  commitMsg(root, 'claim: Q-2', new Date('2026-12-11T00:00:00Z'), true);
  const times = claimTimesAt(root, 'HEAD', ['Q-1', 'Q-2', 'Q-3'], undefined);
  expect([...times.entries()].sort()).toEqual([
    ['Q-1', at('2026-12-10T12:00:00Z')],
    ['Q-2', at('2026-12-11T00:00:00Z')],
  ]);
});

it('risk:security a revision that starts with a dash is refused, and no id means no git call', () => {
  const root = makeEmptyRepo();
  repos.push(root);
  expect(() => claimTimesAt(root, '--output=x', ['S-1'], undefined)).toThrow('not a revision');
  expect(claimTimesAt(root, 'HEAD', [], undefined).size).toBe(0);
});
