// Phase 10 D-14, 10-ac-23: the verdict `accord ci` prints, from the workflow runs of one commit. `ciVerdict` is pure: the CLI hands it the runs, the name of the accord workflow and the clock facts.
// The limits are verify-ci.md's: no run within ten minutes of the start, a run not completed thirty minutes after it was first seen. The tests state behaviour only.
import { expect, it } from 'vitest';
import { accordJobOf, ciVerdict, requiredLine, usableBranch } from '../src/index.js';
import type { CiRun, Read, RequiredReads } from '../src/index.js';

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

// ---- accord ci --required: the line verify-ci.md's Required check gives, from the three reads of gh ----

const ok = <T>(value: T): Read<T> => ({ ok: true, value });
const fail = (message: string): Read<never> => ({ ok: false, message });
const rule = (contexts: string[], strict: boolean | undefined, type = 'required_status_checks'): unknown => ({
  type,
  parameters: { ...(strict === undefined ? {} : { strict_required_status_checks_policy: strict }), required_status_checks: contexts.map((context) => ({ context })) },
});
const classic = (over: { enabled?: boolean; level?: string; contexts?: string[]; checks?: string[] } = {}): unknown => ({
  enabled: over.enabled ?? true,
  required_status_checks: { enforcement_level: over.level ?? 'non_admins', contexts: over.contexts ?? [], checks: (over.checks ?? []).map((context) => ({ context })) },
});
const reads = (over: Partial<RequiredReads> = {}): RequiredReads => ({ job: ok('check'), rules: ok([]), protection: ok(classic({ enabled: false, level: 'off' })), strict: fail('HTTP 404: Not Found'), ...over });
const GATE = "- make it a merge gate as the README's 'Make the accord check a merge gate' section or accord init says";

it('risk:regression a rule that lists the job name and asks for branches up to date gives yes and yes, character for character (10-ac-23, D-14)', () => {
  expect(requiredLine(reads({ rules: ok([rule(['check'], true)]) }))).toBe('accord check required: yes; branches must be up to date: yes');
  // either source saying yes is enough: the classic protection
  expect(requiredLine(reads({ protection: ok(classic({ contexts: ['check'] })), strict: ok(true) }))).toBe('accord check required: yes; branches must be up to date: yes');
  expect(requiredLine(reads({ protection: ok(classic({ checks: ['check'] })), strict: ok(false) }))).toBe(`accord check required: yes; branches must be up to date: no ${GATE}`);
});

it('risk:regression a context that is a prefix or a workflow / job form of the job name is not the check, and the line then ends with the merge-gate sentence (10-ac-23, D-14)', () => {
  const prefixed = requiredLine(reads({ rules: ok([rule(['accord / check'], true)]) }));
  expect(prefixed).toBe('accord check required: no; branches must be up to date: yes ' + GATE);
  expect(requiredLine(reads({ rules: ok([rule(['chec'], true)]) })).startsWith('accord check required: no;')).toBe(true);
  expect(requiredLine(reads({ rules: ok([rule(['check2'], true)]) })).startsWith('accord check required: no;')).toBe(true);
  expect(requiredLine(reads({ rules: ok([rule(['Check'], true)]) })).startsWith('accord check required: no;')).toBe(true);
  // a rule of another type that lists the name does not count
  expect(requiredLine(reads({ rules: ok([rule(['check'], true, 'pull_request')]) })).startsWith('accord check required: no;')).toBe(true);
});

it('risk:regression classic protection with enforcement off is not a yes, and a branch that is not protected with no rule is no and no (10-ac-23, D-14)', () => {
  expect(requiredLine(reads({ protection: ok(classic({ level: 'off', contexts: ['check'] })), strict: ok(true) }))).toBe('accord check required: no; branches must be up to date: yes ' + GATE);
  expect(requiredLine(reads())).toBe('accord check required: no; branches must be up to date: no ' + GATE);
});

it('risk:regression a failed read is not checked with the message of gh, never no, and the other source can still say yes (10-ac-23, D-14)', () => {
  const both = requiredLine(reads({ rules: fail('HTTP 401: Bad credentials'), protection: fail('HTTP 401: Bad credentials'), strict: fail('HTTP 401: Bad credentials') }));
  expect(both).toBe('accord check required: not checked (HTTP 401: Bad credentials); branches must be up to date: not checked (HTTP 401: Bad credentials)');
  expect(both).not.toContain(GATE);
  // the rules read failed and the classic read says no: nothing can say yes, but a failed read was not an answer
  expect(requiredLine(reads({ rules: fail('HTTP 403: rate limited') })).startsWith('accord check required: not checked (HTTP 403: rate limited);')).toBe(true);
  // the rules read failed and the classic read says yes
  expect(requiredLine(reads({ rules: fail('HTTP 403: rate limited'), protection: ok(classic({ contexts: ['check'] })), strict: ok(true) }))).toBe('accord check required: yes; branches must be up to date: yes');
  // the accord check's name unknown: required is not checked with its reason, up to date still read
  expect(requiredLine(reads({ job: fail('no accord workflow'), rules: ok([rule(['check'], true)]) }))).toBe('accord check required: not checked (no accord workflow); branches must be up to date: yes');
});

it('risk:regression up to date reads the last read and says it needs admin rights when a protected branch gives a 404 there (10-ac-23, D-14)', () => {
  const protectedBranch = classic({ contexts: ['check'] });
  expect(requiredLine(reads({ protection: ok(protectedBranch), strict: ok(true) }))).toBe('accord check required: yes; branches must be up to date: yes');
  expect(requiredLine(reads({ protection: ok(protectedBranch), strict: ok(false) }))).toBe(`accord check required: yes; branches must be up to date: no ${GATE}`);
  const line = requiredLine(reads({ protection: ok(protectedBranch) }));
  expect(line.startsWith('accord check required: yes; branches must be up to date: not checked (')).toBe(true);
  expect(line).toContain('admin rights');
  expect(line).not.toContain(GATE);
  // a rule that lists a check but does not ask for branches up to date, and a branch not protected otherwise: no
  expect(requiredLine(reads({ rules: ok([rule(['check'], false)]) }))).toBe('accord check required: yes; branches must be up to date: no ' + GATE);
  // a rule that lists no check does not make branches up to date
  expect(requiredLine(reads({ rules: ok([rule([], true)]) })).includes('up to date: no')).toBe(true);
});

it('risk:security the text of gh in a reason reaches the line as one line of printable characters, at most 200 (10-ac-23, T-10-26)', () => {
  const line = requiredLine(reads({ rules: fail('boom\u001b[31m\nsecond line ' + 'x'.repeat(400)), protection: fail('boom') }));
  expect(line.includes('\n')).toBe(false);
  expect(line.includes('\u001b')).toBe(false);
  expect(line.length).toBeLessThan(600);
});

it('risk:security only a default branch name of safe characters is usable, and none with .. in it (10-ac-23, T-10-25)', () => {
  for (const good of ['main', 'master', 'release/1.2', 'develop-2', 'a.b_c']) expect(usableBranch(good), good).toBe(true);
  for (const bad of ['', 'main; rm -rf', '-main', '.hidden', '../x', 'a/../b', 'a b', 'a\nb', 'a$(x)', 'a`b`', '/main']) expect(usableBranch(bad), bad).toBe(false);
});

it('risk:regression the accord check name is the only job of the accord workflow file, its name: or else its key, and several jobs are not a name (10-ac-23, D-14)', () => {
  expect(accordJobOf('name: accord\njobs:\n  check:\n    name: lint and gate the tickets\n    runs-on: x\n')).toEqual({ ok: true, value: 'lint and gate the tickets' });
  expect(accordJobOf('name: accord\njobs:\n  check:\n    runs-on: x\n')).toEqual({ ok: true, value: 'check' });
  expect(accordJobOf('jobs:\n  a:\n    runs-on: x\n  b:\n    runs-on: x\n').ok).toBe(false);
  expect(accordJobOf('jobs:\n  a:\n    name: ${{ matrix.os }}\n').ok).toBe(false);
  expect(accordJobOf('not: a workflow').ok).toBe(false);
  expect(accordJobOf(': : :\n\t bad').ok).toBe(false);
});
