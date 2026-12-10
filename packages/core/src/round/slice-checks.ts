// the slice checks of the review record: round 1 of each slice of a sliced ticket says whether the slice is safe to merge alone. Pure: no node imports, no I/O.
import { stageOff } from '../gate/floor.js';
import type { GateRule } from '../gate/rules.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { laneTicket, workOf } from '../gate/work.js';
import { SLICE_CHECKS_FROM, claimPinBefore } from './pin.js';
import { placedRounds, skipped } from './scope.js';

/** One way the safe-alone lines of the review record are wrong: the line it is about and what to do. */
export interface SafeAloneProblem {
  line: number;
  reason: string;
}

const FORMS = 'Safe alone: yes — <reason> or Safe alone: no — <reason>';

/**
 * True when the safe-alone rule applies to the ticket: a lane M, L or P ticket claimed at or after SLICE_CHECKS_FROM whose plan has two or more slices, with a version 2 review record, not skipped (HEAD on the
 * default branch, or the ticket done in the default ref's records, as every review scope rule), and whose review stage is on. An unsliced ticket, a one-slice plan and a ticket claimed earlier keep today's rounds.
 * `noRecord` also accepts a ticket with no review record yet: the package of its first round asks the question before any record exists.
 */
function applies(snapshot: RepoSnapshot, id: string, noRecord = false): boolean {
  const lane = laneTicket(snapshot, id)?.frontmatter?.lane;
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || claimPinBefore(snapshot, id, SLICE_CHECKS_FROM)) return false;
  const work = workOf(snapshot, id);
  if ((work?.plan?.slices ?? []).length < 2) return false;
  const rec = work?.rounds;
  if (rec === undefined ? !noRecord : rec.version !== 2) return false;
  return !skipped(snapshot, id) && !stageOff(snapshot, id, 'review');
}

/** True when the review package of ticket `id` asks the safe-alone question of the slice in work: the same test `accord round` and `accord gate done` start from, with a ticket that has no review record yet counted in. */
export function safeAloneAsked(snapshot: RepoSnapshot, id: string): boolean {
  return applies(snapshot, id, true);
}

/**
 * The safe-alone problems of the review record, in line order. The round that is round 1 of the slice in work is the placed round after the `before` rounds the host's `sliceRounds` fact counts (never round 1
 * of the record: an earlier slice's rounds come first). It needs at least one `Safe alone: yes|no — <reason>` line; a `no` is a Must, so a round whose lines differ reads as `no` and needs a Must of that round
 * (any state). A line that starts `Safe alone:` and is neither form is a problem in any round. A host fact that carries an error is one problem naming it (fail closed). None when the rule does not apply
 * or the host gave no fact. `accord round` and `accord gate done` read this one function.
 */
export function safeAloneProblems(snapshot: RepoSnapshot, id: string): SafeAloneProblem[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || !applies(snapshot, id)) return [];
  const fact = Object.hasOwn(snapshot.sliceRounds ?? {}, id) ? snapshot.sliceRounds![id] : undefined;
  if (fact === undefined) return [];
  const placed = placedRounds(rec);
  const out: SafeAloneProblem[] = [];
  for (const at of placed) {
    for (const u of at.round.safeAloneUnread ?? []) {
      out.push({ line: u.line, reason: `round ${at.p} of cycle ${at.cycle}: "${u.text}" is not read; write ${FORMS}` });
    }
  }
  if ('error' in fact) {
    out.push({ line: placed[0]?.round.line ?? 1, reason: `git cannot say which round is round 1 of the slice in work (${fact.error}), so its Safe alone line cannot be checked; fix that and ask again` });
    return out.sort((a, b) => a.line - b.line);
  }
  const at = placed[fact.before];
  if (at === undefined) return out;
  const where = `round ${at.p} of cycle ${at.cycle} is round 1 of the slice in work`;
  const lines = at.round.safeAlone ?? [];
  if (lines.length === 0) {
    out.push({ line: at.round.line, reason: `${where}, and no reviewer wrote its Safe alone line; each reviewer of round 1 of a slice writes one: ${FORMS}` });
  } else {
    const no = lines.find((l) => l.value === 'no');
    if (no !== undefined && !at.round.findings.some((f) => f.severity === 'Must')) {
      out.push({ line: no.line, reason: `${where}, and it says "Safe alone: no" with no Must: a no is a Must, so report why the slice cannot ship alone as a Must of this round (when the lines of a round differ, the no stands)` });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/** gate.safe-alone-missing: each safe-alone problem of review.md (safeAloneProblems, the function `accord round` reads), at the line it is about. The review stage's rule; lane S has no row. */
export const safeAloneMissing: GateRule['check'] = (snapshot, id) => {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined) return [];
  return safeAloneProblems(snapshot, id).map((p) => ({ file: rec.file, line: p.line, reason: p.reason }));
};
