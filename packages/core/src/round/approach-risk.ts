// the approach risks the owner accepted, listed for the first review round. Pure: no node imports, no I/O.
import { stageOff } from '../gate/floor.js';
import type { GateRule } from '../gate/rules.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { laneTicket, workOf } from '../gate/work.js';
import { placeExistsAt } from './answers.js';
import { approachOpenFindings } from './next.js';
import { ownerDecisionFor } from './owner.js';
import { APPROACH_ACCEPT_FROM, claimPinBefore } from './pin.js';
import { placedRounds, skipped } from './scope.js';
import { approachRiskPlace } from './record.js';

// The segments of an approach finding line, after its text, that name a state or a mark: the claim ends where the first of them begins.
const AFTER_CLAIM = /^(?:open|unverified|fixed|deferred|withdrawn|repeated|owner|does not hold|accepted risk|ambiguous|dropped|risks?\b|rests on)/i;
const HEAD = /^\s*(?:\d+[.)]\s*)?(?:Must|Should|Nice)\s*$/i;

/** The claim of an approach finding line as `accord round` prints it (`2. Should — <claim> — open`): the segments between the severity and the first state or mark; the whole line when it has no such shape. */
function claimOf(line: string): string {
  const segs = line.split(' — ');
  if (segs.length < 2 || !HEAD.test(segs[0])) return line;
  const end = segs.findIndex((s, i) => i > 0 && AFTER_CLAIM.test(s.trim()));
  const claim = segs.slice(1, end < 0 ? undefined : end).join(' — ').trim();
  return claim === '' ? line : claim;
}

/**
 * The approach findings of ticket `id` the owner accepted while the critic had left them open, in the order of the ledger's accepts: each with its round, number, cycle, the critic's text of it (the claim,
 * without its state and marks) and the owner's words. The first review round answers each against the built code. Empty for a lane S or R ticket, for a ticket claimed before APPROACH_ACCEPT_FROM, for a ticket
 * with no approach record and when the ledger holds no accept. The text comes from the critic's record and the words from the ledger alone: nothing the planner wrote.
 */
export function approachRisksListed(snapshot: RepoSnapshot, id: string): { round: number; n: number; cycle: number; text: string; words: string }[] {
  const lane = laneTicket(snapshot, id)?.frontmatter?.lane;
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || claimPinBefore(snapshot, id, APPROACH_ACCEPT_FROM)) return [];
  const out: { round: number; n: number; cycle: number; text: string; words: string }[] = [];
  const open = approachOpenFindings(snapshot, id);
  const atRoundOne = Object.hasOwn(snapshot.roundOneAccepts ?? {}, id) ? snapshot.roundOneAccepts![id] : undefined;
  for (const d of workOf(snapshot, id)?.ledger?.ownerDecisions ?? []) {
    if (d.kind !== 'approach' || ownerDecisionFor(snapshot, id, d) !== d) continue; // the first accept of a finding is the one that counts
    if (atRoundOne !== undefined && !atRoundOne.includes(`${d.round}.${d.n}.${d.cycle}`)) continue; // written after round 1 was recorded: its package could not list it, and only round 1 answers
    const f = open.find((o) => o.round === d.round && o.n === d.n && o.cycle === d.cycle);
    if (f !== undefined) out.push({ round: f.round, n: f.n, cycle: f.cycle, text: claimOf(f.text), words: d.words });
  }
  return out;
}

/** One way the approach-risk answers of the review record are wrong: the line it is about and what to do. */
export interface ApproachRiskProblem {
  line: number;
  reason: string;
}

const riskName = (r: { round: number; n: number; cycle: number }): string => `${r.round}.${r.n}${r.cycle > 1 ? ` cycle ${r.cycle}` : ''}`;
// `approach 1.2` as a finding's text names a risk; a longer number (`approach 1.23`) is another risk
function namesRisk(text: string, r: { round: number; n: number }): boolean {
  const name = `approach ${r.round}.${r.n}`;
  const lower = text.toLowerCase();
  for (let at = lower.indexOf(name); at >= 0; at = lower.indexOf(name, at + 1)) {
    if (!/\d/.test(lower.charAt(at + name.length))) return true;
  }
  return false;
}

/**
 * True when the approach-risk rule applies to the ticket: a lane M, L or P ticket with a version 2 review record, not skipped (HEAD on the default branch, or the ticket done in the default ref's records, as
 * every review scope rule), whose review stage is on and whose first review package listed at least one approach risk. A ticket claimed before APPROACH_ACCEPT_FROM lists none, so it keeps today's answers.
 */
function applies(snapshot: RepoSnapshot, id: string): boolean {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || rec.version !== 2 || skipped(snapshot, id) || stageOff(snapshot, id, 'review')) return false;
  return approachRisksListed(snapshot, id).length > 0;
}

/**
 * The approach-risk problems of the review record, in line order: a listed risk round 1 does not answer, a `holds` answer whose round holds no Must or Should naming `approach <r>.<n>` (a risk found real is a
 * finding; two answers for one risk that differ read as `holds`), an answer to a risk the package did not list, and each line that starts `Approach risk` and is not the answer form. None when the rule does not
 * apply. `accord round` and `accord gate done` read this one function. A listed risk's answer whose place the host found missing from the tree of round 1's head (its `places` fact, as for a `does not hold` answer of the plan and approach
 * records) is a problem too; a place the host did not read is not.
 */
export function approachRiskProblems(snapshot: RepoSnapshot, id: string): ApproachRiskProblem[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || !applies(snapshot, id)) return [];
  const placed = placedRounds(rec);
  if (placed.length === 0) return [];
  const listed = approachRisksListed(snapshot, id);
  const first = placed[0];
  const where = `round 1 of cycle ${first.cycle}`;
  const answers = first.round.approachRisks ?? [];
  const out: ApproachRiskProblem[] = [];
  for (const risk of listed) {
    const mine = answers.filter((a) => a.round === risk.round && a.n === risk.n && a.cycle === risk.cycle);
    const name = riskName(risk);
    if (mine.length === 0) {
      out.push({
        line: first.round.line,
        reason:
          `${where}: its package listed approach risk ${name}, and no reviewer answered it; each reviewer of round 1 answers it on its own line: ` +
          `Approach risk ${name}: holds — <path>:<line> or Approach risk ${name}: does not hold — <path>:<line> (the place may be a line range, <path>:<line>-<line>)`,
      });
      continue;
    }
    const holds = mine.find((a) => a.holds);
    if (holds !== undefined && !first.round.findings.some((f) => (f.severity === 'Must' || f.severity === 'Should') && namesRisk(f.text, risk))) {
      out.push({
        line: holds.line,
        reason: `${where}: a reviewer answered Approach risk ${name}: holds, and the round holds no Must or Should naming approach ${risk.round}.${risk.n}; a risk that holds is a finding: report it with a text that names approach ${risk.round}.${risk.n}`,
      });
    }
  }
  for (const a of answers) {
    if (!listed.some((r) => r.round === a.round && r.n === a.n && r.cycle === a.cycle)) {
      out.push({ line: a.line, reason: `${where}: "Approach risk ${riskName(a)}" answers a risk its package did not list; answer only the approach risks the package lists` });
      continue;
    }
    // the place is the code that shows the answer: the host says whether it is a line of a regular file in the tree of the head round 1 recorded, so a later fix that changes the file leaves the record as it was
    // a line range is checked by its last line (approachRiskPlace), so the whole range lies inside the file; the host's fact is keyed the same way
    const cited = approachRiskPlace(a.place);
    if (cited !== undefined && first.round.head !== undefined && placeExistsAt(snapshot, id, first.round.head, cited.file, cited.line) === false) {
      out.push({
        line: a.line,
        reason:
          `${where}: Approach risk ${riskName(a)}: ${a.holds ? 'holds' : 'does not hold'} cites ${a.place}, and that place does not exist in the tree of the head round 1 recorded ` +
          `(a relative path inside it with no .., no link, a regular file of at most 16 MiB with at least ${cited.line} lines); cite the line of the code that shows it`,
      });
    }
  }
  for (const at of placed) {
    for (const u of at.round.approachRiskUnread ?? []) {
      out.push({ line: u.line, reason: `round ${at.p} of cycle ${at.cycle}: "${u.text}" is not read; write "Approach risk <r>.<n>: holds — <path>:<line>" or "Approach risk <r>.<n>: does not hold — <path>:<line>" (the place may be a line range, <path>:<line>-<line>, and from cycle 2 the risk is named <r>.<n> cycle <k>)` });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/** gate.approach-risk-unanswered: each approach-risk problem of review.md (approachRiskProblems, the function `accord round` reads), at the line it is about. The review stage's rule; lane S has no row. */
export const approachRiskUnanswered: GateRule['check'] = (snapshot, id) => {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined) return [];
  return approachRiskProblems(snapshot, id).map((p) => ({ file: rec.file, line: p.line, reason: p.reason }));
};
