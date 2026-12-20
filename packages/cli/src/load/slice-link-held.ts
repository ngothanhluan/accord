// Whether the pull request a slice is linked to holds the slice, read with git alone. `accord gate done` and the CI gate check run where there is no token for the host's API and the verdict has to stay
// deterministic, so the head of the linked pull request is the one commit git can name without a call to the host: the cached `refs/accord/pull/<N>` or the head the one bounded reader (`fetchPullHead`) fetches from
// origin's `refs/pull/<N>/head`. The pull request holds the slice when that head descends from the slice's recorded start and differs from it. A head that cannot be read (no pull ref, origin unreachable) or a slice
// with no recorded start is `unread`, which the caller says once and never refuses on: only a head that was read and does not hold the slice is a refusal. A leaf of the loader (it imports no command).
import { execFileSync } from 'node:child_process';
import { firstMainSlice, prOf, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { fetchPullHead } from './pull-ref.js';
import { commitOf, recordsOf } from './slice-size.js';

/** A full commit sha: 40 hex digits (sha-1) or 64 (sha-256), lower case. */
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** One linked slice of the run's scope and what git said about its pull request. */
export type LinkHeld = NonNullable<RepoSnapshot['sliceLinkHeld']>[string][number];

/** True when `head` descends from `start` and is not `start` itself; both are checked as full shas before any git call, and any failure of git is "no". */
function holdsStart(dir: string, start: string, head: string): boolean {
  if (!FULL_SHA.test(start) || !FULL_SHA.test(head) || start === head) return false;
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', start, head], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    return true;
  } catch {
    return false;
  }
}

/**
 * `snapshot` with `sliceLinkHeld[id]` set for every slice of the plan up to `upTo` (every slice when it is undefined) whose ledger holds a pull request link and that has a recorded start (the committed start line, else the
 * local index an older accord kept). The claim slice of this repository is opened with no start line, so its link is not checked. The snapshot itself comes back when no slice has an entry, so every other verdict stays byte-identical.
 */
export function withSliceLinkHeld(root: string, snapshot: RepoSnapshot, id: string, upTo: number | undefined): RepoSnapshot {
  const slices = workOf(snapshot, id)?.plan?.slices ?? [];
  const links = workOf(snapshot, id)?.ledger?.slices;
  if (links === undefined || slices.length === 0) return snapshot;
  const claim = firstMainSlice(slices);
  const entries: LinkHeld[] = [];
  for (const s of [...slices].sort((a, b) => a.n - b.n)) {
    if ((upTo !== undefined && s.n > upTo) || s.repo !== undefined || s.n === claim || entries.some((e) => e.n === s.n && e.repo === s.repo)) continue;
    const pr = prOf(links, s.n);
    if (pr === undefined) continue;
    const start = recordsOf(root, snapshot, id, s.n, undefined)[0]?.sha;
    const resolved = start === undefined ? undefined : commitOf(root, start);
    if (resolved === undefined) {
      entries.push({ n: s.n, pr, held: 'unread', why: 'no recorded start' });
      continue;
    }
    const head = fetchPullHead(root, pr);
    if (head === undefined) {
      entries.push({ n: s.n, pr, held: 'unread', start: resolved, why: 'the pull request head could not be read' });
      continue;
    }
    entries.push({ n: s.n, pr, held: holdsStart(root, resolved, head) ? 'holds' : 'not', start: resolved, head });
  }
  return entries.length === 0 ? snapshot : { ...snapshot, sliceLinkHeld: { ...snapshot.sliceLinkHeld, [id]: entries } };
}
