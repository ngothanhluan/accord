// #466 R1, R12, R14: the host half of gate.test-untraced. Core judges, in a pure rule, which untraced report cases came with the default branch; this file
// reads what that judgement needs from git and the disk: the paths `git status` shows, and the text of accord/tests-baseline.txt at the merge base with the
// default branch and in the working tree. It imports fs.ts and core only (R14): nothing in fs.ts imports it back.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TESTS_BASELINE, untracedTests } from '@accord-dev/accord-core';
import type { BranchFact, RepoSnapshot } from '@accord-dev/accord-core';
import { defaultRefOf, gitFilesAt, UsageError } from './fs.js';

/** The paths `git status` shows (changed, staged and untracked, renames split), sorted and unique. Not `git diff --name-only ... HEAD`, which git-count.test.ts counts for gate done. */
export function gitUncommitted(root: string): string[] {
  const raw = execFileSync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  const paths = raw
    .split('\0')
    .filter((e) => e !== '')
    .map((e) => e.slice(3));
  return [...new Set(paths)].sort();
}

const OPTS_IN: readonly string[] = ['M', 'L', 'P'];

/**
 * `fact` with the facts gate.test-untraced reads (core's `UntracedFacts`), or `fact` unchanged when nothing is to be judged (R12): the ticket is no lane M, L or P ticket (lane S and lane R run no gate.test-untraced),
 * `tests.report` is unset, the branch fact did not read, the branch changes nothing from the merge base (a ticket already merged into the default branch, or a checkout still at it: every case would look as if it came with the default branch), or the report holds no case the baseline-less policy would call untraced. Two git processes at most: `git status` and one `cat-file`.
 * Any read that throws gives `untracedFacts: { error }`, which core fails closed on.
 */
export function withUntracedFacts(root: string, snapshot: RepoSnapshot, id: string, fact: BranchFact): BranchFact {
  if ('error' in fact) return fact;
  const lane = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.lane : undefined;
  if (lane === undefined || !OPTS_IN.includes(lane) || snapshot.config?.tests?.report === undefined || fact.changes.length === 0) return fact;
  if (untracedTests({ ...snapshot, testsBaseline: undefined }).length === 0) return fact;
  try {
    const uncommitted = gitUncommitted(root);
    const baselineAtBase = gitFilesAt(root, fact.base, [TESTS_BASELINE])[TESTS_BASELINE] ?? null;
    let baselineNow: string | null = null;
    try {
      baselineNow = readFileSync(join(root, ...TESTS_BASELINE.split('/')), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    return { ...fact, untracedFacts: { uncommitted, baselineAtBase, baselineNow } };
  } catch (e) {
    return { ...fact, untracedFacts: { error: (e instanceof Error ? e.message : String(e)).split('\n')[0] } };
  }
}

/**
 * #466 R15: the merge base of the default ref (`defaultRefOf`, as the gate's branch fact uses) and HEAD, and every path the branch touches: its diff from the merge base to HEAD together
 * with the paths `git status` shows, sorted and unique. Throws a UsageError when no default ref resolves or git fails.
 */
export function branchTouched(root: string): { base: string; touched: string[] } {
  const def = defaultRefOf(root);
  if (def === undefined) throw new UsageError('none of origin/HEAD, origin/main, origin/master, main or master resolves, so the branch diff cannot be read; run git fetch origin');
  const git = (args: string[], step: string): string => {
    try {
      return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
      const stderr = String((e as { stderr?: string }).stderr ?? '').trim();
      throw new UsageError(`git ${step} failed` + (stderr === '' ? '' : ': ' + stderr.split('\n')[0]));
    }
  };
  const base = git(['merge-base', def, 'HEAD'], 'merge-base').trim();
  const diff = git(['diff', '--name-only', '-z', '--no-renames', base, 'HEAD', '--'], 'diff')
    .split('\0')
    .filter((p) => p !== '');
  return { base, touched: [...new Set([...diff, ...gitUncommitted(root)])].sort() };
}
