// Issue #454 and its PR #460 review: the stage of the slice a checkout works, for `accord anchor`, the session-resume hooks and `accord worktree sync`, so the three say the same. Only a plan whose `## Slice`
// sections are all in this repository is judged per slice; any other plan keeps the whole ticket's stage. The git facts core's `sliceStage` needs are read here: the commits on the branch after the last change to
// review.md (the loader reads that window, `afterVerify`, only for a ticket with no open task, and a later slice's open task keeps it unread) and, for a slice after the claim branch's, which review rounds lie
// before its start (`withSliceRounds`). Nothing here writes, and every git argument is a literal or a checked sha.
import { execFileSync } from 'node:child_process';
import { isSha, sliceStage, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { withSliceRounds } from './slice-rounds.js';

const GIT = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };
const LOG = ['-c', 'log.showSignature=false', 'log', '--no-show-signature'];
/** More commits than this after the last review change are not read one by one: the stage is then not known. */
const MAX_AFTER = 200;

type After = { sha: string; parents: string[]; files: string[] };

/**
 * The commits on HEAD's first-parent line after the last commit that changed `accord/tickets/<id>/review.md`, oldest first, with their parents and, for a commit with one parent, its paths (a merge's paths are
 * never read, as the loader's walk does). Undefined when git cannot say, when review.md was never committed, or when more than MAX_AFTER commits follow.
 */
export function reviewAfter(root: string, id: string): After[] | undefined {
  try {
    const start = execFileSync('git', [...LOG, '-1', '--format=%H', 'HEAD', '--', `:(literal)accord/tickets/${id}/review.md`], { cwd: root, ...GIT }).trim();
    if (!isSha(start)) return undefined;
    const lines = execFileSync('git', [...LOG, '--first-parent', `--max-count=${MAX_AFTER + 1}`, '--format=%H %P', `${start}..HEAD`], { cwd: root, ...GIT })
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
    if (lines.length > MAX_AFTER) return undefined;
    return lines.reverse().map((l) => {
      const [sha, ...parents] = l.split(' ');
      const files =
        parents.length === 1
          ? execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--no-renames', sha], { cwd: root, ...GIT }).split('\0').filter((p) => p !== '')
          : [];
      return { sha, parents, files };
    });
  } catch {
    return undefined;
  }
}

/**
 * The stage of slice `slice.n` of ticket `id` (`claim`: the claim branch's slice), read on the checkout at `root`: core's `sliceStage` with the facts above. Undefined for a plan with no slice or with a slice in
 * another repository, for a slice with no task, and when a fact git could not give leaves the stage unknown; the caller then keeps the whole ticket's stage.
 */
export function sliceStageOf(root: string, snapshot: RepoSnapshot, id: string, slice: { n: number; tasks: readonly number[]; claim: boolean }): 'build' | 'review' | 'verify' | undefined {
  const work = workOf(snapshot, id);
  const slices = work?.plan?.slices ?? [];
  if (slices.length === 0 || slices.some((s) => s.repo !== undefined) || slice.tasks.length === 0) return undefined;
  const done = work?.ledger?.done ?? {};
  if (slice.tasks.some((n) => !Object.hasOwn(done, String(n)))) return 'build';
  let snap = snapshot;
  if (!slice.claim) {
    try {
      snap = withSliceRounds(root, snapshot, id, slice.n);
    } catch {
      return undefined;
    }
  }
  return sliceStage(snap, id, { tasks: slice.tasks, claim: slice.claim, after: reviewAfter(root, id) });
}
