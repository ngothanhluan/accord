// GitHub #523 (item 3): which earlier slices a later slice changes. A fix for slice 1's code that lands on slice 2 leaves slice 1's pull request unchanged and nothing re-checks slice 1, so the host reads, for slice n of a sliced ticket,
// the files slice n's own commits change (from its start to HEAD) and, for each earlier slice k of this repository, the files k's own commits delivered (from k's start to k's tip), and keeps the intersection; a merge (the default branch taken in, an earlier slice merged forward) adds nothing to either side. A path that is a ticket record or one of
// the config's `generated:` paths is not a file k delivered. `merged` says whether k's tip is already an ancestor of the default ref (a git proxy: a squash merge leaves it false). Every failure is `{ error }`, and the readers then
// treat every earlier slice as touched (fail closed). The fact costs one diff per earlier slice and is read only by `accord review-package` on a slice branch and by `accord gate done` for slice n of 2 or more; nothing here writes and no
// `gh` runs.
import { execFileSync } from 'node:child_process';
import { claimPinBefore, isSha, matches, SLICE_CHECKS_FROM, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { defaultRefOf } from './fs.js';
import { isRecordPath, why } from './package-diff.js';
import { withSliceRounds } from './slice-rounds.js';
import { branchRef, sliceHomeOf, sliceStart } from './slice-size.js';

/**
 * One earlier slice the later slice changes: its number, the files, and whether its tip is already on the default branch. `round` is the record index (1-based, every cycle) of the first recorded round of the slice in work whose
 * head already changes those files, which is the round whose package read the change and so the round the slice-integration lens is asked of; absent when only commits after the last recorded round change them.
 */
export interface Touched {
  slice: number;
  files: string[];
  merged: boolean;
  round?: number;
}

/** A hook or a display never searches the parent folder or writes the stored paths; a slice of another repository is not read here at all. */
const NO_FIND = { scan: false, store: false } as const;

/**
 * The paths the commits of `range` (`<start>..<tip>`) change, as `git log --cc` lists them: a commit by its own changes, a merge only by what it changed against all its parents (a conflict resolved by hand, a hand edit),
 * so a merge adds no path just by bringing a branch in. With `def` (the default ref) the commits it holds are left out, so what the default branch brought in through `accord worktree sync` is no slice's work whatever
 * route it took; with `firstParent` only the first-parent line is walked, for a slice the default branch already holds (its own commits are all on it, so `def` cannot be used). NUL-separated and unrenamed, so a name with
 * a newline or a space is one path.
 */
function changedPaths(root: string, range: string, only: { def?: string; firstParent?: boolean } = {}): string[] {
  const args = ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--cc', '--name-only', '--no-renames', '-z', '--format=', ...(only.firstParent === true ? ['--first-parent'] : []), range];
  if (only.def !== undefined && only.firstParent !== true) args.push('--not', only.def);
  const text = execFileSync('git', [...args, '--'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  return [...new Set(text.split('\0').filter((p) => p !== ''))];
}

/**
 * The paths of slice k's own commits (`start..tip`), for a tip the default ref `def` already holds. The earliest commit on the default branch's first-parent line that holds the tip is where the slice came in: a merge commit
 * that took the tip as its second parent (GitHub's merge button, `git merge --no-ff`) brings in exactly the commits the line did not hold before it, so those are the slice's, a teammate's pull merge on its branch included and
 * what the default branch brought into the slice before it merged left out; any other way in (a fast-forward) left the slice's commits on the line itself, which is walked along its first parent.
 */
function mergedPaths(root: string, start: string, tip: string, def: string): string[] {
  const line = execFileSync('git', ['rev-list', '--first-parent', '--ancestry-path', '--reverse', `${tip}..${def}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).split(String.fromCharCode(10))[0];
  if (line !== undefined && line !== '') {
    const parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', line], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split(' ');
    if (parents.length >= 3 && isAncestor(root, tip, parents[2])) return changedPaths(root, `${start}..${tip}`, { def: parents[1] });
  }
  return changedPaths(root, `${start}..${tip}`, { firstParent: true });
}

/** True when `ancestor` is `of` or an ancestor of it; only exit 0 of `git merge-base --is-ancestor` means yes. */
function isAncestor(root: string, ancestor: string, of: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, of], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return true;
  } catch {
    return false;
  }
}

/**
 * The earlier slices of this repository that slice `n` of ticket `id` changes the delivered files of, in slice order, or `{ error }` when git cannot read a range (no branch of an earlier slice, no start, a failing diff). A
 * slice of another repository is built in that repository's clone, so it is neither the slice asked about nor an earlier slice counted. Each is measured at HEAD (what the package lists) and placed at the first recorded round of
 * slice `n` whose own head, from the slice's start, already changes one of those files (`round`): the round after the `before` rounds of earlier slices that the record counts, so a fix that touches an earlier slice's file in a later
 * round is asked of that round, whose range holds it. The caller decides whether the fact applies (`withSliceTouched`).
 */
export function sliceTouched(root: string, snapshot: RepoSnapshot, id: string, n: number): { error: string } | Touched[] {
  try {
    const earlier = (workOf(snapshot, id)?.plan?.slices ?? []).filter((s) => s.repo === undefined && s.n < n).sort((a, b) => a.n - b.n);
    if (earlier.length === 0) return [];
    const generated = snapshot.config?.generated ?? [];
    const keep = (path: string): boolean => !isRecordPath(path) && !generated.some((entry) => matches(entry, path));
    const startN = sliceStart(root, snapshot, id, n, NO_FIND);
    if (startN === undefined) return { error: `git cannot say where slice ${n} starts` };
    const def = defaultRefOf(root);
    const mine = new Set(changedPaths(root, `${startN}..HEAD`, { def }).filter(keep));
    // the heads of the recorded rounds of this slice (the rounds after the `before` ones of earlier slices), each with the files the slice has changed up to it; read lazily and once
    const rec = workOf(snapshot, id)?.rounds;
    const before = withSliceRounds(root, snapshot, id, n).sliceRounds?.[id];
    const heads = rec === undefined || rec.version !== 2 || before === undefined || 'error' in before ? [] : rec.cycles.flatMap((c) => c.rounds.map((r) => r.head)).map((head, i) => ({ head, j: i + 1 })).filter((r) => r.j > before.before);
    const upTo = new Map<number, Set<string>>();
    const mineAt = (r: { head: string | undefined; j: number }): Set<string> => {
      let got = upTo.get(r.j);
      if (got === undefined) {
        if (r.head === undefined || !isSha(r.head)) throw new Error(`round ${r.j} of review.md has no head git can read`);
        got = new Set(changedPaths(root, `${startN}..${r.head}`, { def }).filter(keep));
        upTo.set(r.j, got);
      }
      return got;
    };
    const out: Touched[] = [];
    for (const { n: k } of earlier) {
      const home = sliceHomeOf(snapshot, id, k);
      const startK = sliceStart(root, snapshot, id, k, NO_FIND);
      // a branch that is gone (its pull request merged and it was deleted) leaves no tip to read, and nothing a clone keeps can place it again (a squash or a rebase merge writes new commits, a merge since synced into this slice moves
      // the merge base): git cannot say, so every earlier slice counts as touched and is judged again, never as delivering nothing
      const tip = home === undefined ? undefined : branchRef(root, home.branch);
      if (home === undefined || tip === undefined) return { error: `git has no branch for slice ${k}${home === undefined ? '' : ` (${home.branch}; merged and deleted, or not fetched)`}, so every earlier slice is judged again` };
      if (startK === undefined) return { error: `git cannot say where slice ${k} starts, so every earlier slice is judged again` };
      // a slice the default branch already holds is read as what its merge brought in; any other (a squash or rebase merge leaves the branch's own commits off the default branch) as the commits the default branch does not hold
      const merged = def !== undefined && isAncestor(root, tip, def);
      const delivered = new Set((merged ? mergedPaths(root, startK, tip, def as string) : changedPaths(root, `${startK}..${tip}`, { def })).filter(keep));
      const files = [...delivered].filter((p) => mine.has(p)).sort();
      if (files.length === 0) continue;
      const first = heads.find((r) => [...mineAt(r)].some((p) => delivered.has(p)));
      out.push({ slice: k, files, merged, ...(first === undefined ? {} : { round: first.j }) });
    }
    return out;
  } catch (e) {
    return { error: why(e) };
  }
}

/**
 * `snapshot` with `sliceTouched[id]` set for slice `n`, or `snapshot` itself when the fact does not apply: a ticket that is not lane M, L or P, one claimed before SLICE_CHECKS_FROM (the caller passes the snapshot with its claim
 * facts), a plan with fewer than two slices, a slice `n` below 2, one the plan does not list and one of another repository. Core reads the fact through `sliceScope`; `accord review-package` prints it.
 */
export function withSliceTouched(root: string, snapshot: RepoSnapshot, id: string, n: number | undefined): RepoSnapshot {
  if (n === undefined || !Number.isInteger(n) || n < 2 || !Object.hasOwn(snapshot.tickets, id)) return snapshot;
  const lane = snapshot.tickets[id].frontmatter?.lane;
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || claimPinBefore(snapshot, id, SLICE_CHECKS_FROM)) return snapshot;
  const slices = workOf(snapshot, id)?.plan?.slices ?? [];
  const own = slices.find((s) => s.n === n);
  if (slices.length < 2 || own === undefined || own.repo !== undefined) return snapshot;
  const found = sliceTouched(root, snapshot, id, n);
  const fact = 'error' in found ? found : { n, touched: found };
  return { ...snapshot, sliceTouched: { ...snapshot.sliceTouched, [id]: fact } };
}
