// #466: `accord tests baseline --from-default-branch` lists the untraced cases by the branch's diff and, on --yes, appends the ones that came with the default branch:
// flexible (the default) in the working tree under one marker line, strict on a new branch of origin's default branch. Real git with a bare origin.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitRun, run } from './helpers/repo.js';
import { cleanupRepos, defaultBranchRepo } from './helpers/default-branch.js';

const T = 120_000;
const HEADER_1 = '# Test cases that existed before the test policy applied. One report case id per line.';
const HEADER_2 =
  '# By hand this file only shrinks: a case removed from the suite or traced to a criterion comes off. Only accord tests baseline --from-default-branch adds lines, under a "# from the default branch at <commit>" line; under tests.baseline: strict they are added on a branch of the default branch and count at accord gate done only once they are on it.';
const FLAGS_ERROR = '--yes and --include-unmapped go with --from-default-branch';
const NO_YES =
  "nothing written; show the owner these lists, and only on the owner's yes run accord tests baseline --from-default-branch --yes, adding --include-unmapped to also append the cases that map to no file once the owner has checked that none is a test this branch added";

afterEach(cleanupRepos);

const baselinePath = (repo: string): string => join(repo, 'accord', 'tests-baseline.txt');

describe('accord tests baseline --from-default-branch, the dry run (#466)', () => {
  it('risk:regression it prints the three groups by the branch diff and writes nothing (#466)', async () => {
    const { repo } = defaultBranchRepo();
    const before = { file: readFileSync(baselinePath(repo), 'utf8'), head: gitRun(repo, 'rev-parse', 'HEAD'), status: gitRun(repo, 'status', '--porcelain') };
    const r = await run(['tests', 'baseline', '--from-default-branch'], repo);
    expect(r.code).toBe(0);
    expect(r.out).toBe(
      [
        'came with the default branch, in test files this branch does not change: 2',
        '  test/main.test.ts#from-main',
        '  test/other.test.ts#from-pr',
        'map to no file of this repository: 1',
        '  Shop.Tests.CartTests#adds-item',
        'files this branch changes whose path holds "test": src/Shop.Tests/CartTests.cs, test/own.test.ts, test/wip.test.ts',
        'in test files this branch changes, never appended (trace each with @test: or risk:): 2',
        '  test/own.test.ts#mine',
        '  test/wip.test.ts#wip',
        NO_YES,
        '',
      ].join('\n'),
    );
    expect(readFileSync(baselinePath(repo), 'utf8')).toBe(before.file);
    expect(gitRun(repo, 'rev-parse', 'HEAD')).toBe(before.head);
    expect(gitRun(repo, 'status', '--porcelain')).toBe(before.status);
  }, T);

  it('risk:regression --yes and --include-unmapped alone are usage errors (#466)', async () => {
    const { repo } = defaultBranchRepo();
    for (const flag of ['--yes', '--include-unmapped']) {
      const r = await run(['tests', 'baseline', flag], repo);
      expect(r.code, flag).toBe(2);
      expect(r.err, flag).toContain(FLAGS_ERROR);
    }
  }, T);

  it('risk:regression the plain command refuses an existing file, names the new command, and writes the new header (#466)', async () => {
    const { repo } = defaultBranchRepo();
    const r = await run(['tests', 'baseline'], repo);
    expect(r.code).toBe(2);
    expect(r.err).toContain('accord tests baseline --from-default-branch');
    expect(r.err).toContain('accord/tests-baseline.txt already exists');
    rmSync(baselinePath(repo));
    const w = await run(['tests', 'baseline'], repo);
    expect(w.code).toBe(0);
    expect(readFileSync(baselinePath(repo), 'utf8').split('\n').slice(0, 2)).toEqual([HEADER_1, HEADER_2]);
  }, T);
});
