// GitHub #523 (item 3): which earlier slices a later slice changes. A fix for slice 1's code that lands on slice 2 leaves slice 1's pull request unchanged and nothing re-checks slice 1, so the host reads, for slice n of a sliced ticket,
// the files slice n's own diff changes (from its start to HEAD) and, for each earlier slice k of this repository, the files k delivered (from k's start to k's tip), and keeps the intersection. A path that is a ticket record or one of
// the config's `generated:` paths is not a file k delivered. `merged` says whether k's tip is already an ancestor of the default ref (a git proxy: a squash merge leaves it false). Every failure is `{ error }`, and the readers then
// treat every earlier slice as touched (fail closed). The fact costs one diff per earlier slice and is read only by `accord review-package` on a slice branch and by `accord gate done` for slice n of 2 or more; nothing here writes and no
// `gh` runs.
import { execFileSync } from 'node:child_process';
import { claimPinBefore, matches, SLICE_CHECKS_FROM, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { defaultRefOf } from './fs.js';
import { isRecordPath, why } from './package-diff.js';
import { branchRef, sliceHomeOf, sliceStart } from './slice-size.js';

/** One earlier slice the later slice changes: its number, the files, and whether its tip is already on the default branch. */
export interface Touched {
  slice: number;
  files: string[];
  merged: boolean;
}

/** A hook or a display never searches the parent folder or writes the stored paths; a slice of another repository is not read here at all. */
const NO_FIND = { scan: false, store: false } as const;

/** The changed paths of `git diff --name-only <range>`, NUL-separated and unrenamed, so a name with a newline or a space is one path. */
function changedPaths(root: string, range: string): string[] {
  const text = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', range, '--'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  return text.split('\0').filter((p) => p !== '');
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
 * slice of another repository is built in that repository's clone, so it is neither the slice asked about nor an earlier slice counted. The caller decides whether the fact applies (`withSliceTouched`).
 */
export function sliceTouched(root: string, snapshot: RepoSnapshot, id: string, n: number): { error: string } | Touched[] {
  try {
    const earlier = (workOf(snapshot, id)?.plan?.slices ?? []).filter((s) => s.repo === undefined && s.n < n).sort((a, b) => a.n - b.n);
    if (earlier.length === 0) return [];
    const generated = snapshot.config?.generated ?? [];
    const keep = (path: string): boolean => !isRecordPath(path) && !generated.some((entry) => matches(entry, path));
    const startN = sliceStart(root, snapshot, id, n, NO_FIND);
    if (startN === undefined) return { error: `git cannot say where slice ${n} starts` };
    const mine = new Set(changedPaths(root, `${startN}...HEAD`).filter(keep));
    const def = defaultRefOf(root);
    const out: Touched[] = [];
    for (const { n: k } of earlier) {
      const home = sliceHomeOf(snapshot, id, k);
      const tip = home === undefined ? undefined : branchRef(root, home.branch);
      if (home === undefined || tip === undefined) return { error: `git has no branch for slice ${k}${home === undefined ? '' : ` (${home.branch})`}` };
      const startK = sliceStart(root, snapshot, id, k, NO_FIND);
      if (startK === undefined) return { error: `git cannot say where slice ${k} starts` };
      const files = changedPaths(root, `${startK}...${tip}`).filter((p) => keep(p) && mine.has(p)).sort();
      if (files.length > 0) out.push({ slice: k, files, merged: def !== undefined && isAncestor(root, tip, def) });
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
