// Phase 10 D-13 (shrinking D-02), 10-ac-5r, 10-ac-11: `accord gate plan` on real git reads the claim pin and, from 0.24.0, asks the first task of a plan (of each slice) for a test id mapped
// `(@ac-n)` or a `manual: @ac-<n> — <reason>` line per criterion; a ticket claimed under 0.23.1 gets the answer it got at b4477211, byte for byte.
import { expect, it } from 'vitest';
import { claimedUnder, cleanup, commitAll, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { laneTicket } from '../../../test/helpers/lane.js';

interface Found { rule: string; level: string; reason?: string; file?: string; line?: number }
const PLAN_FILE = 'accord/tickets/T-1/plan.md';
const HEAD = ['---', 'baseline: BASELINE', '---', '', '# Plan', ''].join('\n');
const task = (n: number, lines: string[]): string => [`## Task ${n}: Step ${n}`, ...lines, 'Do the step.', ''].join('\n');
const RED = (map: string, after = 'none'): string[] => ['covers: @ac-1, @ac-2, D-01', 'files: src/export.ts', `verify: ${map}`, `after: ${after}`];
const slice = (n: number, tasks: string, covers: string): string => `## Slice ${n}: Part ${n}\ntasks: ${tasks}\ncovers: ${covers}\n\n`;

// The answer of the CLI built at b4477211 (0.23.1) to `accord gate plan T-1` on the plan of the last case below: one warning, one error, no gate.plan-red-first.
const OLD_TEXT = {
  code: 1,
  out:
    "accord/tests-baseline.txt: warning gate.tests-baseline-missing accord/tests-baseline.txt does not exist, so every test case already in the suite counts as untraced at the Done gate; ask the owner, at the plan stage's baseline tests step and never before it, whether to run accord tests baseline\n" +
    'accord/tickets/T-1/plan.md: error gate.plan-test-unmapped @ac-2 is mapped to no test; write (@ac-2) after the verify id that proves it\n' +
    '1 errors, 1 warnings\n',
  err: '',
};

/** A lane M ticket claimed under `pin` whose plan is `plan` (BASELINE replaced by the commit the plan was written against). */
async function planned(pin: string, plan: string): Promise<string> {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1') });
  claimedUnder(repo, pin);
  await run(['approve', 'T-1'], repo);
  const first = commitAll(repo);
  writeFiles(repo, { [PLAN_FILE]: plan.replace('BASELINE', first) });
  commitAll(repo);
  return repo;
}
const gate = async (repo: string, rule = 'gate.plan-red-first'): Promise<{ code: number; found: Found[] }> => {
  const r = await run(['gate', 'plan', 'T-1', '--json'], repo);
  return { code: r.code, found: (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === rule) };
};

it('risk:regression accord gate plan refuses a first task that maps one of two criteria, and a manual line with a reason passes it (10-ac-5r, D-13)', async () => {
  const refused = await planned('0.24.0', HEAD + task(1, RED('a#one (@ac-1)')));
  const passed = await planned('0.24.0', HEAD + task(1, [...RED('a#one (@ac-1)'), "manual: @ac-2 — a live check on the owner's machine"]));
  try {
    const got = await gate(refused);
    expect(got.code).toBe(1);
    expect(got.found).toHaveLength(1);
    expect(got.found[0]).toMatchObject({ level: 'error', file: PLAN_FILE, line: 6 });
    expect(got.found[0].reason).toContain('@ac-2');
    const ok = await gate(passed);
    expect(ok.found).toEqual([]);
    // The criterion the manual line covers is not left as an unmapped test either.
    expect((await gate(passed, 'gate.plan-test-unmapped')).found).toEqual([]);
    expect((await gate(refused, 'gate.plan-test-unmapped')).found).toHaveLength(1);
  } finally {
    cleanup(refused);
    cleanup(passed);
  }
}, 120_000);

it('risk:regression a manual line with no reason or for an unknown criterion is refused naming its line (10-ac-5r, D-13)', async () => {
  const noReason = await planned('0.24.0', HEAD + task(1, [...RED('a#one (@ac-1)'), 'manual: @ac-2 —']));
  const unknown = await planned('0.24.0', HEAD + task(1, [...RED('a#one (@ac-1)'), 'manual: @ac-2 — by hand', 'manual: @ac-9 — x']));
  try {
    const empty = await gate(noReason);
    expect(empty.code).toBe(1);
    expect(empty.found.map((f) => f.line)).toEqual([11]);
    expect(empty.found[0].reason).toContain('no reason');
    const bad = await gate(unknown);
    expect(bad.found.map((f) => f.line)).toEqual([12]);
    expect(bad.found[0].reason).toContain('@ac-9');
  } finally {
    cleanup(noReason);
    cleanup(unknown);
  }
}, 120_000);

it('risk:regression on a sliced plan the first task of each slice is asked, and task 1 need not cover the last slice (10-ac-5r, D-13)', async () => {
  const plan = (second: string[]): string =>
    HEAD + slice(1, '1', '@ac-1') + slice(2, '2', '@ac-1, @ac-2') + task(1, ['covers: @ac-1, D-01', 'files: src/export.ts', 'verify: a#one (@ac-1)', 'after: none']) + task(2, ['covers: @ac-2', 'files: src/export.ts', ...second, 'after: 1']);
  const refused = await planned('0.24.0', plan(['verify: a#plain']));
  const passed = await planned('0.24.0', plan(['verify: a#two (@ac-2)']));
  try {
    const got = await gate(refused);
    expect(got.code).toBe(1);
    expect(got.found).toHaveLength(1);
    expect(got.found[0].reason).toContain('task 2');
    expect(got.found[0].reason).toContain('@ac-2');
    expect((await gate(passed)).found).toEqual([]);
  } finally {
    cleanup(refused);
    cleanup(passed);
  }
}, 120_000);

it('risk:regression a ticket claimed under 0.23.1 gets no gate.plan-red-first finding and the text of b4477211 byte for byte (10-ac-11)', async () => {
  const repo = await planned('0.23.1', HEAD + task(1, RED('a#one (@ac-1)')));
  try {
    expect((await gate(repo)).found).toEqual([]);
    // Captured from `node packages/cli/dist/cli.js gate plan T-1` of the CLI built at b4477211 (0.23.1), on this plan and the same ticket.
    const text = await run(['gate', 'plan', 'T-1'], repo);
    expect({ code: text.code, out: text.out, err: text.err }).toEqual(OLD_TEXT);
  } finally {
    cleanup(repo);
  }
}, 120_000);
