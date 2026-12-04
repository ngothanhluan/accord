// #466 on real git: `accord gate done` hands the test policy the branch's git status paths and the baseline texts, so a case another pull request put on the
// default branch (merged into the ticket branch) is a warning, while the ticket's own committed, uncommitted and unmapped cases stay errors.
import { afterEach, describe, expect, it } from 'vitest';
import { run, writeFiles, commitMsg } from './helpers/repo.js';
import { cleanupRepos, CASES, defaultBranchRepo, freshReport } from './helpers/default-branch.js';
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
