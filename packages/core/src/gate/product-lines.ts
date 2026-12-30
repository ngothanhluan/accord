// The rule for product lines that land after the last review (gate.product-after-review). After the review a ticket may add only the lines the owner accepted, verbatim, and any edit or removal of a line
// needs a review round. The path test `ownRecordsOnly` only says a commit touched product files; this rule reads their content, as the host read it at the commit the ticks and the review were made against
// and at HEAD (`snapshot.productSince`), and fails closed when that fact is missing or the host could not read it. A ticket claimed before the product release keeps the verdicts it always had: a change of
// conventions.md passes and a change of any other product file fails.
import { templates } from '../generated/templates.js';
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, scan } from '../load/sections.js';
import type { ProductSince, RepoSnapshot } from '../model/snapshot.js';
import { CANDIDATES_FILE } from '../product/candidates.js';
import { GLOSSARY_FILE } from '../product/glossary.js';
import { CONVENTIONS_FILE, lineProblem, printable, visibleLines } from '../product/lines.js';
import { proposalAnswers } from '../product/proposed.js';
import type { RecordedProposal } from '../product/proposed.js';
import { BUSINESS_RULES_FILE } from '../product/rules.js';
import { secretProblem } from '../product/secret.js';
import { applyProductActions, parseProductActions } from '../product/write.js';
import type { ProductAction, ProductKind } from '../product/write.js';
import { claimPinBefore, PRODUCT_RULES_FROM } from '../round/pin.js';
import { patternHits } from '../security/match.js';
import { parseSecurityFile, SECURITY_FILE } from '../security/spec.js';
import { isSha, shaEqual } from './done.js';
import type { GateDraft, GateRule } from './rules.js';
import { workOf } from './work.js';

/** The product files this rule judges, by the path the host reads them at. */
export const PRODUCT_FILES = [CONVENTIONS_FILE, BUSINESS_RULES_FILE, GLOSSARY_FILE, CANDIDATES_FILE, SECURITY_FILE] as const;
const FILES = PRODUCT_FILES;

/** What a product file holds before anyone wrote to it: the text `accord init` writes, so a file the recorded commit lacks is judged against it. */
const EMPTY: Readonly<Record<string, string>> = {
  [CONVENTIONS_FILE]: templates['conventions.md'],
  [BUSINESS_RULES_FILE]: templates['business-rules.md'],
  [GLOSSARY_FILE]: templates['glossary.md'],
  [CANDIDATES_FILE]: templates['candidates.md'],
  [SECURITY_FILE]: templates['security.md'],
};

/** At most this many findings name a line of one file; the rest are counted. */
const SHOWN = 5;

const ticketOf = (snapshot: RepoSnapshot, id: string) => (Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined);
const ticketFile = (id: string): string => 'accord/tickets/' + id + '.md';
/** A line as a reason prints it: control characters made spaces, long lines cut, and a line that holds a secret not repeated at all. */
const shown = (line: string): string => {
  if (secretProblem(line) !== undefined) return '(a line that holds a secret)';
  const one = printable(line).trim();
  return one.length > 120 ? one.slice(0, 117) + '...' : one;
};

interface Sides {
  before: string;
  after: string;
}

/** The texts of one file at the two sides, line endings normalised; a file absent at both sides is the text `accord init` writes on both, so an answer of the owner that nobody wrote into it is still seen. */
function sidesOf(entry: Extract<ProductSince, { before: Record<string, string> }>, file: string): Sides {
  const before = Object.hasOwn(entry.before, file) ? entry.before[file] : undefined;
  const after = Object.hasOwn(entry.after, file) ? entry.after[file] : undefined;
  return { before: normaliseText(before ?? EMPTY[file]), after: after === undefined ? (before === undefined ? normaliseText(EMPTY[file]) : '') : normaliseText(after) };
}

interface NumberedLine {
  line: number;
  text: string;
}

/** The non-blank lines of `from` that `against` does not hold, with their 1-based line numbers; a line held twice counts twice. */
function missingFrom(from: string, against: string): NumberedLine[] {
  const have = new Map<string, number>();
  for (const l of against.split('\n')) if (l.trim() !== '') have.set(l.trimEnd(), (have.get(l.trimEnd()) ?? 0) + 1);
  const out: NumberedLine[] = [];
  from.split('\n').forEach((raw, i) => {
    const text = raw.trimEnd();
    if (text.trim() === '') return;
    const left = have.get(text) ?? 0;
    if (left > 0) have.set(text, left - 1);
    else out.push({ line: i + 1, text });
  });
  return out;
}

/** The lines `after` added to `before` and the lines it took away (an edited line is one of each). */
const lineChanges = (s: Sides): { added: NumberedLine[]; removed: NumberedLine[] } => ({ added: missingFrom(s.after, s.before), removed: missingFrom(s.before, s.after) });

/** At most SHOWN drafts of one file and a last one counting the rest. */
function capped(file: string, drafts: GateDraft[]): GateDraft[] {
  if (drafts.length <= SHOWN) return drafts;
  return [...drafts.slice(0, SHOWN), { file, reason: `${drafts.length - SHOWN} more lines of ${file} changed after the review` }];
}

const removedDraft = (file: string, l: NumberedLine): GateDraft => ({
  file,
  line: l.line,
  reason: `line ${l.line} of ${file} was removed or changed after the review ("${shown(l.text)}"); an edit or a removal needs a review round`,
});

/** The secret check and the delivery line check of a line a ticket added; the first fault, or undefined. */
function lineFault(file: string, text: string): string | undefined {
  const secret = secretProblem(text);
  if (secret !== undefined) return `${secret.reason}; take the secret out of the line`;
  const verdict = lineProblem(text, file === SECURITY_FILE ? 2000 : undefined);
  return verdict === undefined ? undefined : `${verdict.reason}; ${verdict.fix}`;
}

/** The yes-answered `Proposed: conventions add:` lines. */
const answeredConventions = (snapshot: RepoSnapshot, id: string): string[] =>
  proposalAnswers(snapshot, id)
    .yes.filter((p) => p.kind === 'conventions')
    .map((p) => p.action.replace(/^add:\s+/, '').trim());

/** The lines of the ledger's `## Conventions` and of the yes-answered `Proposed: conventions add:` lines: what the owner accepted for conventions.md. */
export function acceptedConventions(snapshot: RepoSnapshot, id: string): Set<string> {
  return new Set([...(workOf(snapshot, id)?.ledger?.conventions ?? []).map((l) => l.trim()), ...answeredConventions(snapshot, id)]);
}

/**
 * The accepted lines sorted by whether they may be written into conventions.md, each judged by itself. `total` counts them all; a refused line carries its 1-based number among them and the reason, never its
 * text, which may hold a secret. `ledger` is the ledger's own text: the parsed lines have their comments cut out, so a rule that quotes a comment opener would be written cut short and the lines after an
 * unclosed one would be lost. A line with a comment marker is therefore refused whole.
 */
export function writableConventions(snapshot: RepoSnapshot, id: string, ledger: string | undefined): { total: number; good: string[]; refused: { n: number; reason: string }[] } {
  const { sections, fences } = scan(normaliseText(ledger ?? ''), 0);
  const section = sections.find((s) => headingKey(s.heading) === 'conventions');
  const raw = (section?.lines ?? []).filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close)).map((l) => l.text);
  const { visible, unclosed } = visibleLines(raw);
  // a line that is blank or all comment is no rule; one with an opener that never closes stays, to be named
  const own = raw.filter((_, i) => visible[i].trim() !== '' || unclosed.has(i)).map((l) => l.trim());
  const lines = [...new Set([...own, ...answeredConventions(snapshot, id)])].filter((l) => l !== '');
  const good: string[] = [];
  const refused: { n: number; reason: string }[] = [];
  lines.forEach((line, i) => {
    const marker = line.includes('<!--') || line.includes('-->') ? 'holds an HTML comment marker; take the comment marker out of the line' : undefined;
    const reason = lineFault(CONVENTIONS_FILE, line) ?? marker;
    if (reason === undefined) good.push(line);
    else refused.push({ n: i + 1, reason });
  });
  return { total: lines.length, good, refused };
}

/** conventions.md after the review: only accepted lines are added and no line changes or goes. */
function conventionsDrafts(snapshot: RepoSnapshot, id: string, s: Sides): GateDraft[] {
  const accepted = acceptedConventions(snapshot, id);
  const { added, removed } = lineChanges(s);
  const out: GateDraft[] = removed.map((l) => removedDraft(CONVENTIONS_FILE, l));
  for (const l of added) {
    const fault = lineFault(CONVENTIONS_FILE, l.text);
    if (fault !== undefined) out.push({ file: CONVENTIONS_FILE, line: l.line, reason: `line ${l.line} of ${CONVENTIONS_FILE} added after the review is refused: ${fault}` });
    else if (!accepted.has(l.text.trim())) {
      out.push({
        file: CONVENTIONS_FILE,
        line: l.line,
        reason: `line ${l.line} of ${CONVENTIONS_FILE} ("${shown(l.text)}") was added after the review and the owner did not accept it; put it under ## Conventions in the ledger or answer a Proposed: conventions add: line yes, or take it out`,
      });
    }
  }
  return capped(CONVENTIONS_FILE, out);
}

/** The kind of product writer that owns a file, or undefined for the files it does not write. */
const WRITER_KIND: Readonly<Record<string, ProductKind>> = { [BUSINESS_RULES_FILE]: 'rules', [GLOSSARY_FILE]: 'glossary', [CANDIDATES_FILE]: 'candidates' };

interface Answered {
  /** The actions the writer is asked to run per kind: the yes-answered proposals in the order of the ledger's answers, then, for the rules file, a `not a rule` action for each no. */
  actions: Record<ProductKind, ProductAction[]>;
  /** Answers that cannot be turned into an action, each with the reason. */
  problems: string[];
}

/** The one action a proposal's action line holds, or why not. */
function actionOf(kind: ProductKind, proposal: RecordedProposal): ProductAction | string {
  const parsed = parseProductActions(kind, proposal.action);
  return parsed.ok && parsed.actions.length === 1 ? parsed.actions[0] : `"${shown(proposal.text)}" is no action of the ${kind} writer`;
}

/** What the owner's answers ask the writers to do, read the way the writers read an input file. */
function answeredActions(snapshot: RepoSnapshot, id: string): Answered {
  const answers = proposalAnswers(snapshot, id);
  const actions: Answered['actions'] = { rules: [], glossary: [], candidates: [] };
  const problems: string[] = [];
  const yes = new Set<string>();
  // the ledger's order is the writer's order, so the rule ids come out the same however the answers were typed
  for (const text of workOf(snapshot, id)?.ledger?.product?.yes ?? []) {
    const proposal = answers.yes.find((p) => p.text === text.trim());
    if (proposal === undefined || yes.has(proposal.text) || !(proposal.kind in actions)) continue;
    yes.add(proposal.text);
    const kind = proposal.kind as ProductKind;
    const action = actionOf(kind, proposal);
    if (typeof action === 'string') problems.push(action);
    else actions[kind].push(action);
  }
  // a no to a rule or a glossary term is kept where the next proposer reads it: as a Rejected line of the rules file, with the owner's reason
  for (const no of answers.no) {
    if (no.kind !== 'rules' && no.kind !== 'glossary') continue;
    const action = actionOf(no.kind, no);
    if (typeof action === 'string') problems.push(action);
    else if (action.type === 'add' || action.type === 'change') {
      if (no.reason === '') problems.push(`the no to "${shown(no.text)}" gives no reason; write it as "no: <line> - <reason>" so the Rejected line can be written`);
      else actions.rules.push({ type: 'not-a-rule', line: action.line, text: action.body, reason: no.reason });
    }
  }
  return { actions, problems };
}

/** Where two texts first differ, by line: 1-based, with each side's line (undefined past the end of that side). */
function firstDifference(expected: string, found: string): { line: number; expected?: string; found?: string } | undefined {
  const e = expected.split('\n');
  const f = found.split('\n');
  for (let i = 0; i < Math.max(e.length, f.length); i++) if (e[i] !== f[i]) return { line: i + 1, expected: e[i], found: f[i] };
  return undefined;
}

/** Rules, glossary and candidates after the review: the file at HEAD is the file at the recorded commit with the owner's answers written by the writer, and nothing else. */
function answeredDrafts(snapshot: RepoSnapshot, id: string, file: string, s: Sides): GateDraft[] {
  const kind = WRITER_KIND[file];
  const out: GateDraft[] = [];
  for (const l of lineChanges(s).added) {
    const fault = lineFault(file, l.text);
    if (fault !== undefined) out.push({ file, line: l.line, reason: `line ${l.line} of ${file} added after the review is refused: ${fault}` });
  }
  const { actions, problems } = answeredActions(snapshot, id);
  const ledger = workOf(snapshot, id)?.ledger?.file ?? ticketFile(id);
  for (const reason of problems) out.push({ file: ledger, reason: `an answer of the ledger cannot be written: ${reason}` });
  let expected = s.before;
  if (actions[kind].length > 0) {
    const applied = applyProductActions(kind, s.before, actions[kind], { ticket: id });
    if (!applied.ok) {
      out.push({ file, reason: `the owner's answers cannot be written into ${file}: ${applied.reason}` });
      return capped(file, out);
    }
    expected = normaliseText(applied.text);
  }
  const diff = firstDifference(expected, s.after);
  if (diff === undefined) return capped(file, out);
  const before = new Set(s.before.split('\n').map((l) => l.trimEnd()));
  const hasExpected = diff.expected !== undefined && s.after.split('\n').some((l) => l.trimEnd() === diff.expected?.trimEnd());
  const hasFound = diff.found !== undefined && expected.split('\n').some((l) => l.trimEnd() === diff.found?.trimEnd());
  const wasThere = diff.expected !== undefined && before.has(diff.expected.trimEnd());
  const why =
    diff.expected !== undefined && !hasExpected
      ? wasThere
        ? `the line "${shown(diff.expected)}" was edited or removed after the review; an edit needs a review round`
        : `the owner's answers make the line "${shown(diff.expected)}" and it is not written${diff.expected.startsWith('- Rejected: not a rule') ? ' (a no is written with a "not a rule:" action)' : ''}`
      : diff.found !== undefined && !hasFound
        ? `the line "${shown(diff.found)}" is not one the owner accepted`
        : 'the lines are not in the order the writer writes them';
  out.push({
    file,
    line: diff.line,
    reason: `line ${diff.line} of ${file} differs from what the owner's answers make: ${why}; write the answers with accord ${kind} write --ticket ${id}, any other change needs a review round`,
  });
  return capped(file, out);
}

/** The lines of the yes-answered `Proposed: security add:` proposals: what the owner accepted for security.md. */
function acceptedSecurity(snapshot: RepoSnapshot, id: string): Set<string> {
  const accepted = new Set<string>();
  for (const p of proposalAnswers(snapshot, id).yes) if (p.kind === 'security') accepted.add(p.action.replace(/^add:\s+/, '').trim());
  return accepted;
}

/** What a pattern attempt looks like, so that a pattern that does not read is reported as one and not taken for a checklist line. */
const PATTERN_ATTEMPT = /^- [^:\s]+: (?:path|line) /;

/** Why an accepted security.md line may not be added: it does not read, or it is a pattern that matches nothing the ticket changed; undefined when it may. */
function securityLineProblem(text: string, entry: Extract<ProductSince, { before: Record<string, string> }>): string | undefined {
  const asPattern = parseSecurityFile('## Patterns\n\n' + text + '\n');
  if (asPattern.patterns.length === 1 && asPattern.problems.length === 0) {
    const pattern = asPattern.patterns[0];
    if (entry.added === undefined && entry.paths === undefined) return `the host could not read what the ticket changed, so the pattern "${pattern.id}" cannot be tried on it`;
    return patternHits(pattern, entry.added ?? [], entry.paths ?? []) ? undefined : `the pattern "${pattern.id}" matches no line the ticket added and no path it changed, so it would guard nothing`;
  }
  if (PATTERN_ATTEMPT.test(text)) return `the pattern does not read: ${asPattern.problems[0]?.reason ?? 'not a pattern'}`;
  const asCheck = parseSecurityFile('## Checklist\n\n' + text + '\n');
  if (asCheck.checklist.length === 1 && asCheck.problems.length === 0) return undefined;
  return `the line does not read: ${asCheck.problems[0]?.reason ?? asPattern.problems[0]?.reason ?? 'not a pattern or a check'}`;
}

/**
 * security.md after the review only gains lines: each is a yes-answered `Proposed: security add:` line that reads, and a pattern among them matches a line the ticket added or a path it changed. A change or a
 * removal of a line, a `Removed:` line and every other added line need a review round, because the file is the trigger list the review of every later ticket runs on.
 */
function securityDrafts(snapshot: RepoSnapshot, id: string, entry: Extract<ProductSince, { before: Record<string, string> }>, s: Sides): GateDraft[] {
  const accepted = acceptedSecurity(snapshot, id);
  const { added, removed } = lineChanges(s);
  const out: GateDraft[] = removed.map((l) => removedDraft(SECURITY_FILE, l));
  const refused = (l: NumberedLine, why: string): GateDraft => ({ file: SECURITY_FILE, line: l.line, reason: `line ${l.line} of ${SECURITY_FILE} ("${shown(l.text)}") was added after the review and is refused: ${why}` });
  for (const l of added) {
    const fault = lineFault(SECURITY_FILE, l.text);
    if (fault !== undefined) out.push(refused(l, fault));
    else if (/^- Removed:/.test(l.text.trim())) out.push(refused(l, 'a removal loosens the trigger list, so it needs a review round'));
    else if (!accepted.has(l.text.trim())) out.push(refused(l, 'the owner did not accept it; answer a Proposed: security add: line yes, or take it out'));
    else {
      const problem = securityLineProblem(l.text.trim(), entry);
      if (problem !== undefined) out.push(refused(l, problem));
    }
  }
  return capped(SECURITY_FILE, out);
}

/** A file no accepted line may reach yet: any difference between the two sides is a change after the review. */
function unchangedDrafts(file: string, s: Sides): GateDraft[] {
  if (s.before === s.after) return [];
  const { added, removed } = lineChanges(s);
  const first = removed[0] ?? added[0];
  const where = first === undefined ? '' : ` (line ${first.line}: "${shown(first.text)}")`;
  return [{ file, ...(first === undefined ? {} : { line: first.line }), reason: `${file} changed after the review${where}; a change after the review needs a review round` }];
}

/** An answer of the ledger that names no proposal of the review or the verification: it would never be written, so the owner is told. */
function unmatchedDrafts(snapshot: RepoSnapshot, id: string): GateDraft[] {
  const file = workOf(snapshot, id)?.ledger?.file ?? ticketFile(id);
  return proposalAnswers(snapshot, id).unmatched.map((text) => ({ file, reason: `the ledger answers "${shown(text)}", which no Proposed: line of the review or the verification holds; copy the proposed line whole after yes: or no:` }));
}

/** The drafts of one commit the ticks or review were made against. */
function judge(snapshot: RepoSnapshot, id: string, entry: Extract<ProductSince, { before: Record<string, string> }>, pinned: boolean): GateDraft[] {
  const out: GateDraft[] = [];
  for (const file of FILES) {
    const sides = sidesOf(entry, file);
    if (file === CONVENTIONS_FILE) {
      if (pinned && sides.before !== sides.after) out.push(...conventionsDrafts(snapshot, id, sides));
    } else if (pinned && file === SECURITY_FILE) {
      if (sides.before !== sides.after) out.push(...securityDrafts(snapshot, id, entry, sides));
    } else if (pinned && WRITER_KIND[file] !== undefined) out.push(...answeredDrafts(snapshot, id, file, sides));
    else out.push(...unchangedDrafts(file, sides));
  }
  return out;
}

/** The recorded commits of a lane M ticket, the ones its ticks and its review were made against, lower case and without a repeat. */
function recordedOf(snapshot: RepoSnapshot, id: string): string[] {
  const verification = Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id] : undefined;
  const found = [ticketOf(snapshot, id)?.frontmatter?.verified_commit, verification?.frontmatter?.commit];
  return [...new Set(found.filter((c): c is string => c !== undefined && isSha(c)).map((c) => c.toLowerCase()))];
}

/** The paths changed after a recorded commit, as the host listed them (the commits after a lane S review, or the diff from a lane M recorded commit); undefined when the host listed none. */
function changedPaths(snapshot: RepoSnapshot, id: string, recorded: string | undefined): string[] | undefined {
  const since = snapshot.recordsSince !== undefined && recorded !== undefined && Object.hasOwn(snapshot.recordsSince, recorded) ? snapshot.recordsSince[recorded] : undefined;
  const afterVerify = snapshot.afterVerify !== undefined && Object.hasOwn(snapshot.afterVerify, id) ? snapshot.afterVerify[id] : undefined;
  if (since === undefined && afterVerify === undefined) return undefined;
  if (afterVerify?.some((c) => c.files === undefined) === true) return undefined; // a commit whose files git could not show
  return [...(since ?? []), ...(afterVerify ?? []).flatMap((c) => c.files ?? [])];
}

const isProductPath = (p: string): boolean => (FILES as readonly string[]).includes(p);

/** What the host's path lists alone say when it loaded no content: the verdicts of a ticket claimed before the product release, or the failure to check a newer one. */
function byPaths(snapshot: RepoSnapshot, id: string, recorded: string | undefined, pinned: boolean, what: string): GateDraft[] {
  const paths = changedPaths(snapshot, id, recorded);
  const key = recorded === undefined ? '' : ` (commit ${recorded.slice(0, 7)})`;
  if (pinned) {
    if (paths !== undefined && !paths.some(isProductPath)) return [];
    return [{ file: ticketFile(id), reason: `${what}, so a product line written after the review cannot be checked${key}` }];
  }
  // before the product release: conventions.md may change after the review, no other product file may; without a path list the commit rules already refuse
  return [...new Set((paths ?? []).filter((p) => isProductPath(p) && p !== CONVENTIONS_FILE))].map((file) => ({ file, reason: `${file} changed after the review${key}; a change after the review needs a review round` }));
}

/**
 * gate.product-after-review: a product line written after the last review is exactly what the owner accepted. The host reads each product file at every commit the ticks and the review were made against
 * (lane S: at the commit of the last review round) and at HEAD. A ticket claimed before the product release keeps its old verdicts (conventions.md may change, any other product file may not); a
 * missing or unreadable fact fails closed.
 */
export const productAfterReview: GateRule['check'] = (snapshot, id) => {
  const ticket = ticketOf(snapshot, id);
  const host = snapshot.git?.commit;
  if (ticket === undefined || host === undefined || !isSha(host)) return [];
  const pinned = !claimPinBefore(snapshot, id, PRODUCT_RULES_FROM);
  const facts = snapshot.productSince;
  const factOf = (key: string): ProductSince | undefined => (facts !== undefined && Object.hasOwn(facts, key) ? facts[key] : undefined);
  const laneS = ticket.frontmatter?.lane === 'S';
  // the commits to judge: a lane M ticket's recorded commits, a lane S ticket's one entry (the host keys it by the commit of the last review round)
  const keys = laneS ? Object.keys(facts ?? {}) : recordedOf(snapshot, id);
  const out: GateDraft[] = pinned ? unmatchedDrafts(snapshot, id) : [];
  if (laneS && keys.length === 0) out.push(...byPaths(snapshot, id, undefined, pinned, 'the host loaded no product files for the commit of the last review round'));
  for (const key of keys) {
    const entry = factOf(key);
    if (entry === undefined) {
      // a recorded commit that is HEAD has nothing after it, and the host need not read it
      if (!laneS && shaEqual(key, host)) continue;
      out.push(...byPaths(snapshot, id, key, pinned, 'the host loaded no product files for this commit'));
    }
    else if ('error' in entry) out.push({ file: ticketFile(id), reason: `the host could not read the product files at commit ${key.slice(0, 7)} (${shown(entry.error)}), so a product line written after the review cannot be checked` });
    else out.push(...judge(snapshot, id, entry, pinned));
  }
  const seen = new Set<string>();
  return out.filter((d) => {
    const k = JSON.stringify([d.file, d.line ?? '', d.reason]);
    return seen.has(k) ? false : (seen.add(k), true);
  });
};
