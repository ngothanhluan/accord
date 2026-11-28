// Phase 10 D-13 (shrinking D-02), 10-ac-5r, 10-ac-11: from RED_FIRST_FROM `accord gate plan` asks the first task of a plan (of each slice) for one test id mapped `(@ac-n)` or one
// `manual: @ac-<n> — <reason>` line per criterion, and refuses a `manual:` line with no reason or for a criterion the ticket lacks. A ticket claimed under 0.23.1 gets no such finding.
import { describe, expect, it } from 'vitest';
import { gatePlan, loadSnapshot, RED_FIRST_FROM, redFirstTasks } from '../src/index.js';
import { parsePlan } from '../src/load/work.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';

const PLAN_FILE = 'accord/tickets/T-1/plan.md';
const HEAD = ['---', 'baseline: abc1234', '---', '', '# Plan', ''].join('\n');
const task = (n: number, lines: string[]): string => [`## Task ${n}: Step ${n}`, ...lines, 'Do the step.', ''].join('\n');
const RED = (map: string): string[] => ['covers: @ac-1, @ac-2', 'files: src/export.ts', `verify: ${map}`, 'after: none'];

const build = (plan: string, pin: string, opts: { body?: string; lane?: string } = {}): RepoSnapshot => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1', { ...(opts.lane === undefined ? {} : { lane: opts.lane }), body: opts.body ?? LANE_BODY }),
      [PLAN_FILE]: plan,
      'src/export.ts': 'export const write = 1;\n',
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
