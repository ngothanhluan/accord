// Phase 10 D-06 (as amended per slice 2026-11-28), T-10-05: which review rounds lie before the slice in work. The review budget of a sliced ticket counts the rounds of the slice in work only, so the host reads where that slice
// starts (`sliceStart`, as `accord anchor` prints it) and counts the review round heads of review.md that are at or before it, one `git merge-base --is-ancestor` per head (the heads come from the parsed record, so the count is bounded
// by the rounds, and each is a single argument that `isSha` has checked). Rounds are taken in record order and counted as a prefix: the first head that is not at or before the start ends the count, so a head git cannot place is a
// round that counts (fail closed: more rounds count, never fewer). A start no source gives is read from the rounds instead: the rounds the default branch's copy of review.md already records, and never more than all but the
// newest round (see `unplacedBefore`). A ticket with no slices, a claim before REVIEW_BUDGET_FROM, a lane S or R ticket, a
// record that is not version 2 (it has no heads) and a slice of another repository read nothing and spawn no git. Nothing here writes.
import { execFileSync } from 'node:child_process';
import { claimPinBefore, isSha, parseRounds, REVIEW_BUDGET_FROM, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { defaultRefOf } from './fs.js';
import { sliceStart } from './slice-size.js';

const GIT = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };

/** True when `head` is `start` or an ancestor of it; only `git merge-base --is-ancestor` exit 0 means yes, anything else (exit 1, an unknown commit, a failure) is no. */
function atOrBefore(root: string, head: string, start: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', head, start], { cwd: root, ...GIT });
    return true;
  } catch {
    return false;
  }
}

/** The number of rounds the default branch's copy of the review record `file` holds, or undefined when there is no default branch, no such file there or the text cannot be read. */
function roundsOnDefault(root: string, file: string): number | undefined {
  const def = defaultRefOf(root);
  if (def === undefined || def.startsWith('-') || !/^accord\/[A-Za-z0-9._/-]+$/.test(file) || file.includes('..')) return undefined;
  try {
    const text = execFileSync('git', ['-c', 'log.showSignature=false', 'show', '--no-show-signature', `${def}:${file}`], { cwd: root, ...GIT });
    return parseRounds(file, text, 'review').cycles.reduce((n, c) => n + c.rounds.length, 0);
  } catch {
    return undefined;
  }
}

/**
 * How many rounds lie before the slice in work when no source says where the slice starts: the rounds the default branch's copy of review.md already holds (recorded before this branch's work), but never more than all
 * but the newest round, and with no such copy all but the newest round. The newest round is taken as round 1 of the slice, never the first round of the record: a count of 0 would charge every round of every earlier
 * slice to the slice in work and stop it for a budget it never spent, while this choice can only count the slice's own rounds a little short, and the record's other checks still read each round.
 */
function unplacedBefore(root: string, file: string, recorded: number): number {
  const onDefault = roundsOnDefault(root, file);
  return Math.max(onDefault === undefined ? recorded - 1 : Math.min(onDefault, recorded - 1), 0);
}

/**
 * `snapshot` with `sliceRounds[id]` set for slice `slice` (the slice in work, as `currentSlice` or `--slice` names it; undefined when the checkout works no slice), or `snapshot` itself when nothing applies to the ticket.
 * Core reads the fact through `sliceOffset` and `sliceNote`.
 */
export function withSliceRounds(root: string, snapshot: RepoSnapshot, id: string, slice: number | undefined): RepoSnapshot {
  if (slice === undefined || !Object.hasOwn(snapshot.tickets, id)) return snapshot;
  const lane = snapshot.tickets[id].frontmatter?.lane;
  if (lane === undefined || lane === 'S' || lane === 'R') return snapshot;
  const work = workOf(snapshot, id);
  const slices = work?.plan?.slices ?? [];
  const rec = work?.rounds;
  if (slices.length === 0 || rec === undefined || rec.version !== 2 || claimPinBefore(snapshot, id, REVIEW_BUDGET_FROM)) return snapshot;
  // a slice of another repository is built in that repository's clone, where this repository's round heads are not
  if (slices.find((s) => s.n === slice)?.repo !== undefined) return snapshot;
  const heads = rec.cycles.flatMap((c) => c.rounds.map((r) => r.head));
  if (heads.length === 0) return snapshot;
  const start = sliceStart(root, snapshot, id, slice, { scan: false, store: false });
  if (start === undefined) return { ...snapshot, sliceRounds: { ...snapshot.sliceRounds, [id]: { before: unplacedBefore(root, rec.file, heads.length) } } };
  const first = heads.findIndex((h) => h === undefined || !isSha(h) || !atOrBefore(root, h, start));
  const fact = { before: first === -1 ? heads.length : first };
  return { ...snapshot, sliceRounds: { ...snapshot.sliceRounds, [id]: fact } };
}
