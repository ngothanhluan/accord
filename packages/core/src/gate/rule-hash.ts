// A business rule a ticket was built to may change on the default branch while the ticket is in flight. A review round records the hash of every rule its package delivered (a `Delivered:` line); this module
// compares those hashes with the rule text the host read at HEAD, at the revision a pull request merges into and, for a ticket with no review record, at the claim commit. A rule the ticket names (its file, its
// plan or a finding resting on it) that no longer reads as it did is an error, and a changed rule it does not name is a notice. After the ticket is done on the default branch the same comparison is a line of
// `accord status` and a warning of the repository report, never a gate error. Pure: the host supplies every text; nothing is opened or resolved here.
import type { GateDraft, GateRule } from './rules.js';
import { sliceTags } from './done.js';
import { laneTicket, workOf } from './work.js';
import type { RecordedRound, RepoSnapshot, RoundRecord } from '../model/snapshot.js';
import { printable } from '../product/lines.js';
import { checkProposed } from '../product/proposed.js';
import { BUSINESS_RULES_FILE, RULE_ID, ruleLineHash, ruleLines } from '../product/rules.js';
import { parseProductActions } from '../product/write.js';
import { claimPinBefore, PRODUCT_RULES_FROM } from '../round/pin.js';
import { isDone } from '../status/stage.js';

/** At most this many ids are listed in one reason; the rest are counted. */
const LISTED = 5;

const file = (id: string): string => 'accord/tickets/' + id + '.md';
const roundsOf = (rec: RoundRecord | undefined): RecordedRound[] => rec?.cycles.flatMap((c) => c.rounds) ?? [];

/**
 * The hash each rule id was last delivered at, from the ticket's own records: the review rounds, then the plan rounds, then the approach rounds, the newest round of each first, so a later round that
 * delivered the rule again (a scoped review after the rule changed) replaces the hash an earlier one recorded.
 */
function recordedHashes(snapshot: RepoSnapshot, id: string): Map<string, string> {
  const work = workOf(snapshot, id);
  const out = new Map<string, string>();
  for (const rec of [work?.rounds, work?.planRounds, work?.approachRounds]) {
    for (const round of roundsOf(rec).reverse()) for (const d of round.delivered ?? []) if (!out.has(d.id)) out.set(d.id, d.hash);
  }
  return out;
}

/** Every id a rule file text holds, as a live rule line or as a tombstone. */
const idsOf = (text: string | undefined): string[] => (text === undefined ? [] : ruleLines(text).flatMap((l) => (l.id === undefined ? [] : [l.id])));

/** The live rule lines of a text by id, as the hash of each, and the ids of its tombstones with what retired each. */
function readText(text: string): { live: Map<string, string>; retired: Map<string, string | undefined> } {
  const live = new Map<string, string>();
  const retired = new Map<string, string | undefined>();
  for (const l of ruleLines(text)) {
    if (l.id === undefined) continue;
    if (l.section === 'live' && l.kind === 'rule') live.set(l.id, ruleLineHash(l));
    else if (l.kind === 'tombstone') retired.set(l.id, l.retiredBy);
  }
  return { live, retired };
}

/** What the ticket's own writer actions make of a rule: the hash of the line a `change` writes, or null for a `retire`. */
type Own = string | null;

/**
 * The rules the ticket itself changed or retired through the product writer: the yes-answered `Proposed: rules change <id>:` and `retire <id>:` lines of its ledger, read the way the writer reads them. The
 * line a change makes, or the tombstone `retired by <this ticket>` a retire makes, is what the owner accepted, so it is no change under the review; any other text of that rule still is. The last answer
 * for an id wins, as it does when the writer applies them in order.
 */
function ownChanges(snapshot: RepoSnapshot, id: string): Map<string, Own> {
  const out = new Map<string, Own>();
  const answers = workOf(snapshot, id)?.ledger?.product;
  // a line answered both ways is a no, as every other reading of the ledger takes it; a no may carry a reason after ` — `
  const refused = (line: string): boolean =>
    (answers?.no ?? []).some((n) => {
      const raw = n.reason === '' ? n.line : `${n.line} — ${n.reason}`;
      return raw === line || raw.startsWith(`${line} — `);
    });
  for (const yes of answers?.yes ?? []) {
    if (refused(yes.trim())) continue;
    const read = checkProposed(yes.trim());
    if (!read.ok || read.proposal.kind !== 'rules') continue;
    const parsed = parseProductActions('rules', read.proposal.action);
    if (!parsed.ok || parsed.actions.length !== 1) continue;
    const action = parsed.actions[0];
    if (action.type === 'retire') out.set(action.key, null);
    else if (action.type === 'change') {
      const written = ruleLines(`- ${action.key} ${action.body}`)[0];
      if (written?.kind === 'rule' && written.id === action.key) out.set(action.key, ruleLineHash(written));
    }
  }
  return out;
}

/** An id is a token of its own: not inside a longer run of id characters, and not followed by a dot that goes on into more of one. */
const TOKEN = /(?<![A-Za-z0-9._-])((?:[0-9]{8}-[A-Z]{2,4}|[A-Za-z0-9][A-Za-z0-9._-]{0,99})\.r[1-9][0-9]{0,8})(?![A-Za-z0-9_-]|\.[A-Za-z0-9])/gu;

/** The text a ticket names rules in: its own file's sections and its plan (preamble, task and slice lines). */
function namingText(snapshot: RepoSnapshot, id: string): string {
  const ticket = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
  const plan = workOf(snapshot, id)?.plan;
  return [
    ...(ticket?.sections.flatMap((s) => [s.heading, ...s.lines.map((l) => l.text)]) ?? []),
    plan?.preamble ?? '',
    ...(plan?.tasks.flatMap((t) => [t.title, ...t.lines.map((l) => l.text)]) ?? []),
    ...(plan?.slices?.map((s) => s.title) ?? []),
  ].join('\n');
}

/** The rule ids of every finding that rests on `rule <id>`, in any record. */
function groundIds(snapshot: RepoSnapshot, id: string): string[] {
  const work = workOf(snapshot, id);
  return [work?.rounds, work?.planRounds, work?.approachRounds].flatMap((rec) =>
    roundsOf(rec).flatMap((r) => r.findings.flatMap((f) => [f.restsOn, ...(f.restsOnAlso ?? [])].flatMap((g) => (g?.kind === 'rule' && RULE_ID.test(g.ref) ? [g.ref] : [])))),
  );
}

/** The business rules text a snapshot holds (the host's HEAD read when it supplied one for the ticket, else the working tree's). */
function currentText(snapshot: RepoSnapshot, id: string): string | undefined {
  const fact = Object.hasOwn(snapshot.ruleTexts ?? {}, id) ? snapshot.ruleTexts?.[id] : undefined;
  if (fact !== undefined && !('error' in fact) && fact.head !== undefined) return fact.head;
  return Object.hasOwn(snapshot.files, BUSINESS_RULES_FILE) ? snapshot.files[BUSINESS_RULES_FILE] : undefined;
}

/**
 * The rule ids a ticket names: a token of its file, of its plan or of a finding resting on `rule <id>` that is a rule id the rules at HEAD hold (live or retired) or a review of the ticket delivered.
 * A string that merely looks like an id (a file name ending `.r1`) is no rule and is left out. Sorted, each once.
 */
export function citedRuleIds(snapshot: RepoSnapshot, id: string): string[] {
  const known = new Set<string>([...recordedHashes(snapshot, id).keys(), ...idsOf(currentText(snapshot, id))]);
  const named = new Set<string>(groundIds(snapshot, id));
  for (const m of namingText(snapshot, id).matchAll(TOKEN)) if (known.has(m[1])) named.add(m[1]);
  return [...named].sort();
}

type How = 'changed' | 'retired' | 'gone';
interface Change {
  id: string;
  where: 'HEAD' | 'the base of the pull request';
  how: How;
}
interface Judgement {
  named: Change[];
  unnamed: Change[];
  /** Set when the host could not read the rules: nothing could be compared. */
  unreadable?: string;
}

/**
 * How `now` reads the rule recorded as `hash`: unchanged (undefined), changed, retired (a tombstone) or gone. Only HEAD calls an id the file never held gone: the base may not hold a rule the branch itself
 * added. The line the ticket's own `change` writes, and the tombstone its own `retire` writes (`mine` and `ticket`, from `ownChanges`), read as unchanged.
 */
function howChanged(now: ReturnType<typeof readText>, rid: string, hash: string, atHead: boolean, mine?: { own: Map<string, Own>; ticket: string }): How | undefined {
  const own = mine?.own.get(rid);
  const current = now.live.get(rid);
  if (current !== undefined) return current === hash || current === own ? undefined : 'changed';
  if (now.retired.has(rid)) return own === null && now.retired.get(rid) === mine?.ticket ? undefined : 'retired';
  return atHead ? 'gone' : undefined;
}

/**
 * What changed under a ticket since its rules were recorded. The recorded text is the `Delivered:` hashes of the ticket's records; a ticket with none (its review is off) is held to the rules at its claim
 * commit. Each recorded id is compared at HEAD and, when the host read it, at the base, and reported once, at the first place it differs. Undefined when the rule does not apply: the ticket has no lane, was
 * claimed before the product release, or the host supplied no rule texts.
 */
function judgement(snapshot: RepoSnapshot, id: string): Judgement | undefined {
  if (laneTicket(snapshot, id) === undefined || claimPinBefore(snapshot, id, PRODUCT_RULES_FROM)) return undefined;
  const fact = Object.hasOwn(snapshot.ruleTexts ?? {}, id) ? snapshot.ruleTexts?.[id] : undefined;
  if (fact === undefined) return undefined;
  let recorded = recordedHashes(snapshot, id);
  if ('error' in fact) return recorded.size === 0 ? undefined : { named: [], unnamed: [], unreadable: fact.error };
  if (recorded.size === 0 && fact.claim !== undefined) recorded = new Map([...readText(fact.claim).live]);
  if (recorded.size === 0) return undefined;
  const named = new Set(citedRuleIds(snapshot, id));
  const mine = { own: ownChanges(snapshot, id), ticket: id };
  const places = [
    ['HEAD', fact.head],
    ['the base of the pull request', fact.base],
  ] as const;
  const out: Judgement = { named: [], unnamed: [] };
  const read = places.map(([where, text]) => [where, text === undefined ? undefined : readText(text)] as const);
  for (const [rid, hash] of [...recorded].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    for (const [where, now] of read) {
      if (now === undefined) continue;
      const how = howChanged(now, rid, hash, where === 'HEAD', mine);
      if (how === undefined) continue;
      (named.has(rid) ? out.named : out.unnamed).push({ id: rid, where, how });
      break;
    }
  }
  return out;
}

const HOW: Record<How, string> = { changed: 'no longer reads as the review recorded it', retired: 'is retired', gone: 'is gone' };
const FIX = 'run a scoped review round of the ticket against the changed rule (it counts inside the review budget of 3); the round records the new hash';
const SHORT = 'the last slice fails on it';

function named(snapshot: RepoSnapshot, id: string, tail: string): GateDraft[] {
  const j = judgement(snapshot, id);
  if (j === undefined) return [];
  if (j.unreadable !== undefined) return [{ file: file(id), reason: `the host could not read the business rules (${printable(j.unreadable).slice(0, 120)}), so a rule the ticket names cannot be compared with its review - ${tail}` }];
  return j.named.map((c) => ({ file: file(id), reason: `rule ${c.id} ${HOW[c.how]} at ${c.where}, and the ticket names it, so the review judged other text - ${tail}` }));
}

/**
 * gate.product-rule-changed: a rule the ticket names whose hash at HEAD (or at the base, under `gate done --base`) is not the one its review recorded, or that was retired or is gone, is an error whose fix is a
 * scoped review round. A slice below the last only warns (gate.product-rule-notice), as does a changed rule the ticket does not name. A ticket claimed before the product release is not judged.
 */
export const productRuleChanged: GateRule['check'] = (snapshot, id) => (sliceTags(snapshot, id) === undefined ? named(snapshot, id, `fix: ${FIX}`) : []);

/** The ids of `changes` as one list: the first few, then how many more. */
const listed = (changes: readonly Change[]): string => {
  const ids = [...new Set(changes.map((c) => c.id))];
  return ids.slice(0, LISTED).join(', ') + (ids.length > LISTED ? ` and ${ids.length - LISTED} more` : '');
};

/**
 * gate.product-rule-notice: the warnings of the same comparison. On a slice below the last the rules the ticket names are reported here instead of as errors, and the last slice carries the error; rules the review
 * delivered that changed and that the ticket does not name are one notice listing them.
 */
export const productRuleNotice: GateRule['check'] = (snapshot, id) => {
  const j = judgement(snapshot, id);
  if (j === undefined) return [];
  const slice = sliceTags(snapshot, id) !== undefined;
  const out: GateDraft[] = slice ? named(snapshot, id, `this slice is below the last, so it only warns; ${SHORT}`) : [];
  if (j.unnamed.length > 0) {
    out.push({ file: file(id), reason: `${j.unnamed.length} rule${j.unnamed.length === 1 ? '' : 's'} the review delivered changed since and the ticket does not name ${j.unnamed.length === 1 ? 'it' : 'them'}: ${listed(j.unnamed)}; nothing blocks` });
  }
  return out;
};

/**
 * The tickets done on the default branch (`snapshot` is that branch's snapshot) that name a rule whose line in `rulesText`, the default branch's business rules, is not the one their review recorded, or whose
 * rule is retired or gone. A done ticket that is archived or dropped, and one whose records hold no `Delivered:` line, is left out. Sorted by ticket, then rule.
 */
export function afterMergeMismatches(snapshot: RepoSnapshot, rulesText: string | undefined): { id: string; rule: string }[] {
  const now = readText(rulesText ?? '');
  const out: { id: string; rule: string }[] = [];
  for (const id of Object.keys(snapshot.tickets).sort()) {
    const status = snapshot.tickets[id].frontmatter?.status;
    if (status === 'archived' || status === 'dropped') continue;
    const recorded = recordedHashes(snapshot, id);
    if (recorded.size === 0 || !isDone(snapshot, id)) continue;
    const own = ownChanges(snapshot, id);
    for (const rid of citedRuleIds(snapshot, id)) {
      const hash = recorded.get(rid);
      if (hash !== undefined && howChanged(now, rid, hash, true, { own, ticket: id }) !== undefined) out.push({ id, rule: rid });
    }
  }
  return out;
}
