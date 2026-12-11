// the slice checks of the review record: round 1 of each slice of a sliced ticket says whether the slice is safe to merge alone, and round 1 of a slice that changed an earlier slice's files runs the slice-integration lens. Pure: no node imports, no I/O.
import { stageOff } from '../gate/floor.js';
import { SLICE_INTEGRATION_LENS } from '../lens/spec.js';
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
 * (any state). A line that starts `Safe alone:` and is neither form is a problem in any round. A host fact that carries an error counts every recorded round (round 1 of the record is asked for the line), so a start git cannot place never refuses. None when the rule does not apply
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
  // a start git cannot place counts every recorded round of the cycle, as the review budget does: round 1 of the record is asked for the line, and nothing is refused for a start nobody can fix
  const at = placed['error' in fact ? 0 : fact.before];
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

/** One way the slice-integration lens line of the review record is wrong: the line it is about and what to do. */
export interface SliceIntegrationProblem {
  line: number;
  reason: string;
}

/**
 * The slice-integration problems of the review record. The lens is demanded of the round whose package first read a change to a file an earlier slice delivered: the host's `sliceTouched` fact gives each touched earlier slice the
 * record index `round` of the first round of the slice in work (after the `before` rounds its `sliceRounds` fact counts) whose recorded head already touches that slice's files, so the round the lens is asked of is the round whose
 * range (`accord review-package <id> --lens slice-integration --round <j>`) holds the change, and the gate and the printed remedy read the same range. A round that first touches several earlier slices needs the line once. That round needs
 * `Lens: slice-integration ran` (on_finding block). A touched slice with no `round` was changed only after the last recorded round: the package of the next round prints the lens, and nothing recorded is missing. A touched fact that
 * carries an error counts every earlier slice as changed and one that cannot place the slice's start counts every recorded round (fail closed, and never a refusal nobody can act on: the first round of the slice in work runs the lens). None when the rule does not apply (applies: the safe-alone rule's own test), the host gave no touched
 * fact (slice 1, a claim before the cut-off, a slice of another repository), or the fact lists no touched slice. `accord round` and `accord gate done` read this one function.
 */
export function sliceIntegrationProblems(snapshot: RepoSnapshot, id: string): SliceIntegrationProblem[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || !applies(snapshot, id)) return [];
  const touched = Object.hasOwn(snapshot.sliceTouched ?? {}, id) ? snapshot.sliceTouched![id] : undefined;
  if (touched === undefined) return [];
  const placed = placedRounds(rec);
  if (placed.length === 0) return []; // no round is recorded yet: the first round's package prints the lens, and nothing can be missing
  if (!('error' in touched) && touched.touched.length === 0) return [];
  const fact = Object.hasOwn(snapshot.sliceRounds ?? {}, id) ? snapshot.sliceRounds![id] : undefined;
  if (fact === undefined) return [];
  // a start git cannot place counts every recorded round (before = 0), as the review budget does
  const before = 'error' in fact ? 0 : fact.before;
  const out: SliceIntegrationProblem[] = [];
  // git could not say which earlier slices this slice changed (a branch that is gone, a squash or rebase merge that left no trace): every earlier slice is treated as changed, so the first round of the slice in work runs the lens
  const rounds = 'error' in touched ? [before + 1] : [...new Set(touched.touched.flatMap((t) => (t.round === undefined ? [] : [t.round])))].sort((a, b) => a - b);
  for (const j of rounds) {
    const at = placed[j - 1];
    if (at === undefined || j <= before || (at.round.lenses ?? []).includes(SLICE_INTEGRATION_LENS.name)) continue;
    const names = 'error' in touched ? `every earlier slice (git could not say which this slice changed: ${touched.error})` : touched.touched.filter((t) => t.round === j).map((t) => `slice ${t.slice}`).join(', ');
    const which = j === before + 1 ? 'is round 1 of the slice in work' : `is round ${j - before} of the slice in work`;
    out.push({
      line: at.round.line,
      reason:
        `round ${at.p} of cycle ${at.cycle} ${which}, the first round whose range changed files of ${names}, and the round records no "Lens: ${SLICE_INTEGRATION_LENS.name} ran" (on_finding block); ` +
        `to run it, dispatch accord-reviewer with lens ${SLICE_INTEGRATION_LENS.name} on the package the command at the end of this line writes (it prints the dispatch with its model and effort), then write "Lens: ${SLICE_INTEGRATION_LENS.name} ran" in the round: ` +
        `accord review-package ${id} --lens ${SLICE_INTEGRATION_LENS.name} --round ${at.j} --out lens-${SLICE_INTEGRATION_LENS.name}-${at.j}.md`,
    });
  }
  return out;
}

/** gate.slice-integration-unreviewed: each slice-integration problem of review.md (sliceIntegrationProblems, the function `accord round` reads), at the line it is about. The review stage's rule; lane S has no row. */
export const sliceIntegrationUnreviewed: GateRule['check'] = (snapshot, id) => {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined) return [];
  return sliceIntegrationProblems(snapshot, id).map((p) => ({ file: rec.file, line: p.line, reason: p.reason }));
};
