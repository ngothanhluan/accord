// #466: a real-git sandbox of a lane M ticket branch that merged a test another pull request put on the default branch, with a bare origin.
// Shared by untraced-default-gate.test.ts, baseline-append-exempt.test.ts and tests-baseline-default.test.ts.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baselineMarker } from '@accord-dev/accord-core';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, writeFiles } from './repo.js';
import { CONFIG, junit, laneTicket, PLAN, REPORT } from '../../../../test/helpers/lane.js';

/** The two header lines `accord tests baseline` writes (commands/tests-baseline.ts), plus one legacy case. */
export const OLD_BASELINE =
  '# Test cases that existed before the test policy applied. One report case id per line.\n' +
  '# This file only shrinks: a case removed from the suite or traced to a criterion comes off; nothing is added.\n' +
  'legacy#kept\n';

export const CASES = {
  'test/main.test.ts#from-main': 'passed',
  'test/other.test.ts#from-pr': 'passed',
  'test/own.test.ts#mine': 'passed',
  'test/wip.test.ts#wip': 'passed',
  'Shop.Tests.CartTests#adds-item': 'passed',
} as const;

const WIP = 'test/wip.test.ts';
export const STRICT = CONFIG.replace('  report: ' + REPORT + '\n', '  report: ' + REPORT + '\n  baseline: strict\n');
export const MARK = (sha: string): string => baselineMarker(sha);

/** Every directory a fixture made; the test file removes them in afterEach. */
export const repos: string[] = [];
export function cleanupRepos(): void {
  while (repos.length > 0) cleanup(repos.pop() as string);
}

/** The report is only read when it is newer than HEAD, so a test that rewrites it or commits afterwards freshens it. */
export function freshReport(repo: string): void {
  const later = new Date(Date.now() + 5000);
  utimesSync(join(repo, ...REPORT.split('/')), later, later);
}

export interface DefaultBranchRepo {
  repo: string;
  origin: string;
  base: string;
  pr: string;
  head: string;
}

export function defaultBranchRepo(o: { baseline?: string | null; config?: string; atBase?: Record<string, string> } = {}): DefaultBranchRepo {
  const origin = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-origin-')));
  repos.push(origin);
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main'], { cwd: origin, stdio: ['ignore', 'pipe', 'pipe'] });
  const repo = makeEmptyRepo();
  repos.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  gitRun(repo, 'checkout', '-q', '-B', 'main');
  gitRun(repo, 'remote', 'add', 'origin', origin);
  writeFiles(repo, {
    'accord/config.yml': o.config ?? CONFIG,
    'accord/tickets/T-1.md': laneTicket('T-1'),
    'src/a.ts': 'export const a = 1;\n',
    'test/main.test.ts': "it('from-main', () => {});\n",
    ...(o.baseline === null ? {} : { 'accord/tests-baseline.txt': o.baseline ?? OLD_BASELINE }),
    ...o.atBase,
  });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'push', '-q', 'origin', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, {
    'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base),
    'test/own.test.ts': "it('mine', () => {});\n",
    'src/Shop.Tests/CartTests.cs': 'public class CartTests { }\n',
    'src/a.ts': 'export const a = 2;\n',
  });
  commitMsg(repo, 'code');
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, { 'test/other.test.ts': "it('from-pr', () => {});\n" });
  const pr = commitMsg(repo, 'other PR adds a test');
  gitRun(repo, 'push', '-q', 'origin', 'main');
  gitRun(repo, 'switch', '-q', 't/T-1');
  const head = mergeMsg(repo, 'main', 'merge main');
  writeFiles(repo, { 'test/wip.test.ts': "it('wip', () => {});\n", [REPORT]: junit(CASES) });
  freshReport(repo);
  return { repo, origin, base, pr, head };
}

/** Another pull request lands `files` on the default branch; the ticket branch merges it. Returns the new HEAD. */
export function landOnMain(repo: string, files: Record<string, string>, message: string, remove: string[] = []): string {
  // `commitMsg` commits everything, so the ticket's uncommitted files are set aside while the other pull request commits, then written back.
  const aside = [WIP, REPORT].map((rel) => [rel, readFileSync(join(repo, ...rel.split('/')), 'utf8')] as const);
  for (const [rel] of aside) rmSync(join(repo, ...rel.split('/')));
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, files);
  for (const rel of remove) rmSync(join(repo, ...rel.split('/')));
  commitMsg(repo, message);
  gitRun(repo, 'push', '-q', 'origin', 'main');
  gitRun(repo, 'switch', '-q', 't/T-1');
  const head = mergeMsg(repo, 'main', 'merge main');
  writeFiles(repo, Object.fromEntries(aside));
  freshReport(repo);
  return head;
}

/** Write `files`, stage only them and commit with `-F <file> --cleanup=verbatim`; the fixture's other uncommitted files (the wip test, the report) stay uncommitted. Returns the new HEAD. */
export function commitFiles(repo: string, files: Record<string, string>, message: string, empty = false): string {
  writeFiles(repo, files);
  const folder = mkdtempSync(join(tmpdir(), 'accord-msg-'));
  try {
    const msg = join(folder, 'msg.txt');
    writeFileSync(msg, message + '\n');
    gitRun(repo, 'add', '--', ...Object.keys(files));
    gitRun(repo, 'commit', '-q', ...(empty ? ['--allow-empty'] : []), '-F', msg, '--cleanup=verbatim');
    return gitRun(repo, 'rev-parse', 'HEAD').trim();
  } finally {
    cleanup(folder);
  }
}
