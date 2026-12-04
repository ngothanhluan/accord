// #466: `accord tests baseline --from-default-branch` lists the untraced cases by the branch's diff and, on --yes, appends the ones that came with the default branch:
// flexible (the default) in the working tree under one marker line, strict on a new branch of origin's default branch. Real git with a bare origin.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendedBlocks } from '@accord-dev/accord-core';
import { gitRun, run } from './helpers/repo.js';
import { cleanupRepos, defaultBranchRepo, freshReport, MARK, OLD_BASELINE } from './helpers/default-branch.js';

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

const mergeBase = (repo: string): string => gitRun(repo, 'merge-base', 'origin/main', 'HEAD').trim();
type Found = { rule: string; level: string; file: string; reason: string };
async function findings(repo: string, rule: string): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === rule);
}
const IDS = ['test/main.test.ts#from-main', 'test/other.test.ts#from-pr'];
const APPENDED = (n: number, mb: string): string =>
  `appended ${n} case id${n === 1 ? '' : 's'} to accord/tests-baseline.txt under "# from the default branch at ${mb}"; commit the file\n`;

describe('flexible --yes appends on the ticket branch (#466)', () => {
  it('risk:regression --yes appends one marked block in the working tree and commits and pushes nothing (#466)', async () => {
    const { repo } = defaultBranchRepo();
    const head = gitRun(repo, 'rev-parse', 'HEAD');
    const mb = mergeBase(repo);
    const r = await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    expect(r.code).toBe(0);
    const text = readFileSync(baselinePath(repo), 'utf8');
    expect(text).toBe(OLD_BASELINE + MARK(mb) + '\n' + IDS.map((i) => i + '\n').join(''));
    expect(r.out.endsWith(APPENDED(2, mb))).toBe(true);
    expect(gitRun(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(gitRun(repo, 'ls-remote', '--heads', 'origin').trim().split('\n')).toHaveLength(1);
    expect(appendedBlocks(OLD_BASELINE, text)).toEqual(IDS);
  }, T);

  it('risk:regression after the append the gate counts the lines and still fails the ticket\'s own cases (#466)', async () => {
    const { repo } = defaultBranchRepo();
    await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    freshReport(repo);
    expect(await findings(repo, 'gate.test-untraced-default')).toEqual([]);
    const reasons = (await findings(repo, 'gate.test-untraced')).map((f) => f.reason);
    for (const id of ['test/own.test.ts#mine', 'test/wip.test.ts#wip', 'Shop.Tests.CartTests#adds-item']) {
      expect(reasons.some((x) => x.includes(`"${id}"`)), id).toBe(true);
    }
    expect(reasons.some((x) => x.includes('from-main') || x.includes('from-pr'))).toBe(false);
  }, T);

  it('risk:regression a second --yes has nothing to append and leaves the file as it is (#466)', async () => {
    const { repo } = defaultBranchRepo();
    await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    const once = readFileSync(baselinePath(repo), 'utf8');
    const r = await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    expect(r.code).toBe(0);
    expect(r.out.endsWith('nothing to append\n')).toBe(true);
    expect(readFileSync(baselinePath(repo), 'utf8')).toBe(once);
  }, T);

  it('risk:regression --include-unmapped also appends the unmapped case under the one marker, never the own ones (#466)', async () => {
    const { repo } = defaultBranchRepo();
    const mb = mergeBase(repo);
    const r = await run(['tests', 'baseline', '--from-default-branch', '--include-unmapped', '--yes'], repo);
    expect(r.code).toBe(0);
    expect(readFileSync(baselinePath(repo), 'utf8')).toBe(OLD_BASELINE + MARK(mb) + '\n' + [...IDS, 'Shop.Tests.CartTests#adds-item'].map((i) => i + '\n').join(''));
    expect(r.out.endsWith(APPENDED(3, mb))).toBe(true);
    freshReport(repo);
    expect(await findings(repo, 'gate.test-untraced-default')).toEqual([]);
    const reasons = (await findings(repo, 'gate.test-untraced')).map((f) => f.reason);
    expect(reasons.some((x) => x.includes('Shop.Tests') || x.includes('from-main') || x.includes('from-pr'))).toBe(false);
    expect(reasons.some((x) => x.includes('"test/own.test.ts#mine"'))).toBe(true);
  }, T);

  it('risk:regression a CRLF file is appended with CRLF line endings (#466)', async () => {
    const crlf = OLD_BASELINE.replaceAll('\n', '\r\n');
    const { repo } = defaultBranchRepo({ baseline: crlf });
    const mb = mergeBase(repo);
    const r = await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    expect(r.code).toBe(0);
    expect(readFileSync(baselinePath(repo), 'utf8')).toBe(crlf + MARK(mb) + '\r\n' + IDS.map((i) => i + '\r\n').join(''));
  }, T);

  it('risk:regression a missing working-tree file is a usage error and nothing is written (#466)', async () => {
    const { repo } = defaultBranchRepo();
    rmSync(baselinePath(repo));
    const r = await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    expect(r.code).toBe(2);
    expect(r.err).toContain('accord/tests-baseline.txt does not exist; --from-default-branch only appends to it: the plan stage asks the owner to write it with accord tests baseline');
    expect(() => readFileSync(baselinePath(repo))).toThrow();
  }, T);
});
