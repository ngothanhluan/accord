// Phase 10 D-13 (shrinking D-02, whose Ruling "'fails' is proven from a test report the CLI reads" D-13 keeps), 10-ac-6r, 10-ac-11: `accord task-done <id> <n>` on the red-first task of a plan claimed at or after 0.24.0 is recorded only when each
// test its `verify:` line maps fails by assertion in the report; a mapped test that passes is refused naming it. A later task keeps the rule of passing tests, and a ticket claimed under 0.23.1 gets the answer of b4477211.
import { existsSync, readFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadSnapshot, workOf } from '@accord-dev/accord-core';
import { claimedUnder, cleanup, commitAll, gitRun, makeLaneRepo, run } from './helpers/repo.js';
import { CONFIG, laneTicket, REPORT, writeReport } from '../../../test/helpers/lane.js';

const PLAN_FILE = 'accord/tickets/T-1/plan.md';
// The two cases the ticket's scenarios already carry as @test: tags, so a recorded task writes no tag.
const ONE = 'export#writes-csv';
const TWO = 'export#escapes-commas';
const ASSERT = '<failure message="expected 1 to be 2" type="AssertionError">trace</failure>';
const PASS = '';

const task = (n: number, covers: string, verify: string, after = 'none'): string => [`## Task ${n}: Step ${n}`, `covers: ${covers}`, 'files: src/export.ts', `verify: ${verify}`, `after: ${after}`, 'Do the step.', ''].join('\n');
const RED_FIRST = task(1, '@ac-1, @ac-2', `${ONE} (@ac-1) ${TWO} (@ac-2)`);
const LATER = task(2, '@ac-1', `${ONE} ${TWO}`, '1');
const report = (cases: Record<string, string>): string =>
  '<testsuites><testsuite name="all">' +
  Object.entries(cases)
    .map(([id, inner]) => {
      const [cls, name] = id.split('#');
      return `<testcase classname="${cls}" name="${name}">${inner}</testcase>`;
    })
    .join('') +
  '</testsuite></testsuites>\n';

/** The plan text with its plan_hash recorded, as `accord gate plan` writes it. */
function planned(body: string): string {
  const plan = ['---', 'baseline: abc1234', '---', '', '# Plan', '', body].join('\n');
  const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), [PLAN_FILE]: plan }, tree: [] });
  const hash = workOf(snapshot, 'T-1')?.plan?.bodyHash;
  expect(hash).toBeDefined();
  return plan.replace('---\n', `---\nplan_hash: "${hash}"\n`);
}

/** A lane M ticket claimed under `pin` with `body` as its plan and `cases` as the test report, the report newer than HEAD and the executor's reports of tasks 1 and 2 written. */
function built(pin: string, body: string, cases: Record<string, string>): string {
  const repo = makeLaneRepo({ [PLAN_FILE]: planned(body), [REPORT]: report(cases) });
  claimedUnder(repo, pin);
  commitAll(repo);
  const later = new Date(Date.now() + 5000);
  utimesSync(join(repo, REPORT), later, later);
  for (const n of [1, 2]) writeReport(repo, 'T-1', n);
  return repo;
}
const LEDGER = (repo: string): string => join(repo, 'accord', 'tickets', 'T-1', 'ledger.md');
const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim().slice(0, 12);

it('risk:regression task-done records a red-first task whose mapped tests fail by assertion (10-ac-6r, D-13)', async () => {
  const repo = built('0.24.0', RED_FIRST, { [ONE]: ASSERT, [TWO]: '<failure/>' });
  try {
    const r = await run(['task-done', 'T-1', '1'], repo);
    expect({ code: r.code, out: r.out }).toEqual({ code: 0, out: `recorded task 1 done at ${head(repo)} in accord/tickets/T-1/ledger.md\n` });
    expect(readFileSync(LEDGER(repo), 'utf8')).toContain(`- task 1 done ${head(repo)}\n`);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression task-done refuses a red-first task whose mapped test passes, naming it, and records nothing (10-ac-6r, D-13)', async () => {
  const repo = built('0.24.0', RED_FIRST, { [ONE]: ASSERT, [TWO]: PASS });
  try {
    const r = await run(['task-done', 'T-1', '1'], repo);
    expect({ code: r.code, out: r.out }).toEqual({ code: 1, out: `task 1 of T-1 is not done:\n  ${TWO} passes: a red-first test must fail before the behaviour exists\nnext: dispatch one fresh executor with the same brief and the reasons above\n` });
    expect(existsSync(LEDGER(repo))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a later task that cites the red-first tests is recorded only when they pass (10-ac-6r, D-13)', async () => {
  const failing = built('0.24.0', RED_FIRST + LATER, { [ONE]: PASS, [TWO]: ASSERT });
  const passing = built('0.24.0', RED_FIRST + LATER, { [ONE]: PASS, [TWO]: PASS });
  try {
    const no = await run(['task-done', 'T-1', '2'], failing);
    expect({ code: no.code, out: no.out }).toEqual({ code: 1, out: `task 2 of T-1 is not done:\n  ${TWO} is recorded failed in reports/junit.xml\nnext: dispatch one fresh executor with the same brief and the reasons above\n` });
    const yes = await run(['task-done', 'T-1', '2'], passing);
    expect({ code: yes.code, out: yes.out }).toEqual({ code: 0, out: `recorded task 2 done at ${head(passing)} in accord/tickets/T-1/ledger.md\n` });
  } finally {
    cleanup(failing);
    cleanup(passing);
  }
}, 120_000);

it("risk:regression task-done records a red-first task whose test mapped to a criterion it lists manual passes, and refuses it when that test fails (#456)", async () => {
  const plan = RED_FIRST.replace('after: none\n', "after: none\nmanual: @ac-2 — guards today's behaviour\n");
  const passing = built('0.24.0', plan, { [ONE]: ASSERT, [TWO]: PASS });
  const failing = built('0.24.0', plan, { [ONE]: ASSERT, [TWO]: ASSERT });
  try {
    const yes = await run(['task-done', 'T-1', '1'], passing);
    expect({ code: yes.code, out: yes.out }).toEqual({ code: 0, out: `recorded task 1 done at ${head(passing)} in accord/tickets/T-1/ledger.md\n` });
    const no = await run(['task-done', 'T-1', '1'], failing);
    expect({ code: no.code, out: no.out }).toEqual({ code: 1, out: `task 1 of T-1 is not done:\n  ${TWO} is recorded failed in reports/junit.xml\nnext: dispatch one fresh executor with the same brief and the reasons above\n` });
    expect(existsSync(LEDGER(failing))).toBe(false);
  } finally {
    cleanup(passing);
    cleanup(failing);
  }
}, 120_000);

const NOTE = (id: string): string => `note: ${id} fails with error, not an assertion: the red-first task is recorded; check that the test fails for the missing behaviour\n`;

it('risk:regression a mapped test that fails by a TypeError is recorded and the output holds a note naming it and error (10-ac-6r, D-13, D-15)', async () => {
  const repo = built('0.24.0', RED_FIRST, { [ONE]: ASSERT, [TWO]: '<failure message="x is not a function" type="TypeError">trace</failure>' });
  try {
    const r = await run(['task-done', 'T-1', '1'], repo);
    expect({ code: r.code, out: r.out }).toEqual({ code: 0, out: `recorded task 1 done at ${head(repo)} in accord/tickets/T-1/ledger.md\n` + NOTE(TWO) });
    expect(readFileSync(LEDGER(repo), 'utf8')).toContain(`- task 1 done ${head(repo)}\n`);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a mapped test absent from the report or skipped in it is refused as not proven red, naming it (10-ac-6r, D-13)', async () => {
  const absent = built('0.24.0', RED_FIRST, { [ONE]: ASSERT });
  const skipped = built('0.24.0', RED_FIRST, { [ONE]: ASSERT, [TWO]: '<skipped/>' });
  try {
    for (const repo of [absent, skipped]) {
      const r = await run(['task-done', 'T-1', '1'], repo);
      expect({ code: r.code, out: r.out }).toEqual({ code: 1, out: `task 1 of T-1 is not done:\n  ${TWO} is not in the report (or skipped): not proven red\nnext: dispatch one fresh executor with the same brief and the reasons above\n` });
      expect(existsSync(LEDGER(repo))).toBe(false);
    }
  } finally {
    cleanup(absent);
    cleanup(skipped);
  }
}, 120_000);

it('risk:regression a ticket claimed under 0.23.1 judges task 1 on passing tests: a failing case is refused with the text of b4477211, byte for byte (10-ac-11)', async () => {
  const failing = built('0.23.1', RED_FIRST, { [ONE]: ASSERT, [TWO]: '<failure/>' });
  const errored = built('0.23.1', RED_FIRST, { [ONE]: ASSERT, [TWO]: '<failure type="TypeError"/>' });
  const passing = built('0.23.1', RED_FIRST, { [ONE]: PASS, [TWO]: PASS });
  try {
    // Captured from `node packages/cli/dist/cli.js task-done T-1 1` of the CLI built at b4477211 (0.23.1) on these fixtures, claimed under 0.23.1.
    const OLD_REFUSAL = {
      code: 1,
      out: 'task 1 of T-1 is not done:\n  export#writes-csv is recorded failed in reports/junit.xml\n  export#escapes-commas is recorded failed in reports/junit.xml\nnext: dispatch one fresh executor with the same brief and the reasons above\n',
    };
    for (const repo of [failing, errored]) {
      const r = await run(['task-done', 'T-1', '1'], repo);
      expect({ code: r.code, out: r.out }).toEqual(OLD_REFUSAL);
      expect(existsSync(LEDGER(repo))).toBe(false);
    }
    const yes = await run(['task-done', 'T-1', '1'], passing);
    expect({ code: yes.code, out: yes.out }).toEqual({ code: 0, out: `recorded task 1 done at ${head(passing)} in accord/tickets/T-1/ledger.md\n` });
  } finally {
    cleanup(failing);
    cleanup(errored);
    cleanup(passing);
  }
}, 120_000);
