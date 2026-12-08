// The one grammar of a proposal: a reviewer or the verifier suggests a line for a product file in one line, `Proposed: <kind> <action line>`, where the action line is the one the product writer reads
// (`add: <line>`, `change <id>: <line>`, `retire <id>: <reason>`). A proposal is checked where it is recorded and again where it is read: it passes the delivery line check, holds no secret,
// and is an action its kind takes. The owner's answer is the same line after `yes:` or `no:` in the ledger's `## Product` section, so the writer's own text is the record and nothing has to match
// it a second time. Pure: no I/O and no `node:` import.
import type { Proposal, ProposalKind, RepoSnapshot, TicketWork } from '../model/snapshot.js';
import { lineProblem } from './lines.js';
import { SECRET_FIX, secretProblem } from './secret.js';
import { applyProductActions, parseProductActions } from './write.js';
import type { ProductAction, ProductKind } from './write.js';

export const PRODUCT_KINDS: readonly ProposalKind[] = ['rules', 'glossary', 'candidates', 'conventions', 'security'];

/** A proposal line: the word, a kind, then the action line. Groups: the kind, the action. */
export const PROPOSED_LINE = /^Proposed:[ \t]+(\S+)[ \t]+(\S.*)$/u;
/** Any line that opens as a proposal, well formed or not. */
export const PROPOSED_PREFIX = /^Proposed:/;

/** What a proposal may do: the kinds of the writer take add, change and retire; conventions and security take add. */
const PROPOSAL_ACTIONS: readonly ProductAction['type'][] = ['add', 'change', 'retire'];
const SHAPE = 'Proposed: <rules|glossary|candidates|conventions|security> add: <line>, change <id>: <line> or retire <id>: <reason>';
const KINDS_TEXT = PRODUCT_KINDS.join(', ');
const EVIDENCE = /— evidence: (.*?) — seen:/u;
const EVIDENCE_PATH = /^[A-Za-z0-9._/-]+(?:#[A-Za-z0-9_$.:-]+)?$/;

export interface ParsedProposal {
  kind: ProposalKind;
  /** The action line as written, `add: ...`, `change <id>: ...` or `retire <id>: ...`. */
  action: string;
  /** The whole line, `Proposed: <kind> <action line>`, with its list marker and end spaces gone. */
  text: string;
}
export type ProposedResult = { ok: true; proposal: ParsedProposal } | { ok: false; reason: string };

const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** Why a body may not be written in a product file: the delivery line check, an HTML comment marker. */
function bodyProblem(body: string): string | undefined {
  const verdict = lineProblem(body);
  if (verdict !== undefined) return `${verdict.reason} - fix: ${verdict.fix}`;
  if (body.includes('<!--') || body.includes('-->')) return 'holds an HTML comment marker - fix: take the comment marker out of the line';
  return undefined;
}

/** The body, the kind's own grammar applied to it as an `add` on an empty file: what the writer would later refuse, a proposal refuses now. */
function grammarProblem(kind: ProductKind, body: string): string | undefined {
  const applied = applyProductActions(kind, '', [{ type: 'add', line: 1, body }], { ticket: 'CHECK-1' });
  return applied.ok ? undefined : applied.reason;
}

/**
 * The proposal a line holds, or why it is refused: the shape `Proposed: <kind> <action line>`, a kind of the list, the line check of the delivery rules on the whole line and on the text
 * it would write, and an action the kind takes (`add`, `change` and `retire` for rules and glossary, `add` for candidates, conventions and security). A candidates line names its evidence as a path and an
 * optional symbol and nothing else. The secret check is `secretProblem`, run by the caller beside this one.
 */
export function parseProposed(line: string): ProposedResult {
  const text = line.trim();
  const m = PROPOSED_LINE.exec(text);
  if (m === null) return refuse(`a proposal reads ${SHAPE}`);
  const kind = m[1] as ProposalKind;
  if (!PRODUCT_KINDS.includes(kind)) return refuse(`"${m[1]}" is no kind of proposal - fix: name one of ${KINDS_TEXT}`);
  const whole = lineProblem(text, 4000);
  if (whole !== undefined) return refuse(`${whole.reason} - fix: ${whole.fix}`);
  const action = m[2].trimEnd();
  if (kind === 'conventions' || kind === 'security') {
    const add = /^add: (\S.*)$/u.exec(action);
    if (add === null) return refuse(`a ${kind} proposal takes add: only - fix: write Proposed: ${kind} add: <line>`);
    const fault = bodyProblem(add[1]);
    return fault === undefined ? { ok: true, proposal: { kind, action, text } } : refuse(fault);
  }
  const parsed = parseProductActions(kind, action);
  if (!parsed.ok) return refuse(parsed.reason);
  if (parsed.actions.length !== 1) return refuse(`a proposal holds one action - fix: write ${SHAPE}`);
  const one = parsed.actions[0];
  if (!PROPOSAL_ACTIONS.includes(one.type)) return refuse(`a proposal is add:, change <id>: or retire <id>: - fix: write ${SHAPE}`);
  const body = one.type === 'add' || one.type === 'change' ? one.body : one.type === 'retire' ? one.reason : '';
  const fault = bodyProblem(body);
  if (fault !== undefined) return refuse(fault);
  if (kind === 'candidates') {
    const evidence = EVIDENCE.exec(body)?.[1];
    if (evidence !== undefined && !EVIDENCE_PATH.test(evidence)) return refuse(`the evidence is not a path and an optional symbol - fix: ${SECRET_FIX}`);
  }
  if (one.type === 'add' || one.type === 'change') {
    const grammar = grammarProblem(kind, body);
    if (grammar !== undefined) return refuse(grammar);
  }
  return { ok: true, proposal: { kind, action, text } };
}

/** `parseProposed` after the secret check: the one check a line passes wherever it is recorded or read. */
export function checkProposed(line: string): ProposedResult {
  const secret = secretProblem(line);
  if (secret !== undefined) return refuse(`${secret.reason} - fix: ${SECRET_FIX}`);
  return parseProposed(line);
}

/**
 * The proposals among numbered lines of a record. A line that opens `Proposed:` (after a list marker) is checked; the ones that pass are proposals, the others are refused with their reason.
 * Other lines are not read.
 */
export function proposalsOf(lines: readonly { line: number; text: string }[]): { proposed: Proposal[]; refused: { line: number; reason: string }[] } {
  const proposed: Proposal[] = [];
  const refused: { line: number; reason: string }[] = [];
  for (const l of lines) {
    const text = l.text.replace(/^[-*+]\s+/, '').trim();
    if (!PROPOSED_PREFIX.test(text)) continue;
    const read = checkProposed(text);
    if (read.ok) proposed.push({ ...read.proposal, line: l.line });
    else refused.push({ line: l.line, reason: read.reason });
  }
  return { proposed, refused };
}

/** Where a proposal was recorded: the verifier's file, a lane M review round headed (final review), the round of a lane S ticket (the one its verdict closes), or another review round. */
export type ProposalSource = 'verification' | 'final-review' | 'converged-round' | 'review-round';
export interface RecordedProposal extends Proposal {
  from: ProposalSource;
}
export interface ProposalAnswers {
  /** Every proposal recorded, verification first, then the last review round, in file order. */
  proposals: RecordedProposal[];
  /** Answered yes by a ledger line equal to the proposal's line. */
  yes: RecordedProposal[];
  /** Answered no, with the reason of the answer (empty when none was written). */
  no: (RecordedProposal & { reason: string })[];
  /** Proposed and answered neither way. */
  open: RecordedProposal[];
  /** Ledger answers that name a line no record proposed: reported, never applied. */
  unmatched: string[];
  /** Lines of a record that open as a proposal and are refused, with their file. */
  refused: { file: string; line: number; reason: string }[];
}

const workOf = (snapshot: RepoSnapshot, id: string): TicketWork | undefined => (snapshot.work !== undefined && Object.hasOwn(snapshot.work, id) ? snapshot.work[id] : undefined);

/** Where the last review round of the ticket's record stands: lane S has no final reviewer, its last round is the one a converged verdict closes. */
function reviewSource(snapshot: RepoSnapshot, id: string): ProposalSource {
  const ticket = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
  if (ticket?.frontmatter?.lane === 'S') return 'converged-round';
  const rec = workOf(snapshot, id)?.rounds;
  const last = rec?.cycles[rec.cycles.length - 1]?.rounds.at(-1);
  return last?.final === true ? 'final-review' : 'review-round';
}

/**
 * The proposals a ticket's records hold and the owner's answers to them. A yes or a no answers a proposal when its text is the proposal's line, character for character after the ends are trimmed;
 * a line that is answered both ways counts as a no. An answer that matches no proposal is `unmatched`, so a yes written for a line nobody proposed is reported and never applied.
 */
export function proposalAnswers(snapshot: RepoSnapshot, id: string): ProposalAnswers {
  const work = workOf(snapshot, id);
  const proposals: RecordedProposal[] = [];
  const refused: ProposalAnswers['refused'] = [];
  const verification = Object.hasOwn(snapshot.verifications ?? {}, id) ? snapshot.verifications?.[id] : undefined;
  for (const p of verification?.proposed ?? []) proposals.push({ ...p, from: 'verification' });
  for (const r of verification?.proposedRefused ?? []) refused.push({ file: verification?.file ?? '', ...r });
  const source = reviewSource(snapshot, id);
  for (const p of work?.review?.proposed ?? []) proposals.push({ ...p, from: source });
  for (const r of work?.review?.proposedRefused ?? []) refused.push({ file: work?.review?.file ?? '', ...r });

  const product = work?.ledger?.product;
  const byText = (text: string): RecordedProposal | undefined => proposals.find((p) => p.text === text.trim());
  const yesTexts = new Set<string>();
  const unmatched: string[] = [];
  const no: ProposalAnswers['no'] = [];
  for (const text of product?.yes ?? []) {
    if (byText(text) === undefined) unmatched.push(text.trim());
    else yesTexts.add(text.trim());
  }
  for (const answer of product?.no ?? []) {
    // the line itself may hold ` — `, so the answer is read against the proposals: the one whose line is the start of the answer, followed by ` — ` or by nothing
    const raw = answer.reason === '' ? answer.line : `${answer.line} — ${answer.reason}`;
    const hit = proposals.find((p) => raw === p.text || raw.startsWith(`${p.text} — `));
    if (hit === undefined) unmatched.push(raw.trim());
    else no.push({ ...hit, reason: raw === hit.text ? '' : raw.slice(hit.text.length + 3).trim() });
  }
  const noTexts = new Set(no.map((n) => n.text));
  const yes = proposals.filter((p) => yesTexts.has(p.text) && !noTexts.has(p.text));
  const open = proposals.filter((p) => !yesTexts.has(p.text) && !noTexts.has(p.text));
  return { proposals, yes, no, open, unmatched, refused };
}
