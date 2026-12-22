// gate.slice-link-mismatch: the pull request a slice of another repository is linked to in the ticket's slice records (`- slice <n> pr #<N> <repo>`) is the one its verification group records (`PR: #<M>`). The link is what
// readers follow to a slice's pull request and the group is what the verifier saw, so a disagreement is refused at Done instead of leaving two answers. Only slices that have both a link line and a group with a
// readable `PR:` line are compared (an absent line is another rule's finding), only slices of another repository (a slice of this repository has no group), and only in the scope the repository record rules already
// use: nothing is asked of a ticket claimed before repositories existed, and a slice past `--slice n` is not yet judged. The next step printed is read-only: `accord repos status <id>` shows the pull request each slice is
// linked to and prints the exact `accord pr link` line when the link does not hold. When git showed the pull request that does, the step names it instead (`linkNext`). Both findings name the record file and line that hold the
// link, as the loader found them (`linkAt`).
import type { RepoSnapshot } from '../model/snapshot.js';
import { linkStep, prOf } from '../plan/slice-record.js';
import type { LinkPlace, SliceRecords } from '../plan/slice-record.js';
import { repoNeeds, verificationFile, verificationOf } from './done.js';
import type { GateRule } from './rules.js';
import { ledgerFile, workOf } from './work.js';

/** The first 12 hex digits of a sha, the length every printed commit has. */
const short = (sha: string | undefined): string => (sha ?? '').slice(0, 12);

type LinkEntry = NonNullable<RepoSnapshot['sliceLinkHeld']>[string][number];

/**
 * The step a refused link prints, one function for both link rules. A link that git showed does not hold the slice, with another pull request git showed to hold it (`hint`), names that one as the `accord pr link` line to run
 * (when `wanted` is given, only that pull request: the mismatch rule offers the one its verification records); when `records`, the ticket's merged records, hold a higher unmarked number than it, the step says first which lines
 * to delete and commit (`linkStep`). Every other state prints the read-only step: `accord repos status <id>` shows the pull request each slice is linked to and prints the exact link line once a pull request holds the slice.
 */
export const linkNext = (id: string, records: SliceRecords | undefined, entry?: LinkEntry, wanted?: number): string =>
  entry !== undefined && entry.held === 'not' && entry.hint !== undefined && (wanted === undefined || entry.hint === wanted) ? linkStep(id, records, entry.n, entry.hint, entry.repo) : `next: accord repos status ${id}`;

/** What the refusal says when git showed no pull request that holds the slice: the state, and the step that fixes it before the line that follows. */
const NO_HOLDER = (n: number): string => `no pull request this run could read holds slice ${n}'s commits; if no open pull request holds them, push the slice branch or open its pull request, then run the next line, which prints the accord pr link line to run`;

/** Where the line that is the link of slice `n` of repository `repo` (or of this one) stands, when the loader read it. */
const placeOf = (records: SliceRecords | undefined, n: number, repo: string | undefined): LinkPlace | undefined => {
  const key = repo === undefined ? String(n) : `${n} ${repo}`;
  return records?.linkAt !== undefined && Object.hasOwn(records.linkAt, key) ? records.linkAt[key] : undefined;
};

/** The link entry of slice `n` of repository `repo` (or of this one) the host read, when it read one. */
const entryOf = (snapshot: RepoSnapshot, id: string, n: number, repo: string | undefined): LinkEntry | undefined =>
  (snapshot.sliceLinkHeld !== undefined && Object.hasOwn(snapshot.sliceLinkHeld, id) ? snapshot.sliceLinkHeld[id] : []).find((e) => e.n === n && e.repo === repo);

export const sliceLinkMismatch: GateRule['check'] = (snapshot, id) => {
  const links = workOf(snapshot, id)?.ledger?.slices;
  const record = verificationOf(snapshot, id);
  if (links === undefined || record === undefined) return [];
  return repoNeeds(snapshot, id).flatMap((need) => {
    const linked = prOf(links, need.n, need.repo);
    const group = (record.repos ?? []).find((r) => r.name === need.repo)?.slices.find((g) => g.n === need.n);
    if (linked === undefined || group?.pr === undefined || group.pr === linked) return [];
    const at = placeOf(links, need.n, need.repo);
    return [
      {
        file: verificationFile(id),
        line: group.line,
        reason: `Repository ${need.repo}, slice ${need.n}: ${at === undefined ? 'the slice records link' : `${at.file}:${at.line} links`} pull request #${linked} (- slice ${need.n} pr #${linked} ${need.repo}) but the verification records PR: #${group.pr}; ${linkNext(id, links, entryOf(snapshot, id, need.n, need.repo), group.pr)}`,
      },
    ];
  });
};

/**
 * gate.slice-link-unheld: a slice whose records link a pull request that git shows does not hold the slice (its head does not descend from the slice's recorded start, or is that start). The host reads the head with git alone
 * and hands the fact over; a head it could not read, a start it did not have and a slice of another repository CI cannot reach are `unread` and never refused, so a run is refused only on a head that was read. The reason names
 * the slice (and its repository), the linked pull request, the head and the recorded start. The finding stands at the file and line of the link; ledger.md without a line only when the records name no place.
 */
export const sliceLinkUnheld: GateRule['check'] = (snapshot, id) => {
  const facts = snapshot.sliceLinkHeld !== undefined && Object.hasOwn(snapshot.sliceLinkHeld, id) ? snapshot.sliceLinkHeld[id] : [];
  const links = workOf(snapshot, id)?.ledger?.slices;
  return facts
    .filter((e) => e.held === 'not')
    .map((e) => ({
      ...(placeOf(links, e.n, e.repo) ?? { file: ledgerFile(id) }),
      reason: `slice ${e.n}${e.repo === undefined ? '' : ` of ${e.repo}`}: the linked pull request #${e.pr} does not hold the slice (its head ${short(e.head)} does not descend from the recorded start ${short(e.start)}); ${e.hint === undefined ? NO_HOLDER(e.n) + '; ' : ''}${linkNext(id, links, e)}`,
    }));
};
