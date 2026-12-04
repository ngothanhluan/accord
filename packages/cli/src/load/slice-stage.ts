// Issue #454 and its PR #460 review: the stage of the slice a checkout works, for `accord anchor`, the session-resume hooks and `accord worktree sync`, so the three say the same. Only a plan whose `## Slice`
// sections are all in this repository is judged per slice; any other plan keeps the whole ticket's stage. The git facts core's `sliceStage` needs are read here: the commits on the branch after the last change to
// review.md (read as the loader reads `afterVerify`, which it reads only for a ticket with no open task, and a later slice's open task keeps it unread) and, for a slice after the claim branch's, which review rounds lie
// before its start (`withSliceRounds`). Nothing here writes, and every git argument is a literal or a checked sha.
import { execFileSync } from 'node:child_process';
import { isSha, sliceStage, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { defaultRefOf, dropBaselineAppends, parseAfterLog } from './fs.js';
import { withSliceRounds } from './slice-rounds.js';

const GIT = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };
/** More commits than this after the last review change are not read: the stage is then not known. */
const MAX_AFTER = 200;

/**
 * The commits after the last commit that changed `accord/tickets/<id>/review.md`, read as the loader reads a ticket's after-verify window (`ownAfterVerify` in fs.ts): reachable from HEAD and from neither that
 * commit nor the default ref, every parent followed (a hand-made commit that came in as a merge's second parent counts), one `git log -z --name-only --remerge-diff`, so a merge lists only what was resolved by
 * hand (a clean merge lists nothing), and without `--remerge-diff` (git before 2.36) or with no default ref a merge lists no paths and counts as hand-made, as there. Oldest first. Undefined, so the stage is not
 * known, when the clone is shallow (its grafted root shows every file added, so the last change of review.md cannot be found), when review.md was never committed, when more than MAX_AFTER commits follow, or when
 * git fails. Four git calls whatever the number of commits (is-shallow, the last change of review.md, the default ref's lookup, one log), five on a git with no --remerge-diff.
 */
export function reviewAfter(root: string, id: string): ReturnType<typeof parseAfterLog> | undefined {
  // the environment is read on each call, as fs.ts does, so a change made after this module loaded is seen
  const opts = { cwd: root, ...GIT, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } };
  try {
    if (execFileSync('git', ['rev-parse', '--is-shallow-repository'], opts).trim() !== 'false') return undefined;
    const start = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%H', 'HEAD', '--', `:(literal)accord/tickets/${id}/review.md`], opts).trim();
    if (!isSha(start)) return undefined;
    const def = defaultRefOf(root);
    // BUG-LN-19: no --reverse beside --remerge-diff (git 2.36 to 2.47 list a clean merge's files wrong with it); the list is put oldest first below, as the loader does
    const args = (remerge: boolean): string[] => [
      '-c', 'core.quotePath=false', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '-z', '--topo-order', `--max-count=${MAX_AFTER + 1}`, '--format=%x01%H%x00%P', '--name-only', '--no-renames',
      ...(remerge ? ['--remerge-diff'] : []), 'HEAD', '^' + start, ...(def === undefined ? [] : ['^' + def]), '--',
    ];
    let raw: string;
    let remerged = def !== undefined;
    try {
      raw = execFileSync('git', args(true), opts);
    } catch {
      remerged = false;
      raw = execFileSync('git', args(false), opts);
    }
    const commits = dropBaselineAppends(root, parseAfterLog(raw, remerged)); // #466 R18
    return commits.length > MAX_AFTER ? undefined : commits.reverse();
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
