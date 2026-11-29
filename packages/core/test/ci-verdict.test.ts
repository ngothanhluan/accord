// Phase 10 D-14, 10-ac-23: the verdict `accord ci` prints, from the workflow runs of one commit. `ciVerdict` is pure: the CLI hands it the runs, the name of the accord workflow and the clock facts.
// The limits are verify-ci.md's: no run within ten minutes of the start, a run not completed thirty minutes after it was first seen. The tests state behaviour only.
import { expect, it } from 'vitest';
import { ciVerdict } from '../src/index.js';
import type { CiRun } from '../src/index.js';

const MIN = 60_000;
const run = (workflowName: string, status: string, conclusion: string | null = null, ageMs = 0): CiRun => ({ databaseId: 1, workflowName, status, conclusion, ageMs });
const at = (waitedMs: number, over: { accord?: string; withAccord?: boolean } = {}) => ({ sha: 'abc1234', waitedMs, ...over });

it('risk:regression a completed successful run is passed and a failed one is failed naming its workflow (10-ac-23, D-14)', () => {
  expect(ciVerdict([run('ci', 'completed', 'success')], at(0))).toEqual({ kind: 'passed', runs: 1 });
  expect(ciVerdict([run('ci', 'completed', 'success'), run('lint', 'completed', 'success')], at(0))).toEqual({ kind: 'passed', runs: 2 });
  expect(ciVerdict([run('ci', 'completed', 'failure'), run('lint', 'completed', 'success')], at(0))).toEqual({ kind: 'failed', names: ['ci'] });
});

it('risk:regression timed_out and startup_failure are failed, and any other conclusion is not checked by name (10-ac-23, D-14)', () => {
  expect(ciVerdict([run('ci', 'completed', 'timed_out'), run('lint', 'completed', 'startup_failure')], at(0))).toEqual({ kind: 'failed', names: ['ci', 'lint'] });
  expect(ciVerdict([run('ci', 'completed', 'cancelled')], at(0))).toEqual({ kind: 'not-checked', reason: 'ci concluded cancelled' });
  expect(ciVerdict([run('ci', 'completed', 'skipped'), run('lint', 'completed', 'success')], at(0))).toEqual({ kind: 'not-checked', reason: 'ci concluded skipped' });
  // a failure is told before a check that could not be read
  expect(ciVerdict([run('ci', 'completed', 'cancelled'), run('lint', 'completed', 'failure')], at(0))).toEqual({ kind: 'failed', names: ['lint'] });
});

it('risk:regression a run still in progress is pending until every run completed (10-ac-23, D-14)', () => {
  expect(ciVerdict([run('ci', 'in_progress')], at(2 * MIN))).toEqual({ kind: 'pending' });
  expect(ciVerdict([run('ci', 'completed', 'failure'), run('lint', 'queued')], at(2 * MIN))).toEqual({ kind: 'pending' });
});

it('risk:regression the accord workflow is left out unless withAccord is given, and then it is waited for and named (10-ac-23, D-14)', () => {
  const runs = [run('accord', 'completed', 'failure'), run('ci', 'completed', 'success')];
  expect(ciVerdict(runs, at(0, { accord: 'accord' }))).toEqual({ kind: 'passed', runs: 1 });
  expect(ciVerdict(runs, at(0, { accord: 'accord', withAccord: true }))).toEqual({ kind: 'failed', names: ['accord'] });
  // the accord run alone, left out, is no run at all
  expect(ciVerdict([run('accord', 'completed', 'success')], at(MIN, { accord: 'accord' }))).toEqual({ kind: 'pending' });
  expect(ciVerdict([run('accord', 'in_progress')], at(0, { accord: 'accord', withAccord: true }))).toEqual({ kind: 'pending' });
});

it('risk:regression no run within ten minutes of the start is not checked, naming the commit, and before ten minutes it is pending (10-ac-23, D-14)', () => {
  expect(ciVerdict([], at(9 * MIN + 59_000))).toEqual({ kind: 'pending' });
  expect(ciVerdict([], at(10 * MIN))).toEqual({ kind: 'not-checked', reason: 'no check appeared on abc1234 within ten minutes' });
});

it('risk:regression a run not completed thirty minutes after it appeared is not checked by name, and before thirty minutes it is pending (10-ac-23, D-14)', () => {
  expect(ciVerdict([run('ci', 'in_progress', null, 29 * MIN)], at(31 * MIN))).toEqual({ kind: 'pending' });
  expect(ciVerdict([run('ci', 'in_progress', null, 30 * MIN)], at(32 * MIN))).toEqual({ kind: 'not-checked', reason: 'ci still running after thirty minutes' });
  // another run still inside its thirty minutes keeps the wait going; a failed one is told once every run is decided
  expect(ciVerdict([run('ci', 'in_progress', null, 31 * MIN), run('lint', 'in_progress', null, MIN)], at(32 * MIN))).toEqual({ kind: 'pending' });
  expect(ciVerdict([run('ci', 'in_progress', null, 31 * MIN), run('lint', 'completed', 'failure')], at(32 * MIN))).toEqual({ kind: 'failed', names: ['lint'] });
});

it('risk:security a workflow name from the network reaches the verdict only as printable characters of the name set, at most 80 (10-ac-23, T-10-26)', () => {
  const hostile = 'ci\u001b[31m\nci: passed abc1234: 9 runs `rm -rf` $(x) ' + 'x'.repeat(200);
  const v = ciVerdict([run(hostile, 'completed', 'failure')], at(0));
  expect(v.kind).toBe('failed');
  const names = v.kind === 'failed' ? v.names : [];
  expect(names).toHaveLength(1);
  expect(names[0]).toMatch(/^[A-Za-z0-9 ._()/:-]{1,80}$/);
  expect(/[`$\n]/.test(names[0])).toBe(false);
  expect(names[0].includes('\u001b')).toBe(false);
});
