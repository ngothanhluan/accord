// What a refused `accord task-done` says to do next: one `next:` line per class of reason (gate/task-next.ts), the class set where core makes the reason (gate/task.ts).
// The reasons the command makes itself (a stale or missing report, the tags, the commits) keep their class there; packages/cli/test/task-done-next.test.ts runs those.
import { describe, expect, it } from 'vitest';
import { commitRuleNotInForce, commitRuleRefusal, loadSnapshot, nextLines, reportReasons, taskVerdict, ticketTaskVerdict, trailerReason } from '../src/index.js';
import type { ReasonClass, RepoSnapshot } from '../src/index.js';
import { fnv1a64 } from '../src/gate/hash.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, LANE_BODY, laneTicket, pinned, PLAN, REPORT } from '../../../test/helpers/lane.js';

const AT = { id: 'T-1', n: 2 };
const AGAIN = 'accord task-done T-1 2';
const TESTS = 'run the tests the brief names';
const COMPARE = `next: compare the --test pairs with the executor's report: correct a pair typed wrong and run ${AGAIN} again; when the two agree, `;
const FRESH = 'dispatch one fresh executor with the same brief and the reasons above';

const LINE = {
  report: `next: ${TESTS}, then run the same ${AGAIN} command again`,
  executorReport: 'next: build the brief again with accord brief T-1 2 --out brief-2.md, then dispatch one fresh executor with it and the reasons above',
  case: 'next: ' + FRESH,
  typedCase: COMPARE + FRESH,
  pair: `next: take the pairs again from the executor's report, one --test for each scenario that is not @ui, and run ${AGAIN} again`,
  tagLeft: `next: ${TESTS}, then run the same ${AGAIN} command again: it writes the missing tag`,
  tag: 'next: ask the owner which test the scenario keeps',
  typedTag: COMPARE + 'ask the owner which test the scenario keeps',
  commitAlone: `next: reword the commit as its reason says if you made it; if an executor made it, ${FRESH}`,
  commitBeside: 'next: reword the commit as its reason says if you made it; if an executor made it, the executor of a line above does that too',
  commitRule: 'next: run accord lint',
};

const hashed = (text: string): string => text.replace(/^plan_hash: .*$/m, () => `plan_hash: "${fnv1a64(text.split('---\n')[2])}"`);
type Cases = Parameters<typeof junit>[0];
const PASS: Cases = { 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' };
const snap = (over: Record<string, string> = {}, cases: Cases | null = PASS): RepoSnapshot => {
  const files: Record<string, string> = {
    'accord/config.yml': pinned('0.23.2'),
    'accord/tickets/T-1.md': laneTicket('T-1'),
    'accord/tickets/T-1/plan.md': PLAN,
    ...(cases === null ? {} : { [REPORT]: junit(cases) }),
    ...over,
  };
  return loadSnapshot({ files, tree: Object.keys(files).sort() });
};
const MAPS = [
  { ac: '@ac-1', test: 'export#writes-csv' },
  { ac: '@ac-2', test: 'export#escapes-commas' },
];

/** The verdict as task-done reads it: the reasons, their classes, and the lines those classes give. */
const told = (v: { reasons: string[]; classes?: ReasonClass[] }) => ({ reasons: v.reasons, classes: v.classes, next: nextLines(v.classes ?? [], AT) });

describe('the class of each reason core makes, and its line', () => {
  it('risk:regression a plan problem gets no line, since its reason says what to do', () => {
    const noPlan = loadSnapshot({ files: { 'accord/config.yml': pinned('0.23.2'), 'accord/tickets/T-1.md': laneTicket('T-1') }, tree: [] });
    const noVerify = '---\nplan_hash: "x"\n---\n## Task 1: A\ncovers: @ac-1\n';
    const cases: [ReturnType<typeof taskVerdict>, string][] = [
      [taskVerdict(noPlan, 'T-1', 1), 'no plan at accord/tickets/T-1/plan.md'],
      [taskVerdict(snap({ 'accord/tickets/T-1/plan.md': PLAN.replace(/^plan_hash: .*\n/m, '') }), 'T-1', 1), 'plan.md has no plan_hash'],
      [taskVerdict(snap({ 'accord/tickets/T-1/plan.md': PLAN.replace(/plan_hash: .*/, 'plan_hash: "fnv1a64:0000000000000000"') }), 'T-1', 1), 'plan.md changed since its plan_hash was recorded'],
      [taskVerdict(snap(), 'T-1', 9), 'the plan has no "## Task 9"'],
      [taskVerdict(snap({ 'accord/tickets/T-1/plan.md': hashed(noVerify) }), 'T-1', 1), 'task 1 has no verify: line'],
      [ticketTaskVerdict(snap(), 'T-9', MAPS), 'no ticket T-9'],
    ];
    for (const [verdict, start] of cases) {
      expect(verdict.reasons).toHaveLength(1);
      expect(verdict.reasons[0].startsWith(start), verdict.reasons[0]).toBe(true);
      expect(verdict.classes, start).toEqual(['plan']);
      expect(nextLines(verdict.classes ?? [], AT), start).toEqual([]);
    }
  });

  it('risk:regression no test report is the report class, and its line names another repository when the task is built there', () => {
    const want = { reasons: ['no test report is loaded; set tests.report and run the tests'], classes: ['report'], next: [LINE.report] };
    expect(told(taskVerdict(snap({}, null), 'T-1', 1))).toEqual(want);
    expect(told(ticketTaskVerdict(snap({}, null), 'T-1', MAPS))).toEqual(want);
    expect(nextLines(['report'], { ...AT, repo: 'tools' })).toEqual([`next: ${TESTS} in repository tools, then run the same ${AGAIN} command again`]);
  });

  it('risk:regression the executor report without its lines sends a fresh executor with a brief built again', () => {
    expect(reportReasons('')).toEqual(['the executor report has no "red reason:" line naming the behaviour the red test showed missing', 'the executor report has no "self-review:" line']);
    expect(nextLines(['executor-report', 'executor-report'], AT)).toEqual([LINE.executorReport]);
  });

  it('risk:regression a failed and a missing verify case are one class and one line', () => {
    const s = snap({ 'accord/tickets/T-1/plan.md': hashed(PLAN.replace('verify: export#writes-csv', 'verify: export#writes-csv, export#gone')) }, { ...PASS, 'export#writes-csv': 'failed' });
    expect(told(taskVerdict(s, 'T-1', 1))).toEqual({
      reasons: ['export#writes-csv is recorded failed in reports/junit.xml', 'export#gone is not in reports/junit.xml'],
      classes: ['case', 'case'],
      next: [LINE.case],
    });
  });

  it('risk:regression a red-first test that passes, or is not proven red, is a case', () => {
    const plan = hashed(
      ['---', 'baseline: abc1234', 'plan_hash: "x"', '---', '', '# Plan', '', '## Task 1: Step', 'covers: @ac-1, @ac-2', 'files: src/export.ts', 'verify: export#writes-csv (@ac-1) export#escapes-commas (@ac-2)', 'after: none', 'Do it.', ''].join('\n'),
    );
    const files = approved({ 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1', { body: LANE_BODY }), 'accord/tickets/T-1/plan.md': plan, [REPORT]: junit({ 'export#writes-csv': 'passed' }) }, 'T-1');
    const s = { ...loadSnapshot({ files, tree: Object.keys(files).sort() }), claimPins: { 'T-1': { pin: '0.24.0' } } };
    expect(told(taskVerdict(s, 'T-1', 1))).toEqual({
      reasons: ['export#writes-csv passes: a red-first test must fail before the behaviour exists', 'export#escapes-commas is not in the report (or skipped): not proven red'],
      classes: ['case', 'case'],
      next: [LINE.case],
    });
  });

  it('risk:regression a typed test recorded other than passed is a case', () => {
    expect(told(ticketTaskVerdict(snap({}, { ...PASS, 'export#escapes-commas': 'failed' }), 'T-1', MAPS))).toEqual({
      reasons: ['export#escapes-commas is recorded failed in reports/junit.xml'],
      classes: ['case'],
      next: [LINE.case],
    });
  });

  it('risk:regression a typed test not in the report is compared with the executor report before any executor, also beside a failed one', () => {
    const verdict = ticketTaskVerdict(snap({}, { 'export#writes-csv': 'failed' }), 'T-1', MAPS);
    expect(told(verdict)).toEqual({
      reasons: ['export#writes-csv is recorded failed in reports/junit.xml', 'export#escapes-commas is not in reports/junit.xml'],
      classes: ['case', 'typed-case'],
      next: [LINE.typedCase],
    });
    const line = nextLines(['typed-case'], AT)[0];
    expect(line.indexOf('compare')).toBeGreaterThan(-1);
    expect(line.indexOf('compare')).toBeLessThan(line.indexOf('fresh executor'));
  });

  it('risk:regression an unknown scenario, two pairs for one scenario and a scenario with no pair are one class', () => {
    const unknown = ticketTaskVerdict(snap(), 'T-1', [...MAPS, { ac: '@ac-9', test: 'export#writes-csv' }, { ac: '@ac-1', test: 'export#writes-csv' }]);
    expect(told(unknown)).toEqual({ reasons: ['@ac-1 is named by more than one --test', '@ac-9 is not a scenario of the ticket'], classes: ['pair', 'pair'], next: [LINE.pair] });
    expect(told(ticketTaskVerdict(snap(), 'T-1', [MAPS[0]]))).toEqual({ reasons: ['@ac-2 has no --test: every scenario that is not @ui needs one test'], classes: ['pair'], next: [LINE.pair] });
  });

  it('risk:regression a recorded task with a tag left open runs the tests and the command again', () => {
    expect(nextLines(['tag-left', 'tag-left'], AT)).toEqual([LINE.tagLeft]);
    expect(nextLines(['tag-left'], { ...AT, repo: 'tools' })).toEqual([`next: ${TESTS} in repository tools, then run the same ${AGAIN} command again: it writes the missing tag`]);
  });

  it('risk:data-loss a tag conflict of a plan goes to the owner', () => {
    expect(nextLines(['tag'], AT)).toEqual([LINE.tag]);
  });

  it('risk:data-loss a tag conflict of a typed test is compared first, then goes to the owner', () => {
    expect(nextLines(['typed-tag'], AT)).toEqual([LINE.typedTag]);
  });

  it('risk:data-loss no line of a pair or a tag class sends anyone or names the debug skill', () => {
    for (const cls of ['pair', 'tag-left', 'tag', 'typed-tag'] as const) {
      const lines = nextLines([cls], AT);
      expect(lines, cls).toHaveLength(1);
      expect(lines[0], cls).not.toMatch(/dispatch/i);
      expect(lines[0], cls).not.toContain('accord-debug');
    }
  });

  it('risk:regression a refused commit names a fresh executor alone, and the one already sent beside another line', () => {
    expect(trailerReason('abc1234', 'Signed-off-by: A')).toContain('carries the forbidden line');
    expect(commitRuleRefusal('abc1234', '"x" does not match y')).toContain('reword it');
    expect(nextLines(['commit', 'commit'], AT)).toEqual([LINE.commitAlone]);
    for (const [other, line] of [['case', LINE.case], ['typed-case', LINE.typedCase], ['executor-report', LINE.executorReport]] as const) {
      const lines = nextLines(['commit', other], AT);
      expect(lines, other).toEqual([line, LINE.commitBeside]);
      expect(lines.join('\n').match(/fresh executor/g), other).toHaveLength(1);
    }
  });

  it('risk:regression a commit rule that is not in force names accord lint', () => {
    expect(commitRuleNotInForce('commits.message.pattern /(/ does not compile')).toContain('run accord lint');
    expect(nextLines(['commit-rule'], AT)).toEqual([LINE.commitRule]);
  });

  it('risk:regression at most one line sends an executor, and the executor report takes the place of the cases', () => {
    expect(nextLines(['case', 'executor-report'], AT)).toEqual([LINE.executorReport]);
    expect(nextLines(['typed-case', 'executor-report'], AT)).toEqual([LINE.executorReport]);
    expect(nextLines(['case', 'typed-case'], AT)).toEqual([LINE.typedCase]);
  });

  it('risk:regression the lines come in one order, whatever order the reasons were made in', () => {
    expect(nextLines(['plan', 'commit-rule', 'commit', 'typed-tag', 'tag', 'tag-left', 'pair', 'case', 'executor-report', 'report'], AT)).toEqual([
      LINE.report,
      LINE.executorReport,
      LINE.pair,
      LINE.tagLeft,
      LINE.tag,
      LINE.typedTag,
      LINE.commitBeside,
      LINE.commitRule,
    ]);
    expect(nextLines(['commit', 'case', 'report'], AT)).toEqual([LINE.report, LINE.case, LINE.commitBeside]);
    expect(nextLines([], AT)).toEqual([]);
  });
});
