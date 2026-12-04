// #466 on real git: `accord gate done` hands the test policy the branch's git status paths and the baseline texts, so a case another pull request put on the
// default branch (merged into the ticket branch) is a warning, while the ticket's own committed, uncommitted and unmapped cases stay errors.
import { afterEach, describe, expect, it } from 'vitest';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { CASES, cleanupRepos, defaultBranchRepo, freshReport, landOnMain, MARK, OLD_BASELINE, STRICT } from './helpers/default-branch.js';
import { REPORT, junit } from '../../../test/helpers/lane.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const T = 120_000;
const UNTRACED = (id: string): string =>
  `test "${id}" is named by no scenario's @test:, carries no risk:, and is not in accord/tests-baseline.txt`;
const UNMAPPED_HINT =
  "; its class name is no file of this repository, so the gate cannot tell whether it came with the default branch: if it did, add it to the baseline with accord tests baseline --from-default-branch --include-unmapped, which takes --yes only on the owner's yes (plan-baseline.md)";
const TAIL =
  "trace each with @test: or risk:, or add them to the baseline with accord tests baseline --from-default-branch, which takes --yes only on the owner's yes (plan-baseline.md)";
const DEFAULT_N2 = (shown: string): string =>
  `2 untraced test cases came with the default branch: this branch does not change their test files, so they do not block Done (${shown}); ${TAIL}`;
const DEFAULT_N1 = (shown: string): string =>
  `1 untraced test case came with the default branch: this branch does not change its test file, so it does not block Done (${shown}); ${TAIL}`;

type Found = { rule: string; level: string; file: string; reason: string };
async function findings(repo: string, rule: string): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === rule);
}

afterEach(cleanupRepos);

describe('gate done on a ticket branch that merged a test from the default branch (#466)', () => {
  it('risk:regression the cases from the default branch are one warning, the ticket\'s own cases are errors (#466)', async () => {
    const { repo } = defaultBranchRepo();
    const errors = await findings(repo, 'gate.test-untraced');
    expect(errors.map((f) => f.reason)).toEqual([
      UNTRACED('Shop.Tests.CartTests#adds-item') + UNMAPPED_HINT,
      UNTRACED('test/own.test.ts#mine'),
      UNTRACED('test/wip.test.ts#wip'),
    ]);
    expect(errors.every((f) => f.level === 'error' && f.file === REPORT)).toBe(true);
    const warn = await findings(repo, 'gate.test-untraced-default');
    expect(warn).toHaveLength(1);
    expect(warn[0].level).toBe('warning');
    expect(warn[0].reason).toBe(DEFAULT_N2('test/main.test.ts#from-main, test/other.test.ts#from-pr'));
    expect(Object.keys(CASES)).toHaveLength(5);
  }, T);

  it('risk:regression a case of a file this branch changes is an error again (#466)', async () => {
    const { repo } = defaultBranchRepo();
    const main = join(repo, 'test', 'main.test.ts');
    writeFiles(repo, { 'test/main.test.ts': readFileSync(main, 'utf8') + "it('added-here', () => {});\n" });
    commitMsg(repo, 'adds a case to main.test.ts');
    writeFiles(repo, { [REPORT]: junit({ ...CASES, 'test/main.test.ts#added-here': 'passed' }) });
    freshReport(repo);
    const errors = (await findings(repo, 'gate.test-untraced')).map((f) => f.reason);
    expect(errors).toContain(UNTRACED('test/main.test.ts#from-main'));
    expect(errors).toContain(UNTRACED('test/main.test.ts#added-here'));
    const warn = await findings(repo, 'gate.test-untraced-default');
    expect(warn.map((f) => f.reason)).toEqual([DEFAULT_N1('test/other.test.ts#from-pr')]);
  }, T);
});

const BASELINED_OWN = (id: string, file: string): string =>
  `test "${id}" is under a "# from the default branch" line this branch added to accord/tests-baseline.txt, but this branch changes its test file ${file}, so it is the ticket's own case: remove its line and trace it with @test: or risk:`;
const BRANCH_ONLY = (id: string, base7: string): string =>
  `test "${id}" is named by no scenario's @test: and carries no risk:, and its line in accord/tests-baseline.txt is not on the default branch (merge base ${base7}): under tests.baseline: strict a baseline line counts at Done only once it is on the default branch`;
const SHOP = 'Shop.Tests.CartTests#adds-item';
const BASELINE = 'accord/tests-baseline.txt';

async function reasons(repo: string): Promise<string[]> {
  return (await findings(repo, 'gate.test-untraced')).map((f) => f.reason);
}
const append = (repo: string, text: string): void => {
  writeFiles(repo, { [BASELINE]: readFileSync(join(repo, 'accord', 'tests-baseline.txt'), 'utf8') + text });
};

describe('both baseline modes on real git (#466)', () => {
  it('risk:regression flexible: a marked line for a case of a file the branch changes fails Done (#466)', async () => {
    const { repo, pr } = defaultBranchRepo();
    append(repo, MARK(pr) + '\ntest/own.test.ts#mine\n');
    commitMsg(repo, 'baseline');
    freshReport(repo);
    const f = (await findings(repo, 'gate.test-untraced')).filter((x) => x.file === BASELINE);
    expect(f.map((x) => x.reason)).toEqual([BASELINED_OWN('test/own.test.ts#mine', 'test/own.test.ts')]);
    const r = await run(['gate', 'done', 'T-1', '--json'], repo);
    expect(JSON.parse(r.out).verdict).toBe('fail');
  }, T);

  it('risk:regression flexible: a marked line for the unmapped case exempts it, the accepted risk of the default (#466)', async () => {
    const { repo, pr } = defaultBranchRepo();
    append(repo, MARK(pr) + `\n${SHOP}\n`);
    commitMsg(repo, 'baseline');
    freshReport(repo);
    const r = await reasons(repo);
    expect(r.some((x) => x.includes(SHOP))).toBe(false);
    expect(r).toContain(UNTRACED('test/own.test.ts#mine'));
  }, T);

  it('risk:regression strict: a hand-written marked line on the branch for the unmapped case still fails, committed or not (#466)', async () => {
    const { repo, pr } = defaultBranchRepo({ config: STRICT });
    const base7 = gitRun(repo, 'merge-base', 'origin/main', 'HEAD').trim().slice(0, 7);
    append(repo, MARK(pr) + `\n${SHOP}\n`);
    // uncommitted
    expect(await reasons(repo)).toContain(BRANCH_ONLY(SHOP, base7) + UNMAPPED_HINT);
    commitMsg(repo, 'baseline');
    freshReport(repo);
    expect(await reasons(repo)).toContain(BRANCH_ONLY(SHOP, base7) + UNMAPPED_HINT);
    const r = await run(['gate', 'done', 'T-1', '--json'], repo);
    expect(JSON.parse(r.out).verdict).toBe('fail');
  }, T);

  it('risk:regression strict control: the same line landed on the default branch exempts the case (#466)', async () => {
    const { repo, pr } = defaultBranchRepo({ config: STRICT });
    landOnMain(repo, { [BASELINE]: OLD_BASELINE + MARK(pr) + `\n${SHOP}\n` }, 'baseline on main');
    const r = await reasons(repo);
    expect(r.some((x) => x.includes(SHOP))).toBe(false);
    expect(r).toContain(UNTRACED('test/own.test.ts#mine'));
    expect(r).toContain(UNTRACED('test/wip.test.ts#wip'));
  }, T);

  it('risk:regression strict: a baseline file absent at the merge base is an empty baseline (#466)', async () => {
    const { repo } = defaultBranchRepo({ config: STRICT, baseline: null });
    const base7 = gitRun(repo, 'merge-base', 'origin/main', 'HEAD').trim().slice(0, 7);
    writeFiles(repo, { [BASELINE]: OLD_BASELINE, [REPORT]: junit({ ...CASES, 'legacy#kept': 'passed' }) });
    commitMsg(repo, 'adopt the baseline');
    freshReport(repo);
    expect(await reasons(repo)).toContain(BRANCH_ONLY('legacy#kept', base7) + UNMAPPED_HINT);
  }, T);
});

describe('an empty branch diff (#466 review)', () => {
  it('risk:regression a branch that changes nothing from the merge base keeps every untraced case an error (#466)', async () => {
    const { repo } = defaultBranchRepo();
    gitRun(repo, 'reset', '--hard', '-q', 'origin/main');
    gitRun(repo, 'clean', '-fdq', '--', 'test', 'src');
    writeFiles(repo, { [REPORT]: junit(CASES) });
    freshReport(repo);
    expect(await findings(repo, 'gate.test-untraced-default')).toEqual([]);
    const errors = (await findings(repo, 'gate.test-untraced')).map((f) => f.reason);
    expect(errors.some((r) => r.includes('test/main.test.ts#from-main'))).toBe(true);
  }, T);
});
