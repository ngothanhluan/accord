// Spec §8 `task-done`: a task is done when every report case its verify: line names is recorded passed.
// Pure: the CLI adds the two host facts core cannot see — the commit, and whether the report is fresh.
import { scanJUnitFailures } from '../load/junit.js';
import type { FailureKind, TestStatus } from '../load/junit.js';
import { normaliseKey } from '../load/snapshot.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { reportLoaded, reportPath } from './done.js';
import { redFirstTasks } from './plan.js';
import type { ReasonClass } from './task-next.js';
import { planFile, workOf } from './work.js';

export interface TaskVerdict {
  verdict: 'pass' | 'fail';
  reasons: string[];
  /** What each reason is, in the order of `reasons`: `accord task-done` says what to do next from the class, never from the words. Only on a fail. */
  classes?: ReasonClass[];
  /** Phase 10 D-15: the mapped tests of a red-first task that fail by something other than an assertion (`kind` as scanJUnitFailures reads it), which task-done reports after `recorded task <n> done`; only on a pass, absent when there is none. */
  notes?: { test: string; kind: FailureKind }[];
}

const fail = (reason: string, cls: ReasonClass = 'plan'): TaskVerdict => ({ verdict: 'fail', reasons: [reason], classes: [cls] });

/**
 * Phase 08.9.3 D-06, D-12: the report of ANOTHER repository, as the host read it in that repository's worktree: `report` is how a reason names it (`tools:build/junit.xml`), `tests` its cases by id; absent
 * when `repos.<name>.report` is not declared, and then no case is joined.
 */
export interface OtherReport {
  report: string;
  tests?: Record<string, TestStatus>;
  /** Phase 10 D-13: how each case ended (`scanJUnitFailures` of the same report), for the red-first proof; absent and the red-first task of that repository is judged on passing tests as any task. */
  failures?: Record<string, FailureKind>;
}

/**
 * A task is done when every report case its verify: line names is recorded passed. For a task built in another repository (`other` given) the plan checks run as for any task and the cases are joined against `other.tests`
 * (the report of that repository's worktree) instead of this repository's `tests.report`; with no `other.tests` no case is joined, and what the executor report and verify's full run of that repository check is the host's.
 */
export function taskVerdict(snapshot: RepoSnapshot, id: string, n: number, other?: OtherReport): TaskVerdict {
  const plan = workOf(snapshot, id)?.plan;
  if (plan === undefined) return fail('no plan at ' + planFile(id));
  const task = plan.tasks.find((t) => t.n === n);
  if (plan.planHash === undefined) return fail('plan.md has no plan_hash: the plan stage has not finished; go back to the plan stage (plan.md of /accord)');
  if (plan.planHash !== plan.bodyHash) {
    return fail(
      "plan.md changed since its plan_hash was recorded: show the owner the diff of plan.md; if the owner made the change, the plan stage (plan.md of /accord) reviews it; otherwise restore plan.md with the owner's yes",
    );
  }
  if (task === undefined) return fail(`the plan has no "## Task ${n}"`);
  if (task.verify.length === 0) return fail(`task ${n} has no verify: line`);
  if (other !== undefined && other.tests === undefined) return { verdict: 'pass', reasons: [] };
  const tests = other === undefined ? snapshot.tests : other.tests;
  if (other === undefined && (!reportLoaded(snapshot) || tests === undefined)) return fail('no test report is loaded; set tests.report and run the tests', 'report');
  if (tests === undefined) return { verdict: 'pass', reasons: [] };
  // D-51: the raw config value may carry a backslash; a reason never does.
  const report = other === undefined ? normaliseKey(reportPath(snapshot) ?? '') : other.report;
  // Phase 10 D-13 (the D-02 Ruling "'fails' is proven from a test report", kept), 10-ac-6r: the red-first task of a plan claimed at or after RED_FIRST_FROM (redFirstTasks is empty before it) is judged red on the tests its
  // `verify:` line maps to a criterion; its other verify ids, and every other task, keep the rule of passing tests.
  // #456: a map whose criterion the task also lists `manual:` (gate plan's redFirst accepts it) is a test that guards today's behaviour and cannot fail first, so it must pass; a test id that another,
  // unlisted criterion also maps stays red.
  const manual = new Set((task.manual ?? []).filter((m) => m.reason !== '').map((m) => m.ac));
  const red = redFirstTasks(snapshot, id).some((r) => r.task.n === n) ? new Set(task.maps.filter((m) => !manual.has(m.ac)).map((m) => m.test)) : new Set<string>();
  const kinds = red.size === 0 ? undefined : other === undefined ? scanJUnitFailures(snapshot.files[normaliseKey(reportPath(snapshot) ?? '')] ?? '') : other.failures;
  // D-15 "Cuts": a mapped test that fails for a reason other than an assertion (setup, syntax, a missing module) is red and reported, never refused and never counted as passing; one absent from the report or skipped in it is not proven red.
  const notes: { test: string; kind: FailureKind }[] = [];
  const reasons = task.verify.flatMap((v) => {
    if (kinds !== undefined && red.has(v)) {
      const kind = Object.hasOwn(kinds, v) ? kinds[v] : 'skipped';
      if (kind === 'passed') return [`${v} passes: a red-first test must fail before the behaviour exists`];
      if (kind === 'skipped') return [`${v} is not in the report (or skipped): not proven red`];
      if (kind === 'error' && !notes.some((x) => x.test === v)) notes.push({ test: v, kind });
      return [];
    }
    return !Object.hasOwn(tests, v) ? [`${v} is not in ${report}`] : tests[v] !== 'passed' ? [`${v} is recorded ${tests[v]} in ${report}`] : [];
  });
  if (reasons.length > 0) return { verdict: 'fail', reasons, classes: reasons.map((): ReasonClass => 'case') };
  return notes.length === 0 ? { verdict: 'pass', reasons: [] } : { verdict: 'pass', reasons: [], notes };
}

/**
 * ST-LN-50 D-08 Ruling: with the plan stage off task 1 is the whole ticket, and its tests are named at task-done by `maps` (`ac` as `@ac-n`, like a plan
 * task's maps). The verdict is a pass when every scenario that is not @ui is mapped exactly once, every map names a scenario of the ticket, and each named test
 * passed in the report: the verification floor (gate.test-tag-missing, LOCKED) never depends on the plan stage.
 */
export function ticketTaskVerdict(snapshot: RepoSnapshot, id: string, maps: { ac: string; test: string }[]): TaskVerdict {
  const ticket = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
  if (ticket === undefined) return fail(`no ticket ${id}`);
  const tests = snapshot.tests;
  if (!reportLoaded(snapshot) || tests === undefined) return fail('no test report is loaded; set tests.report and run the tests', 'report');
  const report = normaliseKey(reportPath(snapshot) ?? '');
  const known = new Set(ticket.scenarios.flatMap((s) => (s.acTag === undefined ? [] : ['@' + s.acTag])));
  const reasons: string[] = [];
  for (const ac of new Set(maps.map((m) => m.ac))) {
    if (!known.has(ac)) reasons.push(`${ac} is not a scenario of the ticket`);
    else if (maps.filter((m) => m.ac === ac).length > 1) reasons.push(`${ac} is named by more than one --test`);
  }
  if (reasons.length > 0) return { verdict: 'fail', reasons, classes: reasons.map((): ReasonClass => 'pair') };
  const classes: ReasonClass[] = [];
  const refused = (reason: string, cls: ReasonClass): void => {
    reasons.push(reason);
    classes.push(cls);
  };
  for (const s of ticket.scenarios) {
    if (s.acTag !== undefined && !s.tags.includes('@ui') && !maps.some((m) => m.ac === '@' + s.acTag)) {
      refused(`@${s.acTag} has no --test: every scenario that is not @ui needs one test`, 'pair');
    }
  }
  for (const test of new Set(maps.map((m) => m.test))) {
    if (!Object.hasOwn(tests, test)) refused(`${test} is not in ${report}`, 'typed-case');
    else if (tests[test] !== 'passed') refused(`${test} is recorded ${tests[test]} in ${report}`, 'case');
  }
  return reasons.length === 0 ? { verdict: 'pass', reasons: [] } : { verdict: 'fail', reasons, classes };
}
