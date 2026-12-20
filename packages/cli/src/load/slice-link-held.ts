// Whether the pull request a slice is linked to holds the slice, read with git alone. `accord gate done` and the CI gate check run where there is no token for the host's API and the verdict has to stay
// deterministic, so the head of the linked pull request is the one commit git can name without a call to the host: the cached `refs/accord/pull/<N>` or the head the one bounded reader (`fetchPullHead`) fetches from
// origin's `refs/pull/<N>/head`. The pull request holds the slice when that head descends from the slice's recorded start and differs from it. A head that cannot be read (no pull ref, origin unreachable) or a slice
// with no recorded start is `unread`, which the caller says once and never refuses on: only a head that was read and does not hold the slice is a refusal. CI holds the checkout of this repository only, so the link of a
// slice built in another repository is not read there; it is named as not checked, and the record rules of that repository's slices still apply. A leaf of the loader (it imports no command).
import { firstMainSlice, prOf, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { cachedPullHead, fetchPullHead, holdsStart } from './pull-ref.js';
import { cloneOf, commitOf, recordsOf } from './slice-size.js';

/** One linked slice of the run's scope and what git said about its pull request. */
export type LinkHeld = NonNullable<RepoSnapshot['sliceLinkHeld']>[string][number];

/** A gate never searches the parent folder for a clone or writes the stored paths. */
const NO_FIND = { scan: false, store: false } as const;

/** The head of pull request `pr` in `dir` and why none could be read. A cached head that holds is trusted without a fetch; one that does not is refreshed once from origin (a failed refresh keeps the cached head); with no cache origin is read. */
function headOf(dir: string, pr: number, start: string): { head: string } | { why: string } {
  const cached = cachedPullHead(dir, pr);
  if (cached !== undefined) {
    if (holdsStart(dir, start, cached)) return { head: cached };
    return { head: fetchPullHead(dir, pr, { refresh: true }) ?? cached };
  }
  let why = 'the pull request head could not be read';
  const head = fetchPullHead(dir, pr, { failed: (reason) => (why = reason === 'no-ref' ? `no refs/pull/${pr}/head on origin` : 'origin could not be reached') });
  return head === undefined ? { why } : { head };
}

/**
 * `snapshot` with `sliceLinkHeld[id]` set for every slice of the plan up to `upTo` (every slice when it is undefined) whose ledger holds a pull request link. The claim slice of this repository is opened with no start line, so
 * its link is not checked. A slice with no recorded start (the committed start line, else the local index an older accord kept) is `unread`. A slice of another repository is `unread` in CI, which holds no clone of it, and is
 * otherwise read in its stored clone. The snapshot itself comes back when no slice has an entry, so every other verdict stays byte-identical.
 */
export function withSliceLinkHeld(root: string, snapshot: RepoSnapshot, id: string, upTo: number | undefined, opts: { inCi: boolean }): RepoSnapshot {
  const slices = workOf(snapshot, id)?.plan?.slices ?? [];
  const links = workOf(snapshot, id)?.ledger?.slices;
  if (links === undefined || slices.length === 0) return snapshot;
  const claim = firstMainSlice(slices);
  const entries: LinkHeld[] = [];
  for (const s of [...slices].sort((a, b) => a.n - b.n)) {
    if ((upTo !== undefined && s.n > upTo) || (s.repo === undefined && s.n === claim) || entries.some((e) => e.n === s.n && e.repo === s.repo)) continue;
    const pr = prOf(links, s.n, s.repo);
    if (pr === undefined) continue;
    const named = { n: s.n, ...(s.repo === undefined ? {} : { repo: s.repo }), pr };
    if (s.repo !== undefined && opts.inCi) {
      entries.push({ ...named, held: 'unread', why: "CI reads no other repository's clone" });
      continue;
    }
    const dir = s.repo === undefined ? root : cloneOf(root, snapshot, s.repo, NO_FIND);
    if (dir === undefined) {
      entries.push({ ...named, held: 'unread', why: `no clone of ${s.repo} on this machine` });
      continue;
    }
    const recorded = recordsOf(root, snapshot, id, s.n, s.repo)[0]?.sha;
    if (recorded === undefined) {
      entries.push({ ...named, held: 'unread', why: 'no recorded start' });
      continue;
    }
    const start = commitOf(dir, recorded);
    if (start === undefined) {
      entries.push({ ...named, held: 'unread', why: `the recorded start ${recorded.slice(0, 12)} is not in ${s.repo === undefined ? 'this clone' : `the ${s.repo} clone`}` });
      continue;
    }
    const read = headOf(dir, pr, start);
    if ('why' in read) entries.push({ ...named, held: 'unread', start, why: read.why });
    else entries.push({ ...named, held: holdsStart(dir, start, read.head) ? 'holds' : 'not', start, head: read.head });
  }
  return entries.length === 0 ? snapshot : { ...snapshot, sliceLinkHeld: { ...snapshot.sliceLinkHeld, [id]: entries } };
}

/**
 * The one `warning:` line for the slices of the run whose link was not checked, or undefined when every link was read: `warning: not checked: slice <n> (#<N>[ <repo>]): <why>; ...`. It says what was not checked and why; it is
 * no finding and changes no verdict and no exit code.
 */
export function linkWarning(snapshot: RepoSnapshot, id: string): string | undefined {
  const unread = (snapshot.sliceLinkHeld !== undefined && Object.hasOwn(snapshot.sliceLinkHeld, id) ? snapshot.sliceLinkHeld[id] : []).filter((e) => e.held === 'unread');
  if (unread.length === 0) return undefined;
  return `warning: not checked: ${unread.map((e) => `slice ${e.n} (#${e.pr}${e.repo === undefined ? '' : ' ' + e.repo}): ${e.why ?? 'not read'}`).join('; ')}; a link is checked only when its pull request head can be read`;
}
