// Phase 10 D-13 (shrinking D-02), 10-ac-5r, 10-ac-11: from RED_FIRST_FROM `accord gate plan` asks the first task of a plan (of each slice) for one test id mapped `(@ac-n)` or one
// `manual: @ac-<n> — <reason>` line per criterion, and refuses a `manual:` line with no reason or for a criterion the ticket lacks. A ticket claimed under 0.23.1 gets no such finding.
import { describe, expect, it } from 'vitest';
import { gatePlan, loadSnapshot, RED_FIRST_FROM, redFirstTasks, scanJUnit, scanJUnitFailures, taskVerdict } from '../src/index.js';
import { parsePlan } from '../src/load/work.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';

const PLAN_FILE = 'accord/tickets/T-1/plan.md';
const HEAD = ['---', 'baseline: abc1234', '---', '', '# Plan', ''].join('\n');
const task = (n: number, lines: string[]): string => [`## Task ${n}: Step ${n}`, ...lines, 'Do the step.', ''].join('\n');
const RED = (map: string): string[] => ['covers: @ac-1, @ac-2', 'files: src/export.ts', `verify: ${map}`, 'after: none'];

const build = (plan: string, pin: string, opts: { body?: string; lane?: string; report?: string } = {}): RepoSnapshot => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1', { ...(opts.lane === undefined ? {} : { lane: opts.lane }), body: opts.body ?? LANE_BODY }),
      [PLAN_FILE]: plan,
      'src/export.ts': 'export const write = 1;\n',
      ...(opts.report === undefined ? {} : { 'reports/junit.xml': opts.report }),
    },
    'T-1',
  );
  return { ...loadSnapshot({ files, tree: Object.keys(files).sort() }), claimPins: { 'T-1': { pin } } };
};
const redFirst = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.plan-red-first');
const unmapped = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.plan-test-unmapped');
const one = (...lines: string[]): string => HEAD + task(1, [...RED('a#one (@ac-1)'), ...lines]);

describe('the manual: line of a plan task', () => {
  const read = (...lines: string[]) => parsePlan(PLAN_FILE, one(...lines)).plan.tasks[0].manual;

  it('risk:parsing a manual line reads its criterion and its reason, and no reason reads empty (10-ac-5r, D-13)', () => {
    expect(read('manual: @ac-2 — a live check on the owner\'s machine', '- manual: @ac-3 —', 'manual: @ac-4')).toEqual([
      { ac: '@ac-2', reason: "a live check on the owner's machine", line: 11 },
      { ac: '@ac-3', reason: '', line: 12 },
      { ac: '@ac-4', reason: '', line: 13 },
    ]);
  });

  it('risk:parsing a manual line in a fence or a comment is not read, and a task with none has no manual key (10-ac-5r, D-13)', () => {
    expect(read('```text', 'manual: @ac-2 — in a fence', '```', '<!-- manual: @ac-2 — in a comment -->')).toBeUndefined();
    expect(Object.hasOwn(parsePlan(PLAN_FILE, one()).plan.tasks[0], 'manual')).toBe(false);
  });

  it('risk:parsing a long hostile manual line is read in linear time (T-10-16)', () => {
    const started = Date.now();
    read('manual: ' + '— '.repeat(50000) + ' @ac-2 '.repeat(50000));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('gate.plan-red-first on an unsliced plan', () => {
  it('risk:regression RED_FIRST_FROM is 0.24.0 (10-ac-5r, D-13)', () => {
    expect(RED_FIRST_FROM).toBe('0.24.0');
  });

  it('risk:regression a first task that maps one criterion is refused naming the other, on its heading line (10-ac-5r, D-13)', () => {
    const r = gatePlan(build(one(), '0.24.0'), 'T-1');
    const found = redFirst(r);
    expect(found).toHaveLength(1);
    expect(found[0].level).toBe('error');
    expect(found[0].file).toBe(PLAN_FILE);
    expect(found[0].line).toBe(6);
    expect(found[0].reason).toContain('@ac-2');
    expect(found[0].reason).not.toContain('@ac-1');
    expect(r.verdict).toBe('fail');
  });

  it('risk:regression a manual line with a reason covers the criterion and plan-test-unmapped accepts it (10-ac-5r, D-13)', () => {
    const r = gatePlan(build(one("manual: @ac-2 — a live check on the owner's machine"), '0.24.0'), 'T-1');
    expect(redFirst(r)).toEqual([]);
    expect(unmapped(r)).toEqual([]);
    // The same plan without the manual line leaves @ac-2 unmapped too.
    expect(unmapped(gatePlan(build(one(), '0.24.0'), 'T-1')).map((f) => f.reason)).toEqual([expect.stringContaining('@ac-2')]);
  });

  it('risk:regression a task that maps both criteria passes, and a criterion both mapped and listed manual is not refused (10-ac-5r, D-13)', () => {
    const both = HEAD + task(1, RED('a#one (@ac-1) a#two (@ac-2)'));
    expect(redFirst(gatePlan(build(both, '0.24.0'), 'T-1'))).toEqual([]);
    expect(redFirst(gatePlan(build(HEAD + task(1, [...RED('a#one (@ac-1) a#two (@ac-2)'), 'manual: @ac-2 — also by hand']), '0.24.0'), 'T-1'))).toEqual([]);
  });

  it('risk:regression a manual line with no reason or for an unknown criterion is refused on its line (10-ac-5r, D-13)', () => {
    const empty = redFirst(gatePlan(build(one('manual: @ac-2 —'), '0.24.0'), 'T-1'));
    expect(empty.map((f) => f.line)).toEqual([11]);
    expect(empty[0].reason).toContain('no reason');
    const bare = redFirst(gatePlan(build(one('manual: @ac-2'), '0.24.0'), 'T-1'));
    expect(bare.map((f) => f.line)).toEqual([11]);
    const unknown = redFirst(gatePlan(build(one('manual: @ac-2 — by hand', 'manual: @ac-9 — x'), '0.24.0'), 'T-1'));
    expect(unknown.map((f) => f.line)).toEqual([12]);
    expect(unknown[0].reason).toContain('@ac-9');
  });

  it('risk:regression a @ui criterion is never named by the rule (10-ac-5r, D-13)', () => {
    const body = LANE_BODY.replace('@ac-2 @test:export#escapes-commas', '@ac-2 @ui');
    expect(redFirst(gatePlan(build(one(), '0.24.0', { body }), 'T-1'))).toEqual([]);
  });

  it('risk:regression only the first task is asked: a later task that maps nothing is not refused (10-ac-5r, D-13)', () => {
    const plan = HEAD + task(1, RED('a#one (@ac-1) a#two (@ac-2)')) + task(2, ['covers: @ac-1', 'files: src/export.ts', 'verify: a#one', 'after: 1']);
    expect(redFirst(gatePlan(build(plan, '0.24.0'), 'T-1'))).toEqual([]);
  });

  it('risk:regression a lane S ticket and a plan with no task are not asked (10-ac-5r, D-13)', () => {
    expect(redFirst(gatePlan(build(one(), '0.24.0', { lane: 'S' }), 'T-1'))).toEqual([]);
    expect(redFirst(gatePlan(build(HEAD, '0.24.0'), 'T-1'))).toEqual([]);
  });

  it('risk:regression a failed claim read applies the rule (10-ac-11)', () => {
    const snapshot = { ...build(one(), '0.24.0'), claimPins: { 'T-1': { error: 'git could not read the claim' } } };
    expect(redFirst(gatePlan(snapshot, 'T-1'))).toHaveLength(1);
  });

  it('risk:regression a ticket claimed under 0.23.1 gets no gate.plan-red-first finding and the old unmapped finding (10-ac-11)', () => {
    const r = gatePlan(build(one(), '0.23.1'), 'T-1');
    expect(redFirst(r)).toEqual([]);
    expect(unmapped(r).map((f) => f.reason)).toEqual(['@ac-2 is mapped to no test; write (@ac-2) after the verify id that proves it']);
    // At 0.23.1 a manual line covers nothing.
    expect(unmapped(gatePlan(build(one('manual: @ac-2 — by hand'), '0.23.1'), 'T-1'))).toHaveLength(1);
  });
});

describe('redFirstTasks', () => {
  it('risk:regression names task 1 with every non-@ui criterion as its scope, and nothing before the cut-off (10-ac-5r, D-13)', () => {
    const [first] = redFirstTasks(build(one(), '0.24.0'), 'T-1');
    expect([first.task.n, first.slice, first.scope]).toEqual([1, undefined, ['@ac-1', '@ac-2']]);
    expect(redFirstTasks(build(one(), '0.23.1'), 'T-1')).toEqual([]);
  });
});

describe('gate.plan-red-first on a sliced plan', () => {
  const slice = (n: number, tasks: string, covers: string): string => `## Slice ${n}: Part ${n}\ntasks: ${tasks}\ncovers: ${covers}\n\n`;
  const two = (second: string[]): string =>
    HEAD +
    slice(1, '1', '@ac-1') +
    slice(2, '2', '@ac-1, @ac-2') +
    task(1, ['covers: @ac-1', 'files: src/export.ts', 'verify: a#one (@ac-1)', 'after: none']) +
    task(2, ['covers: @ac-2', 'files: src/export.ts', ...second, 'after: 1']);

  it('risk:regression the first task of each slice covers that slice, and task 1 need not cover the last slice (10-ac-5r, D-13)', () => {
    const found = redFirst(gatePlan(build(two(['verify: a#plain']), '0.24.0'), 'T-1'));
    expect(found).toHaveLength(1);
    expect(found[0].line).toBe(redFirstLine(two(['verify: a#plain']), 2));
    expect(found[0].reason).toContain('task 2');
    expect(found[0].reason).toContain('slice 2');
    expect(found[0].reason).toContain('@ac-2');
    expect(found[0].reason).not.toContain('@ac-1');
  });

  it('risk:regression a last slice that maps or lists the criteria no earlier slice covers passes (10-ac-5r, D-13)', () => {
    expect(redFirst(gatePlan(build(two(['verify: a#two (@ac-2)']), '0.24.0'), 'T-1'))).toEqual([]);
    expect(redFirst(gatePlan(build(two(['verify: a#plain', 'manual: @ac-2 — by hand']), '0.24.0'), 'T-1'))).toEqual([]);
  });

  it('risk:regression a slice below the last is asked for its own covers only (10-ac-5r, D-13)', () => {
    // slice 1 covers @ac-1 and its first task maps nothing: refused naming @ac-1 on task 1; slice 2 is fine.
    const plan =
      HEAD +
      slice(1, '1', '@ac-1') +
      slice(2, '2', '@ac-2') +
      task(1, ['covers: @ac-1', 'files: src/export.ts', 'verify: a#plain', 'after: none']) +
      task(2, ['covers: @ac-2', 'files: src/export.ts', 'verify: a#two (@ac-2)', 'after: 1']);
    const found = redFirst(gatePlan(build(plan, '0.24.0'), 'T-1'));
    expect(found).toHaveLength(1);
    expect(found[0].reason).toContain('task 1');
    expect(found[0].reason).toContain('@ac-1');
    expect(found[0].reason).not.toContain('@ac-2');
  });

  it('risk:regression redFirstTasks names the first task of each slice, the last with every criterion no earlier slice covers (10-ac-5r, D-13)', () => {
    const got = redFirstTasks(build(two(['verify: a#plain']), '0.24.0'), 'T-1').map((x) => [x.task.n, x.slice, x.scope]);
    expect(got).toEqual([
      [1, 1, ['@ac-1']],
      [2, 2, ['@ac-2']],
    ]);
  });
});

/** The 1-based line of the heading of task `n` in `plan`. */
function redFirstLine(plan: string, n: number): number {
  return plan.split('\n').findIndex((l) => l.startsWith(`## Task ${n}:`)) + 1;
}

// Phase 10 D-13 (the D-02 Ruling it keeps: "fails" is proven from a test report), 10-ac-6r: `scanJUnitFailures` says how each case of a report failed, and `taskVerdict` of a red-first task is a pass when each of its
// mapped tests fails by assertion and a refusal naming a mapped test that passes. A later task and a ticket claimed under 0.23.1 keep the rule of passing tests.
const xml = (cases: Record<string, string>): string =>
  '<testsuites><testsuite name="all">' +
  Object.entries(cases)
    .map(([id, inner]) => {
      const [cls, name] = id.split('#');
      return `<testcase classname="${cls}" name="${name}">${inner}</testcase>`;
    })
    .join('') +
  '</testsuite></testsuites>\n';
const ASSERT = '<failure message="expected 1 to be 2" type="AssertionError">trace</failure>';
const BARE = '<failure/>';
const hashed = (plan: string): string => plan.replace('baseline: abc1234\n', `baseline: abc1234\nplan_hash: "${parsePlan(PLAN_FILE, plan).plan.bodyHash}"\n`);
const BOTH = hashed(HEAD + task(1, RED('a#one (@ac-1) a#two (@ac-2)')));
const verdictOf = (cases: Record<string, string>, pin = '0.24.0', plan = BOTH, n = 1) => taskVerdict(build(plan, pin, { report: xml(cases) }), 'T-1', n);

describe('scanJUnitFailures', () => {
  it('risk:parsing each case reads as passed, skipped, assertion or error, with the ids scanJUnit builds (10-ac-6r, D-13)', () => {
    const text = xml({
      'a#pass': '',
      'a#assert': ASSERT,
      'a#bare': BARE,
      'a#error': '<error message="boom"/>',
      'a#type': '<failure message="x is not a function" type="TypeError">trace</failure>',
      'a#syntax': '<failure type="SyntaxError"/>',
      'a#skip': '<skipped/>',
    });
    expect(scanJUnitFailures(text)).toEqual({
      'a#pass': 'passed',
      'a#assert': 'assertion',
      'a#bare': 'assertion',
      'a#error': 'error',
      'a#type': 'error',
      'a#syntax': 'error',
      'a#skip': 'skipped',
    });
    expect(Object.keys(scanJUnitFailures(text))).toEqual(Object.keys(scanJUnit(text)));
    const named = '<testsuite><testcase name="plain  test"><failure/></testcase></testsuite>';
    expect(Object.keys(scanJUnitFailures(named))).toEqual(Object.keys(scanJUnit(named)));
  });

  it('risk:parsing a case named twice keeps its worst kind, and a tag inside test output is no case (10-ac-6r, D-13)', () => {
    const twice = xml({ 'a#one': '' }).replace('</testsuite>', `<testcase classname="a" name="one"><error/></testcase><testcase classname="a" name="two"><skipped/></testcase><testcase classname="a" name="two">${ASSERT}</testcase></testsuite>`);
    expect(scanJUnitFailures(twice)).toEqual({ 'a#one': 'error', 'a#two': 'assertion' });
    const cdata = '<testsuite><testcase classname="a" name="one"><failure><![CDATA[<testcase classname="a" name="ghost"><error/></testcase>]]></failure></testcase></testsuite>';
    expect(scanJUnitFailures(cdata)).toEqual({ 'a#one': 'assertion' });
  });
});

describe('taskVerdict of a red-first task', () => {
  it('risk:regression a red-first task whose mapped tests all fail by assertion is a pass (10-ac-6r, D-13)', () => {
    expect(verdictOf({ 'a#one': ASSERT, 'a#two': BARE })).toEqual({ verdict: 'pass', reasons: [] });
  });

  it('risk:regression a mapped test that passes is refused naming it, and only it (10-ac-6r, D-13)', () => {
    expect(verdictOf({ 'a#one': ASSERT, 'a#two': '' })).toEqual({ verdict: 'fail', reasons: ['a#two passes: a red-first test must fail before the behaviour exists'], classes: ['case'] });
    expect(verdictOf({ 'a#one': '', 'a#two': '' }).reasons.map((r) => r.split(' ')[0])).toEqual(['a#one', 'a#two']);
  });

  it('risk:regression a task after the red-first task is recorded only when its tests pass, as before (10-ac-6r, D-13)', () => {
    const plan = hashed(HEAD + task(1, RED('a#one (@ac-1) a#two (@ac-2)')) + task(2, ['covers: @ac-1', 'files: src/export.ts', 'verify: a#one a#two', 'after: 1']));
    expect(verdictOf({ 'a#one': '', 'a#two': '' }, '0.24.0', plan, 2)).toEqual({ verdict: 'pass', reasons: [] });
    expect(verdictOf({ 'a#one': '', 'a#two': ASSERT }, '0.24.0', plan, 2)).toEqual({ verdict: 'fail', reasons: ['a#two is recorded failed in reports/junit.xml'], classes: ['case'] });
  });

  const NOTE = (test: string) => ({ test, kind: 'error' });

  it('risk:regression a mapped test that fails by an error other than an assertion is recorded with a note naming it, never refused (10-ac-6r, D-13, D-15)', () => {
    const type = '<failure message="x is not a function" type="TypeError">trace</failure>';
    expect(verdictOf({ 'a#one': ASSERT, 'a#two': type })).toEqual({ verdict: 'pass', reasons: [], notes: [NOTE('a#two')] });
    expect(verdictOf({ 'a#one': '<error message="boom"/>', 'a#two': '<failure type="SyntaxError"/>' })).toEqual({ verdict: 'pass', reasons: [], notes: [NOTE('a#one'), NOTE('a#two')] });
  });

  it('risk:regression a mapped test that is absent from the report or skipped in it is refused as not proven red, naming it (10-ac-6r, D-13)', () => {
    const missing = 'a#two is not in the report (or skipped): not proven red';
    expect(verdictOf({ 'a#one': ASSERT })).toEqual({ verdict: 'fail', reasons: [missing], classes: ['case'] });
    expect(verdictOf({ 'a#one': ASSERT, 'a#two': '<skipped/>' })).toEqual({ verdict: 'fail', reasons: [missing], classes: ['case'] });
  });

  it('risk:regression a refusal carries no note, and a passing test is refused whatever else fails by error (10-ac-6r, D-13)', () => {
    expect(verdictOf({ 'a#one': '', 'a#two': '<error/>' })).toEqual({ verdict: 'fail', reasons: ['a#one passes: a red-first test must fail before the behaviour exists'], classes: ['case'] });
  });

  it('risk:regression only the tests its verify line maps are proven red; a criterion covered by hand and an unmapped id are not (10-ac-6r, D-13)', () => {
    const plan = hashed(HEAD + task(1, ['covers: @ac-1, @ac-2', 'files: src/export.ts', 'verify: a#one (@ac-1) a#helper', 'after: none', 'manual: @ac-2 — a live check']));
    expect(verdictOf({ 'a#one': ASSERT, 'a#helper': '' }, '0.24.0', plan)).toEqual({ verdict: 'pass', reasons: [] });
    expect(verdictOf({ 'a#one': ASSERT, 'a#helper': BARE }, '0.24.0', plan)).toEqual({ verdict: 'fail', reasons: ['a#helper is recorded failed in reports/junit.xml'], classes: ['case'] });
  });

  // #456: a criterion the red-first task both maps and lists `manual:` (gate plan accepts it) has a test that guards today's behaviour and cannot fail first; that test must pass, and every other map stays red first.
  const MAPPED_MANUAL = hashed(HEAD + task(1, [...RED('a#one (@ac-1) a#two (@ac-2)'), "manual: @ac-2 — guards today's behaviour"]));

  it("risk:regression a red-first test mapped to a criterion the task lists manual must pass, not be proven red (#456)", () => {
    expect(verdictOf({ 'a#one': ASSERT, 'a#two': '' }, '0.24.0', MAPPED_MANUAL)).toEqual({ verdict: 'pass', reasons: [] });
    expect(verdictOf({ 'a#one': ASSERT, 'a#two': ASSERT }, '0.24.0', MAPPED_MANUAL)).toEqual({ verdict: 'fail', reasons: ['a#two is recorded failed in reports/junit.xml'], classes: ['case'] });
    expect(verdictOf({ 'a#one': ASSERT }, '0.24.0', MAPPED_MANUAL)).toEqual({ verdict: 'fail', reasons: ['a#two is not in reports/junit.xml'], classes: ['case'] });
  });

  it('risk:regression the other maps of a task with a mapped manual criterion still must be red first, and a test mapped to a manual and a red criterion stays red (#456)', () => {
    expect(verdictOf({ 'a#one': '', 'a#two': '' }, '0.24.0', MAPPED_MANUAL)).toEqual({ verdict: 'fail', reasons: ['a#one passes: a red-first test must fail before the behaviour exists'], classes: ['case'] });
    const shared = hashed(HEAD + task(1, [...RED('a#one (@ac-1) a#one (@ac-2)'), 'manual: @ac-2 — guards today']));
    // the verify line names a#one twice, so the reason is given once per mention, as for any repeated id
    const passing = verdictOf({ 'a#one': '' }, '0.24.0', shared);
    expect(passing.verdict).toBe('fail');
    expect(new Set(passing.reasons)).toEqual(new Set(['a#one passes: a red-first test must fail before the behaviour exists']));
    expect(verdictOf({ 'a#one': ASSERT }, '0.24.0', shared)).toEqual({ verdict: 'pass', reasons: [] });
  });

  it('risk:regression the report of another repository is read the same way (10-ac-6r, D-13)', () => {
    const text = xml({ 'a#one': ASSERT, 'a#two': '' });
    const other = { report: 'tools:build/junit.xml', tests: scanJUnit(text), failures: scanJUnitFailures(text) };
    expect(taskVerdict(build(BOTH, '0.24.0', { report: text }), 'T-1', 1, other)).toEqual({ verdict: 'fail', reasons: ['a#two passes: a red-first test must fail before the behaviour exists'], classes: ['case'] });
    // without the kinds the repository's task is judged on passing tests, as any task
    expect(taskVerdict(build(BOTH, '0.24.0', { report: text }), 'T-1', 1, { report: other.report, tests: other.tests }).reasons).toEqual(['a#one is recorded failed in tools:build/junit.xml']);
  });

  it('risk:regression a ticket claimed under 0.23.1 judges task 1 on passing tests as it did (10-ac-11)', () => {
    expect(verdictOf({ 'a#one': ASSERT, 'a#two': BARE }, '0.23.1')).toEqual({
      verdict: 'fail',
      reasons: ['a#one is recorded failed in reports/junit.xml', 'a#two is recorded failed in reports/junit.xml'],
      classes: ['case', 'case'],
    });
    expect(verdictOf({ 'a#one': '', 'a#two': '' }, '0.23.1')).toEqual({ verdict: 'pass', reasons: [] });
  });
});
