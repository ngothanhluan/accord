// #466: `accord tests baseline --from-default-branch` lists the untraced cases by the branch's diff and, on --yes, appends the ones that came with the default branch:
// flexible (the default) in the working tree under one marker line, strict on a new branch of origin's default branch. Real git with a bare origin.
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendedBlocks } from '@accord-dev/accord-core';
import { gitRun, mergeMsg, run } from './helpers/repo.js';
import { cleanupRepos, commitFiles, defaultBranchRepo, freshReport, landOnMain, MARK, OLD_BASELINE, STRICT } from './helpers/default-branch.js';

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

const TIP_OF = (repo: string): string => gitRun(repo, 'rev-parse', 'origin/main').trim();
const STRICT_LINES = (tip12: string, n: number): string =>
  [
    `branch: tests-baseline/${tip12}`,
    'base: main',
    'title: baseline: test cases that came with the default branch',
    `appended ${n} case id${n === 1 ? '' : 's'} to accord/tests-baseline.txt on tests-baseline/${tip12}; open its pull request into main and have the owner merge it, then merge main into this branch: under tests.baseline: strict a baseline line counts at accord gate done only once it is on the merge base`,
    '',
  ].join('\n');
const DEFAULT_N2 =
  "2 untraced test cases came with the default branch: this branch does not change their test files, so they do not block Done (test/main.test.ts#from-main, test/other.test.ts#from-pr); trace each with @test: or risk:, or add them to the baseline with accord tests baseline --from-default-branch, which takes --yes only on the owner's yes (plan-baseline.md)";

describe('strict: lists against the default tip, --yes pushes a branch of the default branch (#466)', () => {
  it('risk:regression a case already in the default tip file is not listed (#466)', async () => {
    const { repo } = defaultBranchRepo({ config: STRICT });
    landOnMain(repo, { 'accord/tests-baseline.txt': OLD_BASELINE + 'test/main.test.ts#from-main\n' }, 'baseline on main');
    const r = await run(['tests', 'baseline', '--from-default-branch'], repo);
    expect(r.code).toBe(0);
    expect(r.out).toContain('came with the default branch, in test files this branch does not change: 1\n  test/other.test.ts#from-pr\n');
    expect(r.out).not.toContain('  test/main.test.ts#from-main');
  }, T);

  it('risk:regression a line the ticket branch added by hand does not hide a case (#466)', async () => {
    const { repo } = defaultBranchRepo({ config: STRICT });
    commitFiles(repo, { 'accord/tests-baseline.txt': readFileSync(baselinePath(repo), 'utf8') + 'Shop.Tests.CartTests#adds-item\n' }, 'baseline by hand');
    freshReport(repo);
    const r = await run(['tests', 'baseline', '--from-default-branch'], repo);
    expect(r.out).toContain('map to no file of this repository: 1\n  Shop.Tests.CartTests#adds-item\n');
  }, T);

  it('risk:regression --yes pushes one commit on the default tip as tests-baseline/<tip12> and leaves the ticket branch alone (#466)', async () => {
    const { repo, origin } = defaultBranchRepo({ config: STRICT });
    const tip = TIP_OF(repo);
    const tip12 = tip.slice(0, 12);
    const before = { head: gitRun(repo, 'rev-parse', 'HEAD'), status: gitRun(repo, 'status', '--porcelain'), file: readFileSync(baselinePath(repo), 'utf8') };
    const r = await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    expect(r.code).toBe(0);
    expect(r.out.endsWith(STRICT_LINES(tip12, 2))).toBe(true);
    const branch = `tests-baseline/${tip12}`;
    expect(gitRun(origin, 'show', `${branch}:accord/tests-baseline.txt`)).toBe(OLD_BASELINE + MARK(tip) + '\n' + IDS.map((i) => i + '\n').join(''));
    expect(gitRun(origin, 'rev-parse', `${branch}^`).trim()).toBe(tip);
    expect(gitRun(origin, 'diff-tree', '--no-commit-id', '--name-only', '-r', branch).trim()).toBe('accord/tests-baseline.txt');
    expect(gitRun(origin, 'log', '-1', '--format=%B', branch).trim()).toBe('baseline: test cases that came with the default branch');
    expect(gitRun(repo, 'rev-parse', 'HEAD')).toBe(before.head);
    expect(gitRun(repo, 'status', '--porcelain')).toBe(before.status);
    expect(readFileSync(baselinePath(repo), 'utf8')).toBe(before.file);
  }, T);

  it('risk:regression the lines count at gate done only after the branch is on the default branch and merged in (#466)', async () => {
    const { repo } = defaultBranchRepo({ config: STRICT });
    const tip12 = TIP_OF(repo).slice(0, 12);
    await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    const before = await findings(repo, 'gate.test-untraced-default');
    expect(before.map((f) => f.reason)).toEqual([DEFAULT_N2]);
    // the owner merges the pull request, and the ticket branch merges the default branch
    gitRun(repo, 'fetch', '-q', 'origin');
    gitRun(repo, 'switch', '-q', 'main');
    gitRun(repo, 'merge', '-q', '--ff-only', `origin/tests-baseline/${tip12}`);
    gitRun(repo, 'push', '-q', 'origin', 'main');
    gitRun(repo, 'switch', '-q', 't/T-1');
    mergeMsg(repo, 'main', 'merge main');
    freshReport(repo);
    expect(await findings(repo, 'gate.test-untraced-default')).toEqual([]);
    const reasons = (await findings(repo, 'gate.test-untraced')).map((f) => f.reason);
    for (const id of ['test/own.test.ts#mine', 'test/wip.test.ts#wip', 'Shop.Tests.CartTests#adds-item']) {
      expect(reasons.some((x) => x.includes(`"${id}"`)), id).toBe(true);
    }
  }, T);

  it('risk:regression --yes again at the same tip is refused and origin is unchanged (#466)', async () => {
    const { repo, origin } = defaultBranchRepo({ config: STRICT });
    const tip12 = TIP_OF(repo).slice(0, 12);
    await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    const heads = gitRun(origin, 'show-ref', '--heads');
    const r = await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    expect(r.code).toBe(2);
    expect(r.err).toContain(
      `tests-baseline/${tip12} already exists on origin - merge or close its pull request, run git fetch origin, then run accord tests baseline --from-default-branch again - nothing was created`,
    );
    expect(gitRun(origin, 'show-ref', '--heads')).toBe(heads);
  }, T);

  it('risk:regression a baseline file absent on the default tip is a usage error and nothing is pushed (#466)', async () => {
    const { repo, origin } = defaultBranchRepo({ config: STRICT });
    const heads = gitRun(origin, 'show-ref', '--heads');
    landOnMain(repo, {}, 'drop the baseline', ['accord/tests-baseline.txt']);
    const after = gitRun(origin, 'show-ref', '--heads');
    expect(after).not.toBe(heads);
    const r = await run(['tests', 'baseline', '--from-default-branch', '--yes'], repo);
    expect(r.code).toBe(2);
    expect(r.err).toContain(
      'accord/tests-baseline.txt does not exist on main; --from-default-branch only appends to it: the plan stage asks the owner to write it with accord tests baseline - nothing was created',
    );
    expect(gitRun(origin, 'show-ref', '--heads')).toBe(after);
  }, T);
});

describe('the tests area of accord config areas (#466)', () => {
  it('risk:regression the tests area names tests.baseline (#466)', () => {
    const areas = JSON.parse(readFileSync(fileURLToPath(new URL('../../core/schemas/config-areas.json', import.meta.url)), 'utf8')) as {
      areas: { id: string; keys: { key: string; text: string }[] }[];
    };
    const row = areas.areas.find((a) => a.id === 'tests')?.keys.find((k) => k.key === 'tests');
    expect(row?.text).toBe(
      'the JUnit report accord reads as test evidence (tests.report), the commands the skills name for the affected and the full test run (tests.affected, tests.full), and whether a line of accord/tests-baseline.txt counts at gate done wherever it was written (tests.baseline: flexible, the default) or only once it is on the default branch (strict); tests.architecture is the one-line command that checks layer rules (for example an architecture test suite): a task brief prints it, the executor runs it when its task touches a layer, and verify runs it after tests.full, a failure failing verify; accord itself never runs a test command',
    );
  });
});
