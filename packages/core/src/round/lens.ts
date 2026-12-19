// Phase 11 D-05, Ruling R9: the team lenses a review round's own package printed. A version 2 review round records `Lens: <name> ran` for each lens its package named; a round needs the line only for the
// lenses its own package printed (the first round of the record and each `(final review)`, Ruling R6 of plan 11-04), and the host recomputes that list from git and the lens files at the default branch
// (lensFacts), so the record's own lines never decide which lenses were required. ONE rule (lensProblems) that `accord round` reads whole and `accord gate done` reads from plan 11-07. Pure: the host
// supplies the fact and the claim pin. No code runs at load but constants.
import { stageOff } from '../gate/floor.js';
import type { GateRule } from '../gate/rules.js';
import { laneTicket, workOf } from '../gate/work.js';
import { ADVERSARIAL_LENS, BUILT_IN_LENS_NAMES, UI_LENS } from '../lens/spec.js';
import type { LensFile, LensMode } from '../lens/spec.js';
import type { RepoSnapshot, RoundCycle, RoundFinding } from '../model/snapshot.js';
import { judgeDropped } from './judge.js';
import { ownerDecisionFor } from './owner.js';
import { LENSES_FROM, LENS_BLOCK_FROM, LENS_MARK_FROM, LENS_SECTION_FROM, REVIEWER_ROUTE_FROM, claimPinBefore } from './pin.js';
import { reviewerDispatchLine, reviewerRoute, triggerKeys } from './reviewer-route.js';
import { UI_FINAL_REVIEWER, UI_REVIEWER } from '../skills/agents.js';
import { placedRounds, skipped } from './scope.js';

/** One way the lens record is wrong: the line it is about and what to do. */
export interface LensRecordProblem {
  line: number;
  reason: string;
}

/**
 * True when the lens record rule applies to the ticket: a lane M, L or P ticket with a version 2 review record, not skipped (HEAD on the default branch, or the ticket done in the default ref's records,
 * as every review scope rule), whose review stage is on and whose claim pin is not before LENSES_FROM. A failed claim read is not before it (claimPinBefore fails closed), so the rule applies.
 */
export function lensOn(snapshot: RepoSnapshot, id: string): boolean {
  const lane = laneTicket(snapshot, id)?.frontmatter?.lane;
  const rec = workOf(snapshot, id)?.rounds;
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || rec === undefined || rec.version !== 2 || skipped(snapshot, id) || stageOff(snapshot, id, 'review')) return false;
  return !claimPinBefore(snapshot, id, LENSES_FROM);
}

/**
 * The mode a lens runs under for ticket `id`: its own, except that a mode recovered from an unreadable frontmatter (parseLens sets modeRecovered) counts only for a ticket claimed at or after the recovery's release,
 * so a ticket in flight keeps the `ask` it was judged under when its lens file did not read. A failed claim read is not before it (fail closed), so the recovered mode applies.
 */
export function lensModeFor(snapshot: RepoSnapshot, id: string, lens: LensFile): LensMode {
  return lens.modeRecovered === true && claimPinBefore(snapshot, id, LENS_BLOCK_FROM) ? 'ask' : lens.mode;
}

const cannot = (why: string): LensRecordProblem[] => [{ line: 1, reason: `the team lenses cannot be checked: ${why}` }];

/**
 * The lens record problems of the review record, in record line order: a round whose package printed a lens and that records no `Lens: <name> ran` for it (no exemption for a `(final review)` round: it
 * printed its lenses, so it runs them), and a `Lens:` line that is not `Lens: <name> ran` with a lens name. None when the rule does not apply (lensOn) or the host supplied no fact; a fact with `error`, or one
 * whose rounds do not match the record's, is one problem (fail closed).
 */
export function lensProblems(snapshot: RepoSnapshot, id: string): LensRecordProblem[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || !lensOn(snapshot, id)) return [];
  const fact = Object.hasOwn(snapshot.lensFacts ?? {}, id) ? snapshot.lensFacts![id] : undefined;
  if (fact === undefined) return [];
  if ('error' in fact) return cannot(fact.error);
  const placed = placedRounds(rec);
  if (fact.rounds.length !== placed.length) {
    return cannot(`the host read the lenses of ${fact.rounds.length} rounds and review.md records ${placed.length}`);
  }
  const out: LensRecordProblem[] = [];
  // a lane M, L or P ticket claimed at or after REVIEWER_ROUTE_FROM is told the model and effort to dispatch with, as its package's lens line is (the same resolver, lens, lane and triggers); an older claim keeps the line it had
  const lane = laneTicket(snapshot, id)?.frontmatter?.lane;
  const routed = (lane === 'M' || lane === 'L' || lane === 'P') && !claimPinBefore(snapshot, id, REVIEWER_ROUTE_FROM);
  const secured = Object.hasOwn(snapshot.securityFacts ?? {}, id) ? snapshot.securityFacts![id] : undefined;
  // WR-01: with no default branch the lens files are the checkout's own, which this branch can edit; a refusal says so, as the package does
  const checkout = fact.note === 'no-default-ref' ? ' (the lens files were read from this checkout, not the default branch, because no default branch could be read)' : '';
  for (const at of placed) {
    const where = `round ${at.p} of cycle ${at.cycle}`;
    for (const name of fact.rounds[at.j - 1].lenses) {
      if ((at.round.lenses ?? []).includes(name)) continue;
      const mode = Object.hasOwn(fact.modes, name) ? fact.modes[name] : 'ask';
      // the built-in ui lens goes to accord-reviewer-ui when ui.review is set, and in a (final review) round to accord-final-reviewer-ui at the final route's pair, as its package line says
      const mappedUi = name === UI_LENS.name && snapshot.config?.ui?.review !== undefined;
      const finalUi = mappedUi && at.round.final === true;
      const reviewer = finalUi ? UI_FINAL_REVIEWER : mappedUi ? UI_REVIEWER : 'accord-reviewer';
      // a security read that failed is a trigger here, as `(cannot tell: ...)` is one in the package; the failure counts for the round it happened in (or for the whole ticket when the host could not read any), so this refusal and that round's package line name one pair
      const read = secured !== undefined && 'rounds' in secured ? secured.rounds[at.j - 1] : undefined;
      const triggers = { security: secured !== undefined && ('error' in secured || (read !== undefined && (read.error !== undefined || read.triggers.length > 0))), sensitive: fact.rounds[at.j - 1].sensitive === true };
      const dispatch = routed ? reviewerDispatchLine(reviewer, reviewerRoute(snapshot.config, { route: finalUi ? 'reviewer.final' : 'reviewer', lens: name, lane, triggers: triggerKeys(triggers) })) : `dispatch ${reviewer}`;
      out.push({
        line: at.round.line,
        reason:
          `${where}: its review package named lens ${name} (on_finding ${mode}), and the round records no "Lens: ${name} ran"${checkout}; ` +
          `to run it, ${dispatch} with lens ${name} on the package the command at the end of this line writes, then write "Lens: ${name} ran" in the round: ` +
          `accord review-package ${id} --lens ${name} --round ${at.j} --out lens-${name}-${at.j}.md`,
      });
    }
    for (const u of at.round.lensUnread ?? []) out.push({ line: u.line, reason: `${where}: "${u.text}" is not read; write "Lens: <name> ran" with the name of a lens its package printed` });
  }
  return out.sort((a, b) => a.line - b.line);
}

/**
 * gate.lens-unreviewed: each lens record problem of review.md (lensProblems, the function `accord round` reads), at the line it is about. The rule belongs to the review stage (STAGE_OF, Ruling R11 of plan
 * 11-07), so with the review stage off it is not run; lensOn is false for a lane S ticket, so it has no row in the lane S Done table.
 */
export const lensUnreviewed: GateRule['check'] = (snapshot, id) => {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined) return [];
  return lensProblems(snapshot, id).map((p) => ({ file: rec.file, line: p.line, reason: p.reason }));
};

/** One finding a team lens made that the mark is honoured for: where it sits, the lens and what its `on_finding` says. */
export interface LensFinding {
  f: RoundFinding;
  /** The round of its cycle (1-based) and the cycle (1-based). */
  p: number;
  cycle: number;
  lens: string;
  mode: LensMode;
}

/** True when `f`, a finding of round `p` of `cycle`, is marked `risk:` or carries (`carried from <r>.<n>`, to any depth) a finding that is: a risk is never lowered by a lens (T-11-17). */
function riskOf(cycle: RoundCycle, p: number, f: RoundFinding): boolean {
  let at: RoundFinding = f;
  let round = p;
  for (let depth = 0; depth <= cycle.rounds.length; depth++) {
    if (at.risk !== undefined) return true;
    const c = at.carried;
    if (c === undefined || c.round >= round) return false;
    const next = cycle.rounds[c.round - 1]?.findings.find((x) => x.n === c.n);
    if (next === undefined) return false;
    at = next;
    round = c.round;
  }
  return false;
}

/**
 * Ruling R12 (finding to lens): the Must and Should findings of review.md whose `lens:` mark is honoured, in record order. A mark is honoured only when the lens record rule applies (lensOn), the host's lens
 * fact reads (no `error`, as many rounds as the record has), the finding's own round printed that lens, and the finding is no risk (`risk:` mark, own or carried): everything else reads as a built-in
 * finding, which blocks, the safe side. The fact says which lens each round printed, so the mark of a reviewer, or of a forged line, never decides it (T-11-18). From LENS_SECTION_FROM the mark counts only under its own lens's heading, which only `accord record round` writes, so a mark typed anywhere else reads as a built-in finding and blocks.
 */
export function lensFindings(snapshot: RepoSnapshot, id: string): LensFinding[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || !lensOn(snapshot, id)) return [];
  const fact = Object.hasOwn(snapshot.lensFacts ?? {}, id) ? snapshot.lensFacts![id] : undefined;
  if (fact === undefined || 'error' in fact) return [];
  const placed = placedRounds(rec);
  if (fact.rounds.length !== placed.length) return [];
  // Backlog 999.60: from LENS_MARK_FROM a finding carries the lens it came from, a built-in lens included, and that mark is no on_finding mode: the finding blocks as any built-in finding does, even for the built-in ui lens a round printed.
  const builtInMarks = !claimPinBefore(snapshot, id, LENS_MARK_FROM);
  const sectioned = !claimPinBefore(snapshot, id, LENS_SECTION_FROM);
  const out: LensFinding[] = [];
  for (const at of placed) {
    const printed = fact.rounds[at.j - 1].lenses;
    for (const f of at.round.findings) {
      if (f.lens === undefined || f.severity === 'Nice' || !printed.includes(f.lens) || riskOf(rec.cycles[at.cycle - 1], at.p, f)) continue;
      // GitHub #520: the adversarial lens is the one built-in lens whose findings leave the loop: they are the owner's to answer one by one (adversarialAsks), and its mode is always `ask`.
      const adversarial = f.lens === ADVERSARIAL_LENS.name;
      if (builtInMarks && !adversarial && (BUILT_IN_LENS_NAMES as readonly string[]).includes(f.lens)) continue;
      if (sectioned && f.lensSection !== f.lens) continue;
      out.push({ f, p: at.p, cycle: at.cycle, lens: f.lens, mode: adversarial ? 'ask' : Object.hasOwn(fact.modes, f.lens) ? fact.modes[f.lens] : 'ask' });
    }
  }
  return out;
}

/**
 * The findings of one cycle (0-based) that leave the stop of the review loop because of their lens (D-06): the Must and Should findings of a `warn` lens, which never block, and those of an `ask` lens, which the loop
 * puts to the owner at its end (lensAsks) instead of stopping on them as they appear. A `block` lens's findings are not here: they stop the loop as a built-in finding does (Ruling R14). Never a risk finding.
 */
export function lensDeferred(snapshot: RepoSnapshot, id: string, cycle: number): ReadonlySet<RoundFinding> {
  return new Set(lensFindings(snapshot, id).filter((x) => x.cycle === cycle + 1 && x.mode !== 'block').map((x) => x.f));
}

const isOpen = (f: RoundFinding): boolean => f.state === undefined || f.state === 'open';

/** The `<r>.<n> lens <name>` of the open Must and Should findings of one cycle (0-based) that a `warn` lens made: listed in the verify report, never blocking. */
export function lensWarns(snapshot: RepoSnapshot, id: string, cycle: number): string[] {
  return lensFindings(snapshot, id)
    .filter((x) => x.cycle === cycle + 1 && x.mode === 'warn' && isOpen(x.f))
    .map((x) => `${x.p}.${x.f.n} lens ${x.lens}`);
}

/** True when the ledger's `## Deferred` holds `- review <p>.<n>[ cycle <cycle>]: …` for the finding (the line the owner's deferral of an ask finding needs). Kept here, not read from evidence.ts, so no import cycle starts at load. */
const deferredWithLine = (snapshot: RepoSnapshot, id: string, p: number, n: number | undefined, cycle: number): boolean =>
  (workOf(snapshot, id)?.ledger?.deferred ?? []).some((d) => d.kind === 'review' && d.round === p && d.n === n && d.cycle === cycle);

/**
 * Ruling R13 (ask timing): the findings of one cycle (0-based) an `ask` lens made that the owner has not decided: the Must and Should findings still open, or written `deferred` with no `## Deferred` line of the
 * ledger for them. A finding is decided by a fix (`fixed in <sha>`), a deferral (`deferred` and that line), or the cycle ending with a quoted `verdict: accepted-by-owner` (which the callers read). Never a risk finding.
 */
export function lensAsks(snapshot: RepoSnapshot, id: string, cycle: number): LensFinding[] {
  return lensFindings(snapshot, id).filter(
    (x) => x.cycle === cycle + 1 && x.lens !== ADVERSARIAL_LENS.name && x.mode === 'ask' && (isOpen(x.f) || (x.f.state === 'deferred' && !deferredWithLine(snapshot, id, x.p, x.f.n, x.cycle))),
  );
}

/**
 * GitHub #520: the findings of one cycle (0-based) the adversarial lens made that the owner has not answered, one by one. Only three things answer one: a fix (`fixed in <sha>`), the judge dropping it (a dropped state
 * whose place exists), and the owner's accept, a line `- accepts review <r>.<n>[ cycle <k>]: "<words>"` under `## Owner decisions` of the ledger. A deferral, `does not hold`, `withdrawn` and the cycle's
 * `verdict: accepted-by-owner` answer nothing here, and an accept is never read from a round record or a Ruling. A finding marked `risk:` is no ask finding (lensFindings): it blocks.
 */
export function adversarialAsks(snapshot: RepoSnapshot, id: string, cycle: number): LensFinding[] {
  const dropped = judgeDropped(snapshot, id, cycle);
  return lensFindings(snapshot, id).filter(
    (x) =>
      x.cycle === cycle + 1 &&
      x.lens === ADVERSARIAL_LENS.name &&
      x.f.state !== 'fixed' &&
      !dropped.has(x.f) &&
      x.f.n !== undefined &&
      ownerDecisionFor(snapshot, id, { kind: 'review', round: x.p, n: x.f.n, cycle: x.cycle }) === undefined,
  );
}

/**
 * Ruling R12 (finding to lens), T-11-18: each `lens:` mark of review.md that is not honoured, as a record problem at its finding's line, in line order: a built-in lens name (a built-in lens's finding carries no
 * mark), a lens that has no file at the default branch, a round whose package printed no lens (a later fix round), and a lens that round's package did not print. Applies only when the lens record rule does
 * (lensOn): a ticket claimed before LENSES_FROM reads the mark as before. The last three need the host's lens fact; with none (no lens file, no git) or a fact that failed (lensProblems says so) there is no
 * problem here and the mark is simply not honoured, so the finding blocks, the safe side. A finding that is risk-marked is no exception: its mark is checked like any other, and it blocks either way.
 * A lens whose paths all name another repository (the fact's otherRepoOnly) is printed for that repository's changes, which this repository's round cannot see, so its mark is taken as written and the two
 * checks of what the round printed are skipped for it; the check that the lens file exists still applies.
 */
export function lensMarkProblems(snapshot: RepoSnapshot, id: string): LensRecordProblem[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || !lensOn(snapshot, id)) return [];
  const fact = Object.hasOwn(snapshot.lensFacts ?? {}, id) ? snapshot.lensFacts![id] : undefined;
  const placed = placedRounds(rec);
  const readable = fact !== undefined && !('error' in fact) && fact.rounds.length === placed.length ? fact : undefined;
  const out: LensRecordProblem[] = [];
  for (const at of placed) {
    for (const f of at.round.findings) {
      const name = f.lens;
      if (name === undefined) continue;
      const where = `round ${at.p} of cycle ${at.cycle}, finding ${f.n}`;
      const add = (reason: string) => out.push({ line: f.line, reason: `${where}: ${reason}` });
      if ((BUILT_IN_LENS_NAMES as readonly string[]).includes(name)) {
        // Backlog 999.60, 10-ac-11: a ticket claimed at or after LENS_MARK_FROM records the built-in lens of each finding; one claimed before it keeps the rule of 0.23.1.
        if (claimPinBefore(snapshot, id, LENS_MARK_FROM)) add(`lens ${name} is a built-in lens, and a built-in lens's finding carries no lens mark; remove " — lens: ${name}"`);
      } else if (readable === undefined) {
        continue;
      } else if (!Object.hasOwn(readable.modes, name)) {
        add(`no lens ${name} exists at the default branch (accord/lenses/${name}.md); remove " — lens: ${name}" or name a lens this round ran`);
      } else if ((readable.otherRepoOnly ?? []).includes(name)) {
        continue;
      } else {
        const printed = readable.rounds[at.j - 1].lenses;
        if (printed.length === 0) add(`round ${at.p} printed no team lens (only the first round and a (final review) round do), so its findings carry no lens mark; remove " — lens: ${name}"`);
        else if (!printed.includes(name)) add(`round ${at.p}'s review package printed lens ${printed.join(', ')}, not ${name}; remove " — lens: ${name}"`);
      }
    }
  }
  return out.sort((a, b) => a.line - b.line);
}
