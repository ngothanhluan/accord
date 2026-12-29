// ST-LN-17 AC-3, AC-4: Done and the plan gate read the round records. A round run past the cap or past a stop,
// a stop the owner has not lifted, and a record accord cannot read each fail, so the cap and the stop hold in
// every tool and not only where a session asked `accord round`.
import { allowancesOf, capRulesOf, convergedOverMust, cycleState, deferredFor, openRisks, planStopOf, recordProblems, roundCount, sliceNote, sliceOffset } from '../round/next.js';
import { judgeBlocking, judgeProblems, judgeWaitingReason } from '../round/judge.js';
import { adversarialAsks, lensAsks } from '../round/lens.js';
import { ownerDecisionLine, ownerUnreadNote } from '../round/owner.js';
import { claimPinNote } from '../round/pin.js';
import { cycleOpen } from '../round/record.js';
import { scopeProblems } from '../round/scope.js';
import { doneOnDefault } from '../status/stage.js';
import type { RepoSnapshot, RoundRecord } from '../model/snapshot.js';
import type { RoundKind } from '../round/next.js';
import { laneTicket, ledgerFile, workOf } from './work.js';
import type { GateDraft, GateRule } from './rules.js';

function check(snapshot: RepoSnapshot, id: string, kind: RoundKind): GateDraft[] {
  const ticket = laneTicket(snapshot, id);
  const work = workOf(snapshot, id);
  const rec: RoundRecord | undefined = kind === 'review' ? work?.rounds : work?.planRounds;
  if (ticket === undefined || rec === undefined) return [];
  const name = kind === 'review' ? 'review.md' : 'plan-review.md';
  const out: GateDraft[] = [];
  // ST-LN-91 WR-04: when git failed reading the claim pin the plan rules apply as fail-closed, and each finding says why.
  // Phase 10 D-06, T-10-05: a review finding says so when git could not read where the slice in work starts and every round of the cycle counts.
  const note = kind === 'plan' ? claimPinNote(snapshot, id) : sliceNote(snapshot, id);
  const add = (line: number | undefined, reason: string) =>
    out.push({ file: rec.file, ...(line === undefined ? {} : { line }), reason: note === undefined ? reason : `${reason}; ${note}` });

  if (!rec.versioned) {
    // An unversioned record is read by the old rules: where the host gave no default ref, or the ticket is done there.
    if (rec.cycles.every((c) => c.rounds.length === 0) || snapshot.defaultRef === undefined || doneOnDefault(snapshot, id)) return [];
    // ST-LN-57: when gate.review-scope refuses version 1 (or cannot read the facts), it already tells how to fix the record.
    if (kind === 'review' && scopeProblems(snapshot, id).length > 0) return [];
    add(undefined, `${name} has no record version line; add the line "Round record: 1" above its first ## heading`);
    return out;
  }

  for (const p of recordProblems(snapshot, id, kind)) add(p.line, p.reason);
  // Phase 10 D-11, 10-ac-15: Done holds the judge's rules as `accord round` does: a new Must or Should with no verdict, a dropped finding whose place is missing, and a dropped data-loss or security finding the owner has not answered.
  if (kind === 'review') {
    for (const p of judgeProblems(snapshot, id)) add(p.line, p.reason);
    rec.cycles.forEach((_, c) => {
      for (const w of judgeBlocking(snapshot, id, c)) add(w.f.line, judgeWaitingReason([w.name]));
    });
    // Held here and by `accord record verdict`, not in recordProblems: `accord record round`, `accord record mark` and `accord round` read that list without the lens facts, where a warn finding would read as a built-in Must.
    for (const p of convergedOverMust(snapshot, id)) add(p.line, p.atDone);
  }

  const all = allowancesOf(snapshot, id, kind);
  const rules = capRulesOf(snapshot, id, kind);
  rec.cycles.forEach((cycle, i) => {
    const state = cycleState(cycle, all.filter((a) => a.cycle === i + 1), kind, deferredFor(snapshot, id, kind, i), rules, kind === 'review' ? sliceOffset(snapshot, id, rec, i) : 0);
    for (let p = 1; p <= cycle.rounds.length; p++) {
      if (state.allowed(p)) continue;
      const why = state.denied !== undefined ? state.denied(p) : p > state.cap ? `past the cap of ${state.cap} rounds` : `after the stop at round ${state.stopAt(p - 1)}`;
      add(cycle.rounds[p - 1].line, `round ${p} of cycle ${i + 1} ran without an owner Ruling allowing it: ${why}`);
      break;
    }
  });

  const k = rec.cycles.length;
  const last = rec.cycles[k - 1];
  const mine = all.filter((a) => a.cycle === k);
  if (kind === 'review') {
    const state = cycleState(last, mine, kind, deferredFor(snapshot, id, kind, k - 1), rules, sliceOffset(snapshot, id, rec, k - 1));
    const s = state.stopAt(last.rounds.length);
    const verdict = last.verdicts[last.verdicts.length - 1];
    const lifted = verdict?.value === 'accepted-by-owner' && verdict.quoted;
    // Phase 10 D-06, T-10-04: at the stop of REVIEW_BUDGET (next.ts) an accepted-by-owner verdict lifts every open finding but a data-loss or security one: that one needs a fix in a round an owner allowance Ruling allows.
    const risks = s !== undefined && lifted && state.kindOf !== undefined ? openRisks(last) : [];
    if (risks.length > 0) {
      add(
        last.rounds[s! - 1].line,
        `round ${s} of cycle ${k} stopped for the owner with a finding marked risk: data-loss or risk: security still open, which verdict: accepted-by-owner does not lift: ${risks.map((r) => `${r.id} "${r.text}"`).join('; ')}; Done needs it fixed in a round an owner allowance Ruling allows: add under ## Rulings in the ledger: Ruling: the owner allows <n> more review rounds after round ${s} of cycle ${k} — "<the owner's sentence>" — <cost if wrong>`,
      );
    }
    if (s !== undefined && !lifted) {
      add(
        last.rounds[s - 1].line,
        `round ${s} of cycle ${k} still reports a Should or a Must, so the loop stopped for the owner; Done needs the cycle to end with verdict: accepted-by-owner "<the owner's sentence>", or a round allowed by the owner that reports no findings followed by verdict: converged`,
      );
    }
    // Phase 11 D-06, T-11-19: an open finding of an `ask` team lens is the owner's to decide: a fix, a deferral with its ledger line, or the cycle ending with a quoted accepted-by-owner verdict.
    if (!(verdict?.value === 'accepted-by-owner' && verdict.quoted)) {
      for (const a of lensAsks(snapshot, id, k - 1)) {
        const cycle = k >= 2 ? ` cycle ${k}` : '';
        add(
          a.f.line,
          `round ${a.p} of cycle ${k}, finding ${a.f.n}: lens ${a.lens} asks the owner (on_finding: ask) and the finding is not decided; Done needs it fixed (fixed in <sha>), deferred (written deferred, with - review ${a.p}.${a.f.n}${cycle}: <finding> under ## Deferred in the ledger), or the cycle to end with verdict: accepted-by-owner "<the owner's sentence>"`,
        );
      }
    }
    // GitHub #520: a finding of the adversarial lens is answered one by one, whatever the cycle's verdict: a fix, the judge dropping it, or the owner's accept line in the ledger. A deferral and accepted-by-owner
    // answer nothing. Every cycle is read, not only the last: the lens prints only in the record's first final review, so a later cycle (after a Return from verify) holds none and would forget it.
    // A line under `## Owner decisions` that no reader took is named beside the refusal it was meant to answer, so a session that wrote it wrongly sees why it counts for nothing.
    // It is said once, on the first refusal, not on every finding.
    let unreadNote = ownerUnreadNote(snapshot, id);
    for (let c = 0; c < k; c++) {
      for (const a of adversarialAsks(snapshot, id, c)) {
        const line = ownerDecisionLine({ kind: 'review', round: a.p, n: a.f.n!, cycle: c + 1 });
        add(
          a.f.line,
          `round ${a.p} of cycle ${c + 1}, finding ${a.f.n}: lens adversarial asks the owner and the finding has no answer; Done needs it fixed (fixed in <sha>) or accepted with this line under ## Owner decisions in ${ledgerFile(id)}: ${line}; a deferral and verdict: accepted-by-owner do not answer it${unreadNote === '' ? '' : `; ${unreadNote}`}`,
        );
        unreadNote = '';
      }
    }
    if (ticket.frontmatter?.lane !== 'S' && k >= 2 && cycleOpen(last)) {
      add(
        last.rounds[last.rounds.length - 1].line,
        `cycle ${k} of the review record has rounds and no verdict: line after its last round; Done needs it to end with verdict: converged, or verdict: accepted-by-owner "<the owner's sentence>"`,
      );
    }
  } else {
    const deferred = deferredFor(snapshot, id, kind, k - 1);
    const s = planStopOf(last, mine, 'plan', deferred, rules);
    if (s !== undefined) {
      const cap = cycleState(last, mine, kind, undefined, rules).cap;
      // ST-LN-91 D-07: the reason names what stopped the loop: the count (a stop below the first stop round), a Should or a Must from round 3, or the cap.
      // Phase 10 D-01: under the one-round rules the loop stops on the count (a team's extra rounds) or on a data-loss or security finding still open when it ended.
      const byCount = rules.fall && s >= 2 && s < (rules.firstStop ?? Infinity) && roundCount(last.rounds[s - 1], deferred) > 0 && roundCount(last.rounds[s - 1], deferred) >= roundCount(last.rounds[s - 2], deferred);
      const cause = byCount
        ? `the count did not fall: ${roundCount(last.rounds[s - 1], deferred)} Must and Should against ${roundCount(last.rounds[s - 2], deferred)} in round ${s - 1}`
        : rules.fall && !rules.allowances && !rules.capStop
          ? `a finding marked risk: data-loss or risk: security is still open at the end of the ${cap}-round loop`
          : `a Should or a Must from round 3, or the cap of ${cap} rounds`;
      add(
        last.rounds[s - 1].line,
        `round ${s} of plan critique cycle ${k} stops the loop for the owner (${cause}); gate plan needs verdict: accepted-by-owner "<the owner's sentence>" after that round, or a round allowed by the owner that reports no findings`,
      );
    }
  }
  return out;
}

/** AC-3: the review record of a lane ticket at Done. */
export const reviewRounds: GateRule['check'] = (snapshot, id) => check(snapshot, id, 'review');

/** AC-4: the plan critique record of a lane ticket at the plan gate. */
export const planRounds: GateRule['check'] = (snapshot, id) => check(snapshot, id, 'plan');
