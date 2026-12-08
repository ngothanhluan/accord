// The rule for product lines that land after the last review (gate.product-after-review). After the review a ticket may add only the lines the owner accepted, verbatim, and any edit or removal of a line
// needs a review round. The path test `ownRecordsOnly` only says a commit touched product files; this rule reads their content, as the host read it at the commit the ticks and the review were made against
// and at HEAD (`snapshot.productSince`), and fails closed when that fact is missing or the host could not read it. A ticket claimed before the product release keeps the verdicts it always had: a change of
// conventions.md passes and a change of any other product file fails.
import { templates } from '../generated/templates.js';
import { normaliseText } from '../load/frontmatter.js';
import type { ProductSince, RepoSnapshot } from '../model/snapshot.js';
import { CANDIDATES_FILE } from '../product/candidates.js';
import { GLOSSARY_FILE } from '../product/glossary.js';
import { CONVENTIONS_FILE, lineProblem, printable } from '../product/lines.js';
import { proposalAnswers } from '../product/proposed.js';
import { BUSINESS_RULES_FILE } from '../product/rules.js';
import { secretProblem } from '../product/secret.js';
import { claimPinBefore, PRODUCT_RULES_FROM } from '../round/pin.js';
import { SECURITY_FILE } from '../security/spec.js';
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
const shown = (line: string): string => {
  const one = printable(line).trim();
  return one.length > 120 ? one.slice(0, 117) + '...' : one;
};

interface Sides {
  before: string;
  after: string;
}

/** The texts of one file at the two sides, line endings normalised; undefined when the file is absent at both, which is no change. */
function sidesOf(entry: Extract<ProductSince, { before: Record<string, string> }>, file: string): Sides | undefined {
  const before = Object.hasOwn(entry.before, file) ? entry.before[file] : undefined;
  const after = Object.hasOwn(entry.after, file) ? entry.after[file] : undefined;
  if (before === undefined && after === undefined) return undefined;
  return { before: normaliseText(before ?? EMPTY[file]), after: after === undefined ? '' : normaliseText(after) };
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

/** The lines of the ledger's `## Conventions` and of the yes-answered `Proposed: conventions add:` lines: what the owner accepted for conventions.md. */
function acceptedConventions(snapshot: RepoSnapshot, id: string): Set<string> {
  const accepted = new Set<string>((workOf(snapshot, id)?.ledger?.conventions ?? []).map((l) => l.trim()));
  for (const p of proposalAnswers(snapshot, id).yes) if (p.kind === 'conventions') accepted.add(p.action.replace(/^add:\s+/, '').trim());
  return accepted;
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

/** A file no accepted line may reach yet: any difference between the two sides is a change after the review. */
function unchangedDrafts(file: string, s: Sides): GateDraft[] {
  if (s.before === s.after) return [];
  const { added, removed } = lineChanges(s);
  const first = removed[0] ?? added[0];
  const where = first === undefined ? '' : ` (line ${first.line}: "${shown(first.text)}")`;
  return [{ file, ...(first === undefined ? {} : { line: first.line }), reason: `${file} changed after the review${where}; a change after the review needs a review round` }];
}

/** The drafts of one commit the ticks or review were made against. */
function judge(snapshot: RepoSnapshot, id: string, entry: Extract<ProductSince, { before: Record<string, string> }>, pinned: boolean): GateDraft[] {
  const out: GateDraft[] = [];
  for (const file of FILES) {
    const sides = sidesOf(entry, file);
    if (sides === undefined) continue;
    if (file === CONVENTIONS_FILE) {
      if (pinned && sides.before !== sides.after) out.push(...conventionsDrafts(snapshot, id, sides));
    } else out.push(...unchangedDrafts(file, sides));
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
  // the commits to judge: a lane M ticket's recorded commits that are not HEAD, a lane S ticket's one entry (the host keys it by the commit of the last review round)
  const keys = laneS ? Object.keys(facts ?? {}) : recordedOf(snapshot, id).filter((c) => !shaEqual(c, host));
  const out: GateDraft[] = [];
  if (laneS && keys.length === 0) out.push(...byPaths(snapshot, id, undefined, pinned, 'the host loaded no product files for the commit of the last review round'));
  for (const key of keys) {
    const entry = factOf(key);
    if (entry === undefined) out.push(...byPaths(snapshot, id, key, pinned, 'the host loaded no product files for this commit'));
    else if ('error' in entry) out.push({ file: ticketFile(id), reason: `the host could not read the product files at commit ${key.slice(0, 7)} (${shown(entry.error)}), so a product line written after the review cannot be checked` });
    else out.push(...judge(snapshot, id, entry, pinned));
  }
  const seen = new Set<string>();
  return out.filter((d) => {
    const k = `${d.file} ${d.line ?? ''} ${d.reason}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
};
