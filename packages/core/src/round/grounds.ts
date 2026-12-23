// ST-LN-57: from round 3 a Should rests on a ticket line or a failing case (ac-4, D-07, D-11), and a file a fix changed
// is the location of a finding or is named by a Ruling (ac-5, D-14). ST-LN-91 D-11 lowers that rule to round 2 and widens it
// to Must and Should from GROUNDS_V2_FROM; it stays ONE rule, which gate.finding-grounds and accord round both call. ST-LN-91 D-19 asks the plan record from round 1 for a ticket
// claimed at PLAN_GROUNDS_FROM or later (groundsFrom, groundsOn); the reading of the marks and grounds is the same one.
// Pure: the host supplies the round facts it read from git. No code runs at load but constants.
import { ownRecordsOnly } from '../gate/done.js';
import { mapLayoutOf, mapPathOf } from '../product/map.js';
import { addedResearch } from '../gate/research.js';
import { factOf, isExempt } from '../gate/scope.js';
import { laneTicket, workOf } from '../gate/work.js';
import type { GateDraft, GateRule } from '../gate/rules.js';
import { LIST_MARKER, headingKey, stripHtmlComments } from '../load/sections.js';
import type { RepoSnapshot, RoundFinding, RoundRecord, Ticket } from '../model/snapshot.js';
import { CONVENTIONS_FILE } from '../product/lines.js';
import { rejectedLines } from '../product/rejected.js';
import { BUSINESS_RULES_FILE, ruleLines } from '../product/rules.js';
import { evidenceCount } from './evidence.js';
import type { RoundKind } from './next.js';
import { GROUNDS_V2_FROM, NO_NICE_FROM, PLAN_GROUNDS_FROM, PRODUCT_RULES_FROM, claimPinBefore, pinBefore } from './pin.js';
import { factsOf, fixCommits, placedRounds, skipped } from './scope.js';
import type { Placed } from './scope.js';

/** The count from which a Should needs grounds under a pin below GROUNDS_V2_FROM (ST-LN-57). */
const FROM_ROUND = 3;
/** The count from which a Must or Should needs grounds from GROUNDS_V2_FROM (ST-LN-91 D-11). */
const FROM_ROUND_V2 = 2;

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The text of a ticket section, comments stripped and whitespace collapsed; '' when the ticket has no such section. */
function sectionText(ticket: Ticket, key: string): string {
  const s = ticket.sections.find((x) => headingKey(x.heading) === key);
  return s === undefined ? '' : collapse(stripHtmlComments(s.lines).map((l) => l.text).join(' '));
}

/**
 * ST-LN-91 D-19: the first round a record's Must and Should are asked for grounds. 1 for the plan record of a lane ticket other than S whose claim pin is not before
 * PLAN_GROUNDS_FROM (claimPinBefore: a claim error, a lowered claim pin caught by its merge base and no claim fact all fall closed or to the working-tree pin, D-15);
 * 2 for everything else: the approach record (D-02) and a plan record of a ticket claimed earlier, whose rule groundsV2 still reads from the record's round-1 pin.
 */
export function groundsFrom(snapshot: RepoSnapshot, id: string, kind: RoundKind): number {
  if (kind !== 'plan') return FROM_ROUND_V2;
  const ticket = laneTicket(snapshot, id);
  if (ticket === undefined || ticket.frontmatter?.lane === 'S') return FROM_ROUND_V2;
  return claimPinBefore(snapshot, id, PLAN_GROUNDS_FROM) ? FROM_ROUND_V2 : 1;
}

/** True when the grounds rule applies to the record: groundsV2 reads the record pin (Phase 2), or the claim pin asks the plan record from round 1 (D-19). groundsV2 itself is unchanged. */
export function groundsOn(snapshot: RepoSnapshot, id: string, kind: RoundKind): boolean {
  return groundsV2(snapshot, id, kind) || groundsFrom(snapshot, id, kind) === 1;
}

/** A quote of at least three whitespace-separated words found in the text. */
const quoted = (text: string, quote: string): boolean => {
  const q = collapse(quote);
  return q.split(' ').length >= 3 && text.includes(q);
};

/**
 * What the product grounds are checked against: the ids the record's own `Delivered:` lines name (a rule ground holds only against them, never against a file or a ref), and the Rejected lines of
 * conventions.md and business-rules.md in the snapshot (a refusal ground holds when its quote stands in one of them).
 */
interface ProductGrounds {
  delivered: ReadonlySet<string>;
  rejected: readonly string[];
}

/**
 * The product grounds of one record: every rule id any of its rounds delivered, and the Rejected lines of the two product files as the snapshot holds them. A rule the ticket's own branch retired
 * (a tombstone `retired by <this ticket>`) counts as delivered too: the package showed it live, and a round that ran after the retire no longer lists it on its `Delivered:` line.
 */
function productGrounds(snapshot: RepoSnapshot, rec: RoundRecord, id: string): ProductGrounds {
  const delivered = new Set(rec.cycles.flatMap((c) => c.rounds.flatMap((r) => (r.delivered ?? []).map((d) => d.id))));
  if (Object.hasOwn(snapshot.files, BUSINESS_RULES_FILE)) {
    for (const l of ruleLines(snapshot.files[BUSINESS_RULES_FILE])) if (l.kind === 'tombstone' && l.retiredBy === id && l.id !== undefined) delivered.add(l.id);
  }
  const rejected = [CONVENTIONS_FILE, BUSINESS_RULES_FILE].flatMap((file) => (Object.hasOwn(snapshot.files, file) ? rejectedLines(snapshot.files[file]) : []));
  return { delivered, rejected };
}

/** The Ruling on `rests on`: the line a Should names exists in the ticket (lane S: only a quote of Understood or Done when), or a product ground holds against the record's delivered rules and the Rejected lines. */
export function restsOnHolds(ticket: Ticket, f: RoundFinding, product?: ProductGrounds): boolean {
  // ST-LN-91 round 7 CR-02: the critic's block may name several grounds; the finding rests on a ticket line when any of them holds.
  return [f.restsOn, ...(f.restsOnAlso ?? [])].some((r) => r !== undefined && groundHolds(ticket, r, product));
}

function groundHolds(ticket: Ticket, r: NonNullable<RoundFinding['restsOn']>, product?: ProductGrounds): boolean {
  // The product grounds belong to no lane: a lane S review package carries the same delivered rules and refusals as any other.
  if (r.kind === 'rule') return product?.delivered.has(r.ref) === true;
  if (r.kind === 'Rejected') return product?.rejected.some((line) => quoted(collapse(line), r.ref)) === true;
  const laneS = ticket.frontmatter?.lane === 'S';
  if (laneS) {
    if (r.kind === 'Understood') return quoted(sectionText(ticket, 'understood'), r.ref);
    if (r.kind === 'Done when') return quoted(sectionText(ticket, 'done when'), r.ref);
    return false;
  }
  if (r.kind === 'ac') return ticket.scenarios.some((s) => s.acTag === r.ref);
  if (r.kind === 'decision') {
    const section = ticket.sections.find((x) => headingKey(x.heading) === 'decisions');
    return (
      section !== undefined &&
      stripHtmlComments(section.lines).some((l) => {
        const t = l.text.replace(LIST_MARKER, '').trimStart();
        return t === r.ref || t.startsWith(r.ref + ' ');
      })
    );
  }
  if (r.kind === 'Veto') return quoted(sectionText(ticket, 'vetoes'), r.ref);
  if (r.kind === 'Intent') return quoted(sectionText(ticket, 'intent'), r.ref);
  if (r.kind === 'Correction') return quoted(sectionText(ticket, 'corrections'), r.ref);
  return false;
}

/**
 * ST-LN-91 D-11: the grounds rule asks round 2 and Must as well as Should for the record of this kind. For review.md the host's round facts
 * carry the pin at the first round (and at its merge base); for plan-review.md and approach-review.md the host's recordPins do. A version 1
 * review record, no pin or a pin below GROUNDS_V2_FROM keeps the ST-LN-57 rule; a record whose pin git could not read fails closed.
 */
export function groundsV2(snapshot: RepoSnapshot, id: string, kind: RoundKind): boolean {
  if (kind !== 'review') {
    const fact = snapshot.recordPins?.[id]?.[kind];
    if (fact === undefined) return false;
    if ('error' in fact) return true;
    return fact.pin !== undefined && !pinBefore(GROUNDS_V2_FROM, fact.pin, fact.basePin);
  }
  const facts = factsOf(snapshot, id);
  if (facts === undefined || 'error' in facts || facts.pin === undefined) return false;
  return !pinBefore(GROUNDS_V2_FROM, facts.pin, facts.basePin);
}

/** True when `f`, a finding of the round `at`, is a new Must or Should from round 2 (from round 3, Should only, under the older rule) that asks grounds (version 2 record with facts, not skipped). */
export function needsGrounds(snapshot: RepoSnapshot, id: string, at: Placed, f: RoundFinding): boolean {
  const rec = workOf(snapshot, id)?.rounds;
  const facts = factsOf(snapshot, id);
  if (laneTicket(snapshot, id) === undefined || rec === undefined || rec.version !== 2 || facts === undefined || 'error' in facts) return false;
  const v2 = groundsV2(snapshot, id, 'review');
  const asked = v2 ? f.severity === 'Must' || f.severity === 'Should' : f.severity === 'Should';
  if (skipped(snapshot, id) || at.round.final || !asked || f.carried !== undefined || f.risk !== undefined) return false;
  return evidenceCount(placedRounds(rec), facts.ranges, at, f.file, id, mapPathOf(mapLayoutOf(snapshot)), f.repo) >= (v2 ? FROM_ROUND_V2 : FROM_ROUND);
}

/**
 * The reason of one ungrounded finding; the forms a ticket line takes depend on the lane, and a Correction counts from GROUNDS_V2_FROM. Phase 10 D-14, 10-ac-20: `noNice` (a ticket claimed at or after NO_NICE_FROM) never asks for a Nice, so the older
 * rule's reason tells the session to write the finding deferred with its ledger line, as the newer rule's does; a ticket claimed before it keeps the line it had at b4477211.
 */
function reasonOf(ticket: Ticket, where: string, v2: boolean, kind: RoundKind, from = FROM_ROUND_V2, noNice = false, product = false): string {
  const lines =
    ticket.frontmatter?.lane === 'S'
      ? 'Understood "<quote>" or Done when "<quote>"'
      : v2
        ? 'ac-<n>, D-<nn>, Veto "<quote>", Correction "<quote>" or Intent "<quote>"'
        : 'ac-<n>, D-<nn>, Veto "<quote>" or Intent "<quote>"';
  // A ticket claimed at or after PRODUCT_RULES_FROM may also rest a finding on a rule its record delivered or on a Rejected line; an older claim keeps the sentence it always had.
  const named = product ? `${lines.replace(/ or ([^,]*)$/, ', $1')}, rule <id> or Rejected "<quote>"` : lines;
  const held = product ? 'a line the ticket holds, a rule a Delivered: line of this record names, a quote of at least three words' : 'a line the ticket holds, a quote of at least three words';
  const ask = `a ticket line it rests on (rests on: ${named}, ${held})`;
  const deferred = `otherwise write it deferred and add under ## Deferred in the ledger: - ${kind} <round>.<n>[ cycle <k>]: <finding> — failing case: <case>`;
  return v2
    ? `${where}: from round ${from} a Must or Should needs ${ask}, or test: or command:, or risk: data-loss or risk: security; ${deferred}`
    : `${where}: from round 3 a Should needs ${ask} or test: or command:; ${noNice ? deferred : 'otherwise it is a Nice'}`;
}

/** ST-LN-91 D-12: the ledger's ## Deferred holds the line of finding `n` of round `round` of cycle `cycle` of this record, with a failing case. */
const hasFailingCase = (snapshot: RepoSnapshot, id: string, kind: RoundKind, round: number, n: number | undefined, cycle: number): boolean =>
  n !== undefined &&
  (workOf(snapshot, id)?.ledger?.deferred ?? []).some((d) => d.kind === kind && d.round === round && d.n === n && d.cycle === cycle && d.failingCase === true);

/** One finding the grounds rule has something to say about: `risk` a risk-tagged finding written deferred; `ungrounded` one that rests on nothing; `excused` the latter deferred with its line and failing case. */
interface Verdict { f: RoundFinding; cycle: number; round: number; what: 'risk' | 'ungrounded' | 'excused' }

/** Every verdict of the record, in record line order; none when the grounds rule of this kind does not apply (an older pin, a record git could not read). */
function verdictsOf(snapshot: RepoSnapshot, id: string, kind: RoundKind): Verdict[] {
  const ticket = laneTicket(snapshot, id);
  const work = workOf(snapshot, id);
  const rec = kind === 'review' ? work?.rounds : kind === 'plan' ? work?.planRounds : work?.approachRounds;
  if (ticket === undefined || rec === undefined || !groundsOn(snapshot, id, kind)) return [];
  const out: Verdict[] = [];
  const product = productGrounds(snapshot, rec, id);
  // D-12: a risk finding blocks in every round and is never deferred; a Must or Should that rests on nothing may be deferred with its failing case.
  const judge = (f: RoundFinding, cycle: number, round: number, asked: boolean): void => {
    if (f.risk !== undefined && f.state === 'deferred') {
      out.push({ f, cycle, round, what: 'risk' });
      return;
    }
    if (!asked || f.test !== undefined || f.command !== undefined || restsOnHolds(ticket, f, product)) return;
    out.push({ f, cycle, round, what: f.state === 'deferred' && hasFailingCase(snapshot, id, kind, round, f.n, cycle) ? 'excused' : 'ungrounded' });
  };
  if (kind !== 'review') {
    const fact = snapshot.recordPins?.[id]?.[kind];
    if (fact !== undefined && 'error' in fact) return [];
    const first = groundsFrom(snapshot, id, kind);
    rec.cycles.forEach((cycle, i) => {
      cycle.rounds.forEach((round, k) => {
        for (const f of round.findings) judge(f, i + 1, k + 1, k + 1 >= first && f.severity !== 'Nice' && f.carried === undefined && f.risk === undefined);
      });
    });
    return out;
  }
  if (rec.version !== 2) return out;
  for (const at of placedRounds(rec)) {
    for (const f of at.round.findings) judge(f, at.cycle, at.p, needsGrounds(snapshot, id, at, f));
  }
  return out;
}

/**
 * ST-LN-91 D-12: the findings of one cycle (0-based) that the grounds rule skipped because they rest on nothing but are written deferred
 * with their line and failing case; they leave ST-LN-17's stop. A risk-tagged finding is never among them.
 */
export function groundsDeferred(snapshot: RepoSnapshot, id: string, kind: RoundKind, cycle: number): ReadonlySet<RoundFinding> {
  return new Set(verdictsOf(snapshot, id, kind).filter((v) => v.what === 'excused' && v.cycle === cycle + 1).map((v) => v.f));
}

/**
 * The one grounds rule, as problems in record line order: each new finding that rests on no ticket line, test or command and carries no
 * risk tag. `gate.finding-grounds` (review records, at Done) and `accord round` (all three records) both read it. A problem with no line
 * is the host's own error: the pin of a plan or approach record could not be read.
 */
export function groundsProblems(snapshot: RepoSnapshot, id: string, kind: RoundKind): { line?: number; reason: string }[] {
  const ticket = laneTicket(snapshot, id);
  const work = workOf(snapshot, id);
  const rec = kind === 'review' ? work?.rounds : kind === 'plan' ? work?.planRounds : work?.approachRounds;
  if (ticket === undefined || rec === undefined) return [];
  const v2 = groundsOn(snapshot, id, kind);
  const product = productGrounds(snapshot, rec, id);
  const withProduct = !claimPinBefore(snapshot, id, PRODUCT_RULES_FROM);
  const out: { line?: number; reason: string }[] = [];
  if (kind !== 'review') {
    if (!v2) return out;
    const fact = snapshot.recordPins?.[id]?.[kind];
    if (fact !== undefined && 'error' in fact) return [{ reason: fact.error }];
  }
  if (v2) {
    for (const { f, cycle, round, what } of verdictsOf(snapshot, id, kind)) {
      const where = `round ${round} of cycle ${cycle}, finding ${f.n ?? 'at line ' + f.line}`;
      if (what === 'risk') {
        out.push({ line: f.line, reason: `${where}: a finding tagged risk: ${f.risk} blocks in every round and is never deferred; fix it` });
      } else if (what === 'ungrounded') {
        out.push({ line: f.line, reason: reasonOf(ticket, where, true, kind, groundsFrom(snapshot, id, kind), false, withProduct) });
      }
    }
    return out;
  }
  for (const at of placedRounds(rec)) {
    for (const f of at.round.findings) {
      if (!needsGrounds(snapshot, id, at, f)) continue;
      if (f.test !== undefined || f.command !== undefined || restsOnHolds(ticket, f, product)) continue;
      out.push({ line: f.line, reason: reasonOf(ticket, `round ${at.p} of cycle ${at.cycle}, finding ${f.n}`, false, kind, FROM_ROUND_V2, !claimPinBefore(snapshot, id, NO_NICE_FROM), withProduct) });
    }
  }
  return out;
}

/** ac-4: each new Should from round 3 (each new Must or Should from round 2 under GROUNDS_V2_FROM) that rests on no ticket line, test or command. */
export const findingGrounds: GateRule['check'] = (snapshot, id) => {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined) return [];
  return groundsProblems(snapshot, id, 'review').map((p) => ({ file: rec.file, ...(p.line === undefined ? {} : { line: p.line }), reason: p.reason }));
};

const PATH_BEFORE = /[A-Za-z0-9_./-]/;
const PATH_AFTER = /[A-Za-z0-9_/-]/;
const WORD = /[A-Za-z0-9_]/;

/** The Ruling on whole tokens: `path` stands in `text` as a token, and `text` holds ` — ` followed by text. */
export function mentionsPath(text: string, path: string): boolean {
  if (!/ — \S/.test(text)) return false;
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
    const before = text[at - 1];
    const after = text[at + path.length];
    const nextAfter = text[at + path.length + 1];
    if (before !== undefined && PATH_BEFORE.test(before)) continue;
    if (after !== undefined && (PATH_AFTER.test(after) || (after === '.' && nextAfter !== undefined && WORD.test(nextAfter)))) continue;
    return true;
  }
  return false;
}

/** ac-5: each path a round's fix changed that is the location of no finding of that round and that no Ruling names. What a later slice was built with (`sliceBuild`) is not the fix of an earlier slice's round. */
export const fixFileUnexplained: GateRule['check'] = (snapshot, id) => {
  const rec = workOf(snapshot, id)?.rounds;
  const facts = factsOf(snapshot, id);
  if (laneTicket(snapshot, id) === undefined || rec === undefined || rec.version !== 2 || facts === undefined || 'error' in facts) return [];
  if (skipped(snapshot, id)) return [];
  const branch = factOf(snapshot, id);
  const readable = branch !== undefined && !('error' in branch) ? branch : undefined;
  const rulings = workOf(snapshot, id)?.ledger?.rulings ?? [];
  const wording = new Set((workOf(snapshot, id)?.ledger?.wordingOnly ?? []).map((w) => w.path));
  const own = addedResearch(snapshot, id);
  const out: GateDraft[] = [];
  const isMap = mapPathOf(mapLayoutOf(snapshot));
  for (const at of placedRounds(rec)) {
    const located = new Set(at.round.findings.flatMap((f) => (f.file === undefined ? [] : [f.file])));
    const fix = fixCommits(id, facts.ranges[at.j - 1] ?? [], isMap).filter((c) => c.sliceBuild !== true);
    const paths = [...new Set(fix.flatMap((c) => c.files))].filter(
      (p) => !ownRecordsOnly(id, [p], isMap) && (readable === undefined || !isExempt(id, readable, p, own)),
    );
    for (const path of paths) {
      if (located.has(path) || wording.has(path) || rulings.some((r) => mentionsPath(r, path))) continue;
      const shas = fix.filter((c) => c.files.includes(path)).map((c) => c.sha.slice(0, 12));
      out.push({
        file: rec.file,
        line: at.round.line,
        reason:
          `${path} changed by the fix of round ${at.p} of cycle ${at.cycle} (${shas.join(', ')}) is the location of no finding of that round; ` +
          `add a Ruling under ## Rulings in the ledger naming ${path} with its reason`,
      });
    }
  }
  return out;
};
