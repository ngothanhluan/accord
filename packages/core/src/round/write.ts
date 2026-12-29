// Phase 10 D-14, 10-ac-22, 10-ac-20, 999.60, T-10-21: the writer of critic and review rounds. `appendRound` turns an agent's reply into the next round of a record (or adds a second reply to the last round) and returns the new
// text only when it parses back with no fault, so no session matches the round grammar byte for byte and the verb never writes a file it could not read back. Pure string work, no git, no disk. The reply is untrusted model
// output: it is normalised, its control characters are dropped, and it is scanned line by line in linear time. Only a finding line, a mark line under one, `No findings` and (review rounds) a `slop:`, `Confirmed wording-only:`,
// `Not an interface:` or `Proposed:` line reach the record, each rebuilt from its parts with the CLI's own separators, state and numbers; a line that would read as a heading, a verdict, a Ruling or a version line is refused by name.
// The head, the `Security:` line, the `Lens: <name> ran` line, the `Delivered:` lines and the `Repository tip:` lines of a round are the host's facts (options), never typed by a reply.
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, scan } from '../load/sections.js';
import { ADVERSARIAL_LENS, BUILT_IN_LENS_NAMES } from '../lens/spec.js';
import { parseLedger, SLOP_OK } from '../load/work.js';
import type { Ledger, RoundCycle, RoundFinding, RoundRecord } from '../model/snapshot.js';
import { formatDelivered } from '../product/rules.js';
import { formatRepoTips } from './repo-tip.js';
import type { RepoTip } from './repo-tip.js';
import type { DeliveredRule } from '../product/rules.js';
import { PROPOSED_PREFIX, parseProposed } from '../product/proposed.js';
import { SECRET_FIX, secretProblem } from '../product/secret.js';
import { riskSet } from './answers.js';
import { kindListText, KIND_SYNTAX } from './kinds.js';
import type { RoundKind } from './next.js';
import { readsOpen } from './plan-kind.js';
import type { PlanKind } from './plan-kind.js';
import { placeText, splitPlace } from './place.js';
import { APPROACH_RISK_START, approachRiskPlace, cutFinding, cycleOpen, LENS_HEADING, parseRounds, readPlaces } from './record.js';

/** One reason a reply or the record cannot be written: the line (of the reply, or of the record as it would read) and what to do. */
export interface AppendFault {
  line: number;
  reason: string;
  of: 'reply' | 'record';
}

export interface AppendOptions {
  /** The record's repository path, for the parser's own messages. */
  file: string;
  /** A Nice finding is not written (D-14, from NO_NICE_FROM); one that carries a risk mark is written whatever this says, as a risk finding is never dropped. */
  noNice: boolean;
  /** The host's own checks on the record as it would read (the `recordProblems` of `accord round`); each problem is mapped back to the reply line it came from. */
  check?: (rec: RoundRecord) => { line: number; reason: string }[];
  /** A new plan round: the kind `planRoundKind` gives for the record as it stands, written into the heading. Ignored by `append`. */
  planKind?: PlanKind;
  /** Review rounds: the head the new round's heading names (a commit sha of 7 to 40 hex digits). Needed for a new round, ignored by `append`. */
  head?: string;
  /** Review rounds: the heading ends ` (final review)`. */
  final?: boolean;
  /** Review rounds: the heading ends ` (added code round 1)`. */
  added?: boolean;
  /** Review rounds: the ticket was claimed before GENERIC_KINDS_FROM, so a refusal's kind list leaves out the five generic ids. */
  earlierKinds?: boolean;
  /** Review rounds: the lens written as ` — lens: <name>` on each finding of this reply (the host passes it only where the ticket's rules read it). */
  lensMark?: string;
  /** Review rounds: a `Lens: <name> ran` line is written once in the round. */
  lensRan?: string;
  /** Review rounds: the findings of a team lens or of the adversarial lens are written under a `### Lens <name>` heading, the one place a lens mark is honoured from LENS_SECTION_FROM. The host passes it only for a ticket claimed at or after that cut-off. */
  lensSection?: boolean;
  /** Review rounds: the round's `Security:` line, `no pattern matched` or `lens security ran`; with `append`, `ran` replaces the no-trigger line and `none` adds a line only where the round has none. */
  security?: 'none' | 'ran';
  /** A new round: the rules its package delivered, written as `Delivered:` lines after the findings; the host parsed them from the package's own file, so a reply can never name one. Ignored by `append`. */
  delivered?: readonly DeliveredRule[];
  /** A new review round: the tip of each other repository the round's package covered, written as `Repository tip:` lines right after the heading; the host read them from the package's own file, so a reply can never name one. Ignored by `append`. */
  tips?: readonly RepoTip[];
  /** Add the reply's findings to the last round of the record instead of starting one, numbered after the round's own. */
  append?: boolean;
}

export type AppendResult =
  | { text: string; round: number; appended: boolean; findings: number; niceNotWritten: number; proseSkipped: number }
  | { faults: AppendFault[] };

type Severity = 'Must' | 'Should' | 'Nice';
type MarkKind = 'risk' | 'test' | 'command' | 'restsOn' | 'kind';
const MARK_ORDER: MarkKind[] = ['risk', 'test', 'command', 'restsOn', 'kind'];
interface ReplyMark {
  line: number;
  kind: MarkKind;
  value: string;
}
interface ReplyFinding {
  line: number;
  severity: Severity;
  /** Version 1 (critic) findings hold the whole text; version 2 (review) findings split it into the lens, the text and the location. */
  text: string;
  place?: string;
  klass?: string;
  marks: ReplyMark[];
}
interface Scan {
  findings: ReplyFinding[];
  /** The reply line that says `No findings`. */
  none: number | undefined;
  /** Lines copied verbatim into a review round: `slop:`, `Confirmed wording-only:`, `Not an interface:`, `Approach risk <r>.<n>: holds|does not hold — <place>`, `Safe alone: yes|no — <reason>` and `Proposed:`. */
  copied: { line: number; text: string }[];
  prose: number;
  faults: AppendFault[];
}

// What may not reach a record from a reply: anything that would read as a heading of the record, a verdict, a Ruling, a record version line or a return from verify.
const HEADING = /^#{1,6}(?:\s|$)/;
const FORGED = /^(verdict|ruling|round record|delivered|repository tip)\s*[*_`]*\s*:/i;
const MARKUP_PREFIX = /^[\s>*_~`+-]*/;
// Control characters, and the characters that hide or reorder text (zero-width and bidirectional marks), are dropped from every line. Scanned by code point, not a regexp (no-control-regex).
const dropped = (cp: number): boolean =>
  cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || cp === 0x2028 || cp === 0x2029 || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff;
const clean = (s: string): string => [...s].filter((ch) => !dropped(ch.codePointAt(0) ?? 0)).join('');
// A finding line of a reply: an optional bullet and number, the severity word between optional markup, then the rest.
const FINDING = /^(?:[-*+]\s+)?(?:(\d+)[.)]\s+)?[*_~`]*(must|should|nice)\b[*_~`]*(.*)$/i;
const CLASS = /^\s*\[(patch|plan-gap|intent-gap)\]/i;
const DOUBTFUL = /^\s*(?:[/|?]|(?:or|and)\s+(?:must|should|nice)\b)/i;
const SEPARATOR = /^\s*(?:—|–|-|:)\s*/;
const NONE = /^(?:[-*+]\s+)?[*_~`]*no findings\b/i;
const FENCE_ONLY = /^(?:`{3,}|~{3,})[\w-]*$|^[-*_]{3,}$/;
const MARK_LINE = /^[\s>*_~`+-]*(rests on|risk|test|command|kind|reproduce|failing case|violates)\s*[*_`]*\s*:\s*(.*)$/i;
const LENS_SEGMENT = /^[a-z0-9][a-z0-9-]*$/;
// 10-REVIEW WR-01: the risk values a version 1 (critic) record honours as written: a kind alone, read as that kind (readMark, any letter case), or `none` / `low`, read as no mark. Any other value after `risk:` reads as
// no mark (a sentence) or as a mark accord cannot read, so the writer refuses it rather than write a finding the reader does not hold risky.
const RISK_KIND = /^(data-loss|security)$/i;
const RISK_NEUTRAL = /^(?:none|low)$/i;
// The three line kinds a reviewer reports outside a numbered finding, as the gates read them (load/work.ts); copied verbatim.
const CONFIRMED = /^Confirmed wording-only:\s+\S.*$/;
const NOT_INTERFACE = /^Not an interface:\s+\S.*?\s+—\s+.*\S$/;
// GitHub #521: a reviewer's answer on an approach risk the owner accepted; anchored, one place token of a path with no space, a colon and a line from 1 or a line range (approachRiskPlace reads it). Read back by the record
// reader through the same shape.
const APPROACH_RISK = /^Approach risk [1-9][0-9]*\.[1-9][0-9]*(?: cycle [1-9][0-9]*)?: (?:holds|does not hold) — (\S+:[1-9][0-9]*(?:-[1-9][0-9]*)?)$/i;
const APPROACH_FORMS = 'Approach risk <r>.<n>: holds — <path>:<line>" or "Approach risk <r>.<n>: does not hold — <path>:<line>';
// the other forms the reader takes: a line range, and the cycle a risk of cycle 2 or later is named with
const APPROACH_MORE = ' (the place may be a line range, <path>:<line>-<line>, and from cycle 2 the risk is named <r>.<n> cycle <k>)';
const approachRiskAnswer = (line: string): boolean => {
  const m = APPROACH_RISK.exec(line);
  return m !== null && approachRiskPlace(m[1]) !== undefined;
};
// GitHub #523: a reviewer's answer on whether the slice is safe to merge alone; anchored, one of the two words, the long dash and a reason. Read back by the record reader through the same shape.
const SAFE_ALONE = /^Safe alone: (?:yes|no) — \S.*$/i;
const SEVERITY: Record<string, Severity> = { must: 'Must', should: 'Should', nice: 'Nice' };

const SHOWN = 120;
const shown = (s: string): string => (s.length > SHOWN ? s.slice(0, SHOWN - 3) + '...' : s);

/** True when `s` opens an HTML comment it does not close: every later line of the record would be hidden by it. */
const unclosedComment = (s: string): boolean => {
  const open = s.lastIndexOf('<!--');
  return open >= 0 && s.indexOf('-->', open + 4) < 0;
};

// The record's separator is an em dash between two spaces, and the reader takes an HTML comment out before it splits. So an em dash that stands alone in a reply's or an answer's text is one that has, on each side, the
// edge of the text, a space of any kind or a comment marker (the end of a comment before it, the start of one after it). Each side is looked at and not taken, so two dashes in a row are both found.
const LONE_DASH = /(?<=^|\s|-->)—(?=$|\s|<!--)/g;

/** A reply's free text as one segment of a record line: a dash that could become the record's own separator would add a segment, so it is written as a hyphen. */
const segmentText = (s: string): string => s.replace(LONE_DASH, '-').trim();

const READ_AS = '<n>. <Must|Should|Nice> — <lens> — <finding> — <path>[:<line>] or none';

/**
 * The reply, line by line (T-10-21): a forged heading, verdict, Ruling or version line is a fault at its line; a finding line starts a block whose mark lines follow; `failing case:` and `violates:` lines are read and
 * not written; any other non-blank line is prose, skipped and counted. One pass, each line tested against fixed patterns, so the time is linear in the reply. `review` reads the version 2 form of a finding
 * (`<n>. <Severity> — <lens> — <finding> — <location>`, at most one mark of each kind) and the three verbatim line kinds; the critic's form has the finding's text only. `ownMark` is the lens the reply is recorded with, when the
 * host writes that lens's heading: a numbered finding line that ends ` — lens: <ownMark>` is read as if the reviewer had left that mark out, because accord writes the mark itself and a reviewer's copy would take the place of the location.
 * The mark is kept when dropping it would leave a line this reader refuses, so the drop adds no refusal.
 */
function scanReply(reply: string, review: boolean, earlierKinds = false, ownMark?: string): Scan {
  const out: Scan = { findings: [], none: undefined, copied: [], prose: 0, faults: [] };
  const lines = normaliseText(reply).split('\n');
  let block: ReplyFinding | undefined;
  const fault = (line: number, reason: string): void => void out.faults.push({ line, reason, of: 'reply' });
  lines.forEach((raw, i) => {
    const line = i + 1;
    const text = clean(raw.replaceAll('\t', ' '));
    const trimmed = text.trim();
    if (trimmed === '') {
      block = undefined;
      return;
    }
    const bare = trimmed.replace(MARKUP_PREFIX, '');
    if (HEADING.test(trimmed)) {
      fault(line, `a heading ("${shown(trimmed)}") would add a section to the record; a reply holds findings only`);
      return;
    }
    const forged = FORGED.exec(bare);
    if (forged !== null) {
      const word = forged[1].toLowerCase();
      const what = word === 'verdict' ? 'a verdict' : word === 'ruling' ? 'a Ruling' : word === 'delivered' ? 'a Delivered line' : word === 'repository tip' ? 'a Repository tip line' : 'a record version line';
      fault(line, `${what} ("${shown(trimmed)}") is the session's to write, never a reply's; remove it from the reply`);
      return;
    }
    if (FENCE_ONLY.test(trimmed)) return; // a code fence or a rule around the reply carries nothing
    if (NONE.test(trimmed)) {
      out.none ??= line;
      block = undefined;
      return;
    }
    if (review) {
      const kept = trimmed.replace(/^[-*+]\s+/, '');
      if (PROPOSED_PREFIX.test(kept)) {
        // a proposal is a suggestion for a product file: it is recorded only when it holds no secret and reads as the product writer's own action (a reason never repeats the line)
        const secret = secretProblem(kept);
        const read = secret === undefined ? parseProposed(kept) : undefined;
        if (secret !== undefined) fault(line, `a Proposed line ${secret.reason} - fix: ${SECRET_FIX}`);
        else if (read !== undefined && !read.ok) fault(line, `a Proposed line is refused: ${read.reason}`);
        else out.copied.push({ line, text: kept });
        block = undefined;
        return;
      }
      if (CONFIRMED.test(kept) || NOT_INTERFACE.test(kept) || approachRiskAnswer(kept) || SAFE_ALONE.test(kept) || SLOP_OK.test(kept)) {
        out.copied.push({ line, text: kept });
        block = undefined;
        return;
      }
      // GitHub #521: a line that starts `Approach risk` and is not the answer form is a reviewer's answer accord cannot read; it is refused here, by its line, never skipped as prose (the reader refuses it at accord round too).
      // The start is read past a list number and the Markdown a reply wraps a line in (bold, a quote, backticks), so a decorated answer is refused for its form, not dropped as prose
      if (APPROACH_RISK_START.test(kept) || APPROACH_RISK_START.test(bare.replace(/^\d+[.)]\s+/, '').replace(MARKUP_PREFIX, ''))) {
        fault(line, `a line that starts Approach risk accord cannot read ("${shown(kept)}"); write "${APPROACH_FORMS}"${APPROACH_MORE}`);
        block = undefined;
        return;
      }
    }
    const f = FINDING.exec(trimmed);
    if (f !== null) {
      let rest = f[3].replace(/^[*_~`)\]]+/, '');
      let klass: string | undefined;
      const k = review ? CLASS.exec(rest) : null;
      if (k !== null) {
        klass = k[1].toLowerCase();
        rest = rest.slice(k[0].length);
      }
      const numbered = f[1] !== undefined;
      const separated = SEPARATOR.test(rest);
      if (numbered || separated) {
        if (rest.trim() === '' || DOUBTFUL.test(rest)) {
          fault(line, `a finding whose severity accord cannot read: "${shown(trimmed)}"`);
          block = undefined;
          return;
        }
        const body = rest.replace(SEPARATOR, '').trim();
        const severity = SEVERITY[f[2].toLowerCase()];
        if (body === '') {
          fault(line, `a finding with no text: "${shown(trimmed)}"`);
          block = undefined;
          return;
        }
        if (!review) {
          block = { line, severity, text: segmentText(body), marks: [] };
        } else {
          const readable = (p: string[]): boolean => p.length >= 3 && LENS_SEGMENT.test(p[0]) && p[p.length - 1] !== '' && p.slice(1, -1).join('').trim() !== '';
          let parts = body.split(' — ').map((p) => p.trim());
          if (ownMark !== undefined && numbered && parts[parts.length - 1] === `lens: ${ownMark}` && readable(parts.slice(0, -1))) parts = parts.slice(0, -1);
          if (!readable(parts)) {
            fault(line, `a review finding reads ${READ_AS}: "${shown(trimmed)}"`);
            block = undefined;
            return;
          }
          block = { line, severity, text: segmentText(parts.slice(1, -1).join(' — ')), place: segmentText(parts[parts.length - 1]), ...(klass === undefined ? {} : { klass }), marks: [] };
        }
        out.findings.push(block);
        return;
      }
    }
    const m = MARK_LINE.exec(trimmed);
    if (m !== null && block !== undefined) {
      const key = m[1].toLowerCase();
      const value = segmentText(m[2]);
      if (key === 'failing case' || key === 'violates') return; // read, and not written
      // A `kind:` line is a mark of a review finding only; under a critic's finding it stays prose, as any other unknown key does, so it never reaches plan.md or approach.md.
      if (key === 'kind' && !review) {
        block = undefined;
        out.prose++;
        return;
      }
      if (value === '') {
        out.prose++;
        return;
      }
      if (key === 'kind' && !KIND_SYNTAX.test(value)) {
        fault(line, `a kind accord cannot read ("${shown(trimmed)}"); write one id, ${kindListText(earlierKinds)}`);
        return;
      }
      const inner = /^(risk|test|command)\s*:\s*(\S.*)$/i.exec(value);
      let mark: ReplyMark | undefined;
      if (key === 'rests on') mark = inner !== null ? { line, kind: inner[1].toLowerCase() as MarkKind, value: inner[2].trim() } : { line, kind: 'restsOn', value };
      else if (key === 'reproduce') {
        const via = /^(test|command)\s*:\s*(\S.*)$/i.exec(value);
        if (via !== null) mark = { line, kind: via[1].toLowerCase() as MarkKind, value: via[2].trim() };
      } else mark = { line, kind: key as MarkKind, value };
      if (!review && mark?.kind === 'risk' && !RISK_KIND.test(mark.value) && !RISK_NEUTRAL.test(mark.value)) {
        fault(line, `a risk mark accord would read as no risk ("${shown(trimmed)}"); write the kind alone: risk: data-loss or risk: security, or risk: none`);
        return;
      }
      // a version 2 line holds one mark of each kind; a second is dropped as prose
      const made = mark;
      if (made === undefined || (review && block.marks.some((x) => x.kind === made.kind))) out.prose++;
      else block.marks.push(made);
      return;
    }
    block = undefined;
    out.prose++;
  });
  return out;
}

/** A line of the text this call writes: where it came from, in the reply or in the record as it was. */
interface Entry {
  text: string;
  reply?: number;
  rec?: number;
}

/**
 * The byte order mark and the line ending a record came in with. Every writer works on LF text without a mark and gives the file back in this form, so a CRLF checkout is never turned into mixed line endings; a file
 * with any CRLF is written all CRLF (the rule `appendLedger` follows), and a file with no mark gets none.
 */
interface FileShape {
  bom: string;
  eol: string;
}

function shapeOf(raw: string | undefined): FileShape {
  const text = raw ?? '';
  return { bom: text.startsWith('\uFEFF') ? '\uFEFF' : '', eol: text.includes('\r\n') ? '\r\n' : '\n' };
}

/** `lf` (LF text with its trailing newline) in the form `shape` names. */
const inShape = (shape: FileShape, lf: string): string => shape.bom + (shape.eol === '\n' ? lf : lf.replace(/\n/g, shape.eol));

const bare = (line: string): string => line.replace(/^line \d+: /, '');
const markText = (m: ReplyMark): string => (m.kind === 'restsOn' ? `rests on: ${m.value}` : `${m.kind}: ${m.value}`);

/** The marks of one finding as the indented `rests on:` lines the critic's block form reads, in the reply's order, each value once. */
function blockLines(marks: ReplyMark[]): Entry[] {
  const seen = new Set<string>();
  const out: Entry[] = [];
  for (const m of marks) {
    const value = m.kind === 'restsOn' ? m.value : `${m.kind}: ${m.value}`;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ text: `   rests on: ${value}`, reply: m.line });
  }
  return out;
}

// A finding line may carry one list marker, as the reader's cutFinding accepts it; without that an appended reply would land after the round's Security and Lens lines.
const FINDING_LINE_2 = /^(?:[-*+]\s+)?(?:Must|Should|Nice) [1-9][0-9]*/;
const FINDING_LINE_1 = /^(?:[-*+]\s+)?[1-9][0-9]*\. (?:Must|Should|Nice) /;
const SECURITY_LINE = /^(?:[-*+]\s+)?security:/i;

/**
 * The record with `reply` appended as its next round, or added to its last round (`append`), or the faults that stop it. `kind` is the record: `approach` or `plan` (version 1, the critic's form) or `review` (version 2). With no
 * record text the file starts with its version line; a record that is no round record of the right version, or whose own lines are unreadable, is refused before anything is added. The text is returned only when it
 * parses back (`parseRounds`) with no unreadable line, the host's `check` finds nothing, and the round it holds is the one that was asked for: the same findings, numbered from 1 (after the round's own for `append`), each
 * `open` (a Nice `deferred`), so a line that swallowed the lines after it cannot go unnoticed.
 */
export function appendRound(kind: RoundKind, recordText: string | undefined, replyText: string, opts: AppendOptions): AppendResult {
  const review = kind === 'review';
  const scan = scanReply(replyText, review, opts.earlierKinds === true, review && opts.lensSection === true ? opts.lensMark : undefined);
  const shape = shapeOf(recordText);
  const lfText = recordText === undefined ? undefined : normaliseText(recordText);
  const base = lfText === undefined || lfText.trim() === '' ? '' : lfText.endsWith('\n') ? lfText : lfText + '\n';
  const before = base === '' ? undefined : parseRounds(opts.file, base, kind);
  const record = (line: number, reason: string): AppendResult => ({ faults: [{ line, of: 'record', reason }] });
  if (before !== undefined) {
    if (!before.versioned || (review && before.version !== 2)) {
      return record(1, review ? 'the record is no version 2 review record ("Round record: 2" above its first heading), so this command cannot add to it' : 'the record has no "Round record: 1" line above its first heading, so it is no round record this command can add to');
    }
    if (before.unreadable.length > 0) {
      return { faults: before.unreadable.map((u) => ({ line: u.line, of: 'record' as const, reason: bare(u.reason) })) };
    }
  }
  const lastCycle = before?.cycles[before.cycles.length - 1];
  const lastRound = lastCycle?.rounds[lastCycle.rounds.length - 1];
  const append = opts.append === true;
  if (append && (lastCycle === undefined || lastRound === undefined)) return record(1, 'the record has no round to add to; write the round first, without --append');
  if (append && lastCycle !== undefined && !cycleOpen(lastCycle)) return record(lastRound?.line ?? 1, 'the last round already has a verdict after it, so nothing can be added to it');
  if (!append && review && opts.head === undefined) return record(1, 'a review round needs the head it reviewed; pass the commit it reviewed with --head, or let it default to HEAD');
  if (!append && opts.final === true && opts.added === true) return record(1, 'a round is headed (final review) or (added code round 1), never both; run the (added code round 1) round first');

  // A risk finding is never dropped and never deferred as a Nice. In a critic (version 1) record that is a finding whose risk mark is a kind, as the reader holds it; `risk: none` and `risk: low` read as no mark
  // (10-REVIEW WR-01). A review (version 2) record keeps any `risk:` mark, so a value that is no kind reaches the read-back and is refused, never dropped.
  const isRisky = (f: ReplyFinding): boolean => f.marks.some((m) => m.kind === 'risk' && (review || RISK_KIND.test(m.value)));
  const kept: ReplyFinding[] = [];
  let nice = 0;
  for (const f of scan.findings) {
    const risky = isRisky(f);
    if (f.severity === 'Nice' && opts.noNice && !risky) nice++;
    else kept.push(f);
  }
  const faults = [...scan.faults];
  if (scan.none !== undefined && kept.length > 0) faults.push({ line: scan.none, of: 'reply', reason: 'the reply says No findings and lists findings' });
  if (scan.none === undefined && scan.findings.length === 0 && faults.length === 0) {
    faults.push({ line: 1, of: 'reply', reason: 'the reply holds no finding and no "No findings" line' });
  }

  // The lines of the record as it was, then this reply's findings built from their parts.
  const lines: Entry[] = base === '' ? [] : base.slice(0, -1).split('\n').map((text, i) => ({ text, rec: i + 1 }));
  const firstN = append ? Math.max(0, ...(lastRound?.findings.map((f) => f.n ?? 0) ?? [])) + 1 : 1;
  const expected: { n: number; severity: Severity; state: 'open' | 'deferred'; line: number; risk: string | undefined }[] = [];
  const findingLines: Entry[] = [];
  kept.forEach((f, k) => {
    const risky = isRisky(f);
    const state = f.severity === 'Nice' && !risky ? 'deferred' : 'open';
    const n = firstN + k;
    // the risk the record must read back for this finding: the first mark that is a kind, as readMark lowercases it
    const kindMark = f.marks.find((m) => m.kind === 'risk' && RISK_KIND.test(m.value));
    expected.push({ n, severity: f.severity, state, line: f.line, risk: kindMark?.value.toLowerCase() });
    let mine: Entry[];
    if (!review) {
      mine = [{ text: `${n}. ${f.severity} — ${f.text} — ${state}`, reply: f.line }, ...blockLines(f.marks)];
    } else {
      // A team lens's reviewer writes no kind: the kind of its findings is the lens, written here for each Must and Should that names none.
      const lensKind = opts.lensMark !== undefined && !(BUILT_IN_LENS_NAMES as readonly string[]).includes(opts.lensMark) && f.severity !== 'Nice' && !f.marks.some((m) => m.kind === 'kind');
      const all: ReplyMark[] = lensKind ? [...f.marks, { line: f.line, kind: 'kind', value: `lens:${opts.lensMark}` }] : f.marks;
      const marks = MARK_ORDER.flatMap((kindOf) => all.filter((m) => m.kind === kindOf).map(markText));
      const lens = opts.lensMark === undefined ? [] : [`lens: ${opts.lensMark}`];
      mine = [{ text: `${f.severity} ${n}${f.klass === undefined ? '' : ` [${f.klass}]`}: ${f.text} — ${f.place} — ${state}${[...marks, ...lens].map((m) => ` — ${m}`).join('')}`, reply: f.line }];
    }
    for (const l of mine) {
      if (unclosedComment(l.text)) faults.push({ line: l.reply ?? f.line, of: 'reply', reason: 'a line that opens an HTML comment it does not close would hide every later line of the record' });
    }
    findingLines.push(...mine);
  });
  const copiedLines: Entry[] = scan.copied.map((c) => ({ text: c.text, reply: c.line }));
  for (const c of copiedLines) {
    if (unclosedComment(c.text)) faults.push({ line: c.reply ?? 1, of: 'reply', reason: 'a line that opens an HTML comment it does not close would hide every later line of the record' });
  }
  if (faults.length > 0) return { faults: dedupe(faults) };

  const security = opts.security === undefined ? undefined : opts.security === 'ran' ? 'Security: lens security ran' : 'Security: no pattern matched';
  const lensLine = opts.lensRan === undefined ? undefined : `Lens: ${opts.lensRan} ran`;
  // The heading of a lens's findings: a team lens or the adversarial lens, for a ticket the host passed `lensSection` for, when at least one finding is written.
  const sectionName = review && opts.lensSection === true && opts.lensMark !== undefined && kept.length > 0 && (!(BUILT_IN_LENS_NAMES as readonly string[]).includes(opts.lensMark) || opts.lensMark === ADVERSARIAL_LENS.name) ? opts.lensMark : undefined;
  const sectionLine: Entry[] = sectionName === undefined ? [] : [{ text: `### Lens ${sectionName}` }];
  let round: number;
  if (!append) {
    round = (lastCycle?.rounds.length ?? 0) + 1;
    const version = review ? 'Round record: 2' : 'Round record: 1';
    const heading = review ? `## Round ${round} head ${opts.head}${opts.final === true ? ' (final review)' : opts.added === true ? ' (added code round 1)' : ''}` : `## Round ${round} (${(kind === 'plan' ? opts.planKind : undefined) ?? (round === 1 ? 'whole' : 'diff')})`;
    if (before === undefined) lines.push({ text: version }, { text: '' });
    else lines.push({ text: '' });
    lines.push({ text: heading }, { text: '' }, ...(review ? formatRepoTips(opts.tips ?? []).map((text) => ({ text })) : []), ...sectionLine, ...findingLines);
    if (kept.length === 0) lines.push({ text: 'No findings', ...(scan.none === undefined ? {} : { reply: scan.none }) });
    lines.push(...copiedLines);
    lines.push(...formatDelivered(opts.delivered ?? []).map((text) => ({ text })));
    if (review && security !== undefined) lines.push({ text: security });
    if (review && lensLine !== undefined) lines.push({ text: lensLine });
  } else {
    round = lastCycle!.rounds.length;
    const at = lastRound!.line; // 1-based line of the round's heading; its section runs to the end of the record, as the last round's does
    const section = (): number[] => lines.map((_, i) => i).filter((i) => i >= at);
    const isFinding = (i: number): boolean => (review ? FINDING_LINE_2 : FINDING_LINE_1).test(lines[i].text);
    let insertAt: number;
    const lastFinding = section().filter(isFinding).pop();
    if (lastFinding !== undefined) {
      insertAt = lastFinding + 1;
      if (!review) while (insertAt < lines.length && /^\s+\S/.test(lines[insertAt].text)) insertAt++; // the critic's block lines under the finding
    } else {
      const none = section().find((i) => NONE.test(lines[i].text.trim()));
      if (none !== undefined && kept.length > 0) {
        lines.splice(none, 1);
        insertAt = none;
      } else {
        const tail = section().filter((i) => lines[i].text.trim() !== '').pop();
        insertAt = (tail ?? at - 1) + 1;
      }
    }
    // a copied line and the lens line are searched in the last round only: the gates read them from the round they belong to, so a line an earlier round holds does not stand for this one
    const inRound = (text: string): boolean => section().some((i) => lines[i].text.trim() === text);
    // the heading is not repeated when the last `### Lens` line above the insertion point already names this lens
    const lastHeading = lines.slice(at, insertAt).map((l) => LENS_HEADING.exec(l.text.trim())?.[1]).filter((n) => n !== undefined).pop();
    lines.splice(insertAt, 0, ...(lastHeading === sectionName ? [] : sectionLine), ...findingLines, ...copiedLines.filter((c) => !inRound(c.text)));
    if (review && security !== undefined) {
      const existing = section().find((i) => SECURITY_LINE.test(lines[i].text.trim()));
      if (existing !== undefined) {
        if (opts.security === 'ran' && lines[existing].text.trim() !== security) lines[existing] = { text: security };
      } else {
        lines.splice(((section().filter((i) => lines[i].text.trim() !== '').pop() ?? at - 1) + 1), 0, { text: security });
      }
    }
    if (review && lensLine !== undefined && !(lastRound!.lenses ?? []).includes(opts.lensRan!) && !inRound(lensLine)) {
      lines.splice(((section().filter((i) => lines[i].text.trim() !== '').pop() ?? at - 1) + 1), 0, { text: lensLine });
    }
  }

  const text = lines.map((l) => l.text).join('\n') + '\n';
  const rec = parseRounds(opts.file, text, kind);
  const mapped = (line: number, reason: string): AppendFault => {
    const src = line >= 1 && line <= lines.length ? lines[line - 1] : undefined;
    return src?.reply === undefined ? { line: src?.rec ?? line, of: 'record', reason: bare(reason) } : { line: src.reply, of: 'reply', reason: bare(reason) };
  };
  const found = [...rec.unreadable.map((u) => mapped(u.line, u.reason)), ...(opts.check?.(rec) ?? []).map((p) => mapped(p.line, p.reason))];
  const afterCycle = rec.cycles[rec.cycles.length - 1];
  const last = afterCycle?.rounds[afterCycle.rounds.length - 1];
  const read = last?.findings ?? [];
  const own = append ? (lastRound?.findings ?? []).map((f) => ({ n: f.n, severity: f.severity, state: f.state ?? 'open', risk: f.risk as string | undefined })) : [];
  const want = [...own, ...expected.map((e) => ({ n: e.n, severity: e.severity, state: e.state, risk: e.risk }))];
  const wantNone = append ? (lastRound?.findings.length ?? 0) === 0 && kept.length === 0 : kept.length === 0;
  const same = last !== undefined && read.length === want.length && read.every((f, k) => f.n === want[k].n && f.severity === want[k].severity && (f.state ?? 'open') === want[k].state && f.risk === want[k].risk) && last.noFindings === wantNone;
  if (!same && found.length === 0) {
    const first = expected[0];
    found.push({ line: first?.line ?? scan.none ?? 1, of: 'reply', reason: 'the round does not read back from the record as the reply was written' });
  }
  if (found.length > 0) return { faults: dedupe(found) };
  return { text: inShape(shape, text), round, appended: append, findings: kept.length, niceNotWritten: nice, proseSkipped: scan.prose };
}

/** The faults once each, record faults first, then reply faults, each in line order. */
function dedupe(faults: AppendFault[]): AppendFault[] {
  const seen = new Set<string>();
  return faults
    .filter((f) => {
      const key = `${f.of}|${f.line}|${f.reason}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (a.of === b.of ? a.line - b.line : a.of === 'record' ? -1 : 1));
}

// Phase 10 D-14, 10-ac-22, T-10-22, T-10-24: the answers, the verdict and the close. Each is one edit of one record line (or one appended line), built from the answer's parts with the CLI's own separators, then read back with
// the record's own reader: the text is returned only when the finding reads as the answer says and no problem is new (the `check` of `accord round`). A ledger line (`## Deferred`, `## Rulings`) is appended under its heading with every
// existing line kept, and read back with the ledger's own reader.

/** One answer to a finding, as the stages write it (D-14). The CLI turns what a session types into one of these and resolves what git or the fix report holds (`sha`, `checked`). */
export type MarkAnswer =
  | { answer: 'fixed'; sha?: string; checked?: string[] }
  | { answer: 'deferred'; failingCase?: string }
  | { answer: 'unverified'; reason: string }
  | { answer: 'does-not-hold'; place: string }
  | { answer: 'accepted-risk'; why: string; failingCase?: string }
  | { answer: 'ambiguous'; ac: number; reading: string }
  | { answer: 'judge'; verdict: 'holds' | 'unclear' }
  | { answer: 'judge-drop'; place: string; evidence: string }
  | { answer: 'addressed' | 'not-addressed'; place: string }
  | { answer: 'owner'; words: string }
  | { answer: 'withdrawn' }
  | { answer: 'repeated-as'; round: number; n: number }
  | { answer: 'open'; words: string }
  | { answer: 'class'; value: 'patch' | 'plan-gap' | 'intent-gap' };

/** Where a refusal comes from: the answer typed, the record as it would read, or the ledger. */
export interface MarkFault {
  of: 'answer' | 'record' | 'ledger';
  line?: number;
  reason: string;
}

/** The ledger line an answer adds, and the text of the ledger with it. */
export interface LedgerAdd {
  heading: 'Deferred' | 'Rulings';
  line: string;
  text: string;
}

export interface MarkOptions {
  /** The record's repository path, for the parser's own messages. */
  file: string;
  /** The cycle (1-based) the finding is in; the last one when absent. */
  cycle?: number;
  /** The ticket's ledger.md, for `deferred` and `accepted-risk`; `ledgerText` is absent when the ticket has none yet. */
  ledgerFile: string;
  ledgerText?: string;
  /** The host's own checks on the record as it would read, with the ledger it would be read with (the `recordProblems` of `accord round`). */
  check?: (rec: RoundRecord, ledger: Ledger | undefined) => { line: number; reason: string }[];
}

export type MarkResult = { text: string; ledger?: LedgerAdd; summary: string } | { faults: MarkFault[] };
/** What `appendVerdict` and `appendClosed` return: the new text and the line written, or the faults. */
export type LineResult = { text: string; summary: string } | { faults: MarkFault[] };

const REVIEW_ANSWERS = new Set(['fixed', 'deferred', 'accepted-risk', 'ambiguous', 'judge', 'judge-drop', 'addressed', 'not-addressed', 'owner', 'class']);
const PLAN_ANSWERS = new Set(['fixed', 'deferred', 'unverified', 'does-not-hold', 'accepted-risk', 'owner', 'withdrawn', 'repeated-as', 'open']);
/** The states a critic's `withdrawn:` is taken from, by the reader's own names (`unverified` reads as open): a finding that is fixed, dropped by the owner, withdrawn or repeated is settled already. */
const WITHDRAWABLE = new Set(['open', 'notHeld', 'accepted', 'deferred']);
const SHA_ARG = /^[0-9a-f]{7,40}$/;
const NO_PLACE_ARG = /^(?:none|n\/a|-|tbd|<.*>)$/i;

/** True when a finding still holds a risk back from the approval: its line reads open or deferred. */
const holds = (f: RoundFinding): boolean => readsOpen(f) || f.state === 'deferred';

/** True when the finding a chain of `repeated as` from `f` ends at still blocks a risk: it holds, or it is repeated as a finding no later round has, which blocks too (classify, next.ts). */
function endHolds(cycle: RoundCycle, f: RoundFinding, round: number): boolean {
  const to = f.repeatedAs;
  const next = to !== undefined && to.round > round ? cycle.rounds[to.round - 1]?.findings.find((x) => x.n === to.n) : undefined;
  return next === undefined ? holds(f) || f.state === 'repeated' : endHolds(cycle, next, to!.round);
}

/** Free text as one segment of a record line: control characters dropped, a newline read as a space, the separator written as a hyphen; `quoted` also turns a double quote into a single one. */
const segment = (s: string, quoted = false): string => {
  // spaces are collapsed first, then every dash that stands alone is replaced, as in a reply's text
  const t = clean(s.replace(/[\r\n\t]+/g, ' ')).replace(/\s+/g, ' ').trim().replace(LONE_DASH, '-');
  return quoted ? t.replaceAll('"', "'") : t;
};

/** A place `<path>:<line>`, or `<name>:<path>:<line>` in another repository, as the record reads it (splitPlace), or undefined. A path written in backticks stays in backticks. */
function placeOf(place: string): string | undefined {
  const at = splitPlace(place.trim());
  if (at === undefined || at.line === undefined || NO_PLACE_ARG.test(at.path) || clean(place) !== place) return undefined;
  return placeText(at, place.includes('`'));
}

/**
 * `ledgerText` with `line` added under the first `## <heading>` section, after the section's last non-blank line, every other line kept (same line endings and byte order mark); with no such section the heading and the line close the
 * file. A CRLF checkout is kept CRLF with its byte order mark: the ledger must not become mixed line endings. The text comes back only when the ledger's own reader reads the line (`read`), so a heading inside a comment or a fence is refused, not trusted.
 */
export function appendLedger(ledgerText: string | undefined, heading: 'Deferred' | 'Rulings', line: string, read: (text: string) => boolean): { text: string } | { reason: string } {
  const raw = ledgerText ?? '';
  const bom = raw.startsWith('﻿') ? '﻿' : '';
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const body = raw.slice(bom.length);
  const lines = body === '' ? [] : body.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const { sections } = scan(lines.join('\n'), 0);
  const section = sections.find((s) => headingKey(s.heading) === heading.toLowerCase());
  if (section === undefined) {
    if (lines.length > 0 && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push(`## ${heading}`, line);
  } else {
    const last = section.lines.filter((l) => l.text.trim() !== '').pop();
    lines.splice(last === undefined ? section.line : last.line, 0, line);
  }
  const text = bom + lines.join(eol) + eol;
  return read(text) ? { text } : { reason: `the ledger's ## ${heading} section cannot take the line (a comment or a fence hides it from the reader): ${shown(line)}` };
}

const nameOf = (c: number, p: number, n: number, cycles: number): string => `${p}.${n}${cycles > 1 && c >= 1 ? ` of cycle ${c + 1}` : ''}`;

/**
 * The record with the answer written on finding `ref` (`<round>.<n>`) of its cycle `opts.cycle` (the last one), or the faults that stop it. A review record is version 2; a plan or approach record is version 1. Only an open finding takes
 * a state (`withdrawn` also takes one that is answered or deferred, WITHDRAWABLE, and `repeated-as` any but the owner's drop and an earlier repeat); a risk-marked finding is never repeated into a settled one, deferred, accepted as a risk or called ambiguous; an answer that names a place needs a well-formed `<path>:<line>`. The result is read back with `parseRounds`: the finding reads as the answer
 * says, and no problem the record did not have is new (`opts.check`), so the verb never writes a file `accord round` would read with a record problem it caused.
 */
export function markFinding(kind: RoundKind, recordText: string | undefined, ref: string, answer: MarkAnswer, opts: MarkOptions): MarkResult {
  const refuse = (reason: string, of: MarkFault['of'] = 'answer', line?: number): MarkResult => ({ faults: [{ of, reason, ...(line === undefined ? {} : { line }) }] });
  const review = kind === 'review';
  const at = /^([1-9][0-9]*)\.([1-9][0-9]*)$/.exec(ref);
  if (at === null) return refuse(`${shown(ref)} is no finding: name it <round>.<number>, for example 1.2`);
  const p = Number(at[1]);
  const n = Number(at[2]);
  if (!(review ? REVIEW_ANSWERS : PLAN_ANSWERS).has(answer.answer)) {
    return refuse(`${answer.answer} is no answer of ${review ? 'a review' : kind === 'plan' ? 'a plan' : 'an approach'} record`);
  }
  if (recordText === undefined) return refuse(`${opts.file} does not exist: nothing to mark`, 'record');
  const shape = shapeOf(recordText);
  const text = normaliseText(recordText);
  const old = parseRounds(opts.file, text, kind);
  if (!old.versioned || (review && old.version !== 2)) {
    return refuse(
      review
        ? 'the record is no version 2 review record ("Round record: 2" above its first heading), so this command cannot mark it'
        : 'the record has no "Round record: 1" line above its first heading, so it is no round record this command can mark',
      'record',
      1,
    );
  }
  const c = (opts.cycle ?? old.cycles.length) - 1;
  const cycle = old.cycles[c];
  if (cycle === undefined) return refuse(`the record has no cycle ${opts.cycle ?? 1}`);
  const round = cycle.rounds[p - 1];
  if (round === undefined) return refuse(`round ${p} of cycle ${c + 1} does not exist: the cycle has ${cycle.rounds.length} round${cycle.rounds.length === 1 ? '' : 's'}`);
  const found = round.findings.find((f) => f.n === n);
  if (found === undefined) return refuse(`round ${p} of cycle ${c + 1} holds no finding ${n}`);
  const name = nameOf(c, p, n, old.cycles.length);
  const lines = text.split('\n');
  const cut = cutFinding(lines[found.line - 1], review);
  if (cut === undefined) return refuse(`finding ${name} (line ${found.line}) is a line this command cannot edit: ${shown(lines[found.line - 1].trim())}`, 'record', found.line);

  const open = review ? cut.state === 'open' : /^(?:open|unverified)\b/.test(cut.state);
  const needOpen = (what: string): MarkResult | undefined => (open ? undefined : refuse(`finding ${name} is ${shown(cut.state)}, not open: ${what} answers an open finding`));
  const risky = riskSet(cycle).has(found);
  const cyc = c >= 1 ? ` cycle ${c + 1}` : '';
  let state = cut.state;
  let marks = cut.marks.map((m) => ({ ...m }));
  let head = cut.before;
  let ledger: { heading: 'Deferred' | 'Rulings'; line: string } | undefined;
  let summary = '';
  const setMark = (key: string, raw: string, drop: string[] = []): void => {
    marks = marks.filter((m) => m.key !== key && !drop.includes(m.key ?? ''));
    marks.push({ raw, key });
  };
  const needText = (value: string, what: string): string | MarkResult => {
    const s = segment(value);
    return s === '' ? refuse(`${what} is empty`) : s;
  };
  let bad: MarkResult | undefined;
  switch (answer.answer) {
    case 'fixed': {
      if ((bad = needOpen('fixed'))) return bad;
      if (!review) {
        state = 'fixed';
        summary = 'fixed';
        break;
      }
      const sha = (answer.sha ?? '').toLowerCase();
      if (!SHA_ARG.test(sha)) return refuse(`a fix is recorded with the commit that made it (7 to 40 hex digits): ${shown(answer.sha ?? '')}`);
      const list = answer.checked ?? [];
      const places = readPlaces(list.join(', '));
      if (list.length === 0 || places === undefined || clean(list.join(', ')) !== list.join(', ')) {
        return refuse(`checked: lists at least one real place, <path> or <path>:<line> (none, n/a, - and <...> are no place): ${shown(list.join(', '))}`);
      }
      state = `fixed in ${sha}`;
      setMark('checked', `checked: ${places.join(', ')}`);
      summary = `fixed in ${sha.slice(0, 12)}`;
      break;
    }
    case 'deferred': {
      if ((bad = needOpen('deferred'))) return bad;
      if (risky) return refuse(`finding ${name} is marked risk: data-loss or risk: security, or carries a finding that is: a risk finding blocks in every round and is never deferred; fix it`);
      state = 'deferred';
      const given = answer.failingCase === undefined ? undefined : segment(answer.failingCase);
      if (found.severity !== 'Nice' || given !== undefined) {
        const why = given === undefined || given === '' ? segment(cut.text) : given;
        ledger = { heading: 'Deferred', line: `- ${kind} ${p}.${n}${cyc}: ${segment(cut.text)} — failing case: ${why}` };
      }
      summary = 'deferred';
      break;
    }
    case 'unverified': {
      if (!open) return refuse(`finding ${name} is ${shown(cut.state)}, not open: unverified answers an open finding`);
      const reason = needText(answer.reason, 'the reason');
      if (typeof reason !== 'string') return reason;
      state = `unverified: ${reason}`;
      summary = 'unverified';
      break;
    }
    case 'does-not-hold': {
      if ((bad = needOpen('does not hold'))) return bad;
      const place = placeOf(answer.place);
      if (place === undefined) return refuse(`does not hold names a place as <path>:<line>, a path inside the working tree and the line the finding is wrong about: ${shown(answer.place)}`);
      state = `does not hold: ${place}`;
      summary = `does not hold: ${place}`;
      break;
    }
    case 'accepted-risk': {
      if ((bad = needOpen('accepted risk'))) return bad;
      if (risky) return refuse(`finding ${name} is marked risk: data-loss or risk: security, or carries a finding that is: an accepted risk is never taken for a data-loss or security finding; fix it, or the owner decides it`);
      const why = needText(answer.why, 'the reason');
      if (typeof why !== 'string') return why;
      const given = answer.failingCase === undefined ? undefined : segment(answer.failingCase);
      state = `accepted risk: ${why}`;
      ledger = { heading: 'Rulings', line: `Ruling: accepted risk — ${kind} ${p}.${n}${cyc}: ${why} — ${given === undefined || given === '' ? segment(cut.text) : given}` };
      summary = 'accepted risk';
      break;
    }
    case 'ambiguous': {
      if ((bad = needOpen('ambiguous'))) return bad;
      if (risky) return refuse(`finding ${name} is marked risk: data-loss or risk: security, or carries a finding that is: an ambiguous-criterion answer is never taken for a data-loss or security finding; fix it, or the owner decides it`);
      if (!Number.isSafeInteger(answer.ac) || answer.ac < 1) return refuse(`ambiguous names a criterion as ac-<n>: ac-${String(answer.ac)}`);
      const reading = needText(answer.reading.replaceAll('"', "'"), 'the reading that was built');
      if (typeof reading !== 'string') return reading;
      state = `ambiguous ac-${answer.ac}: built "${reading}"`;
      summary = `ambiguous ac-${answer.ac}`;
      break;
    }
    case 'judge': {
      if ((bad = needOpen('a judge verdict'))) return bad;
      setMark('judge', `judge: ${answer.verdict}`);
      summary = `judge: ${answer.verdict}`;
      break;
    }
    case 'judge-drop': {
      if ((bad = needOpen('a dropped state'))) return bad;
      const place = placeOf(answer.place);
      if (place === undefined) return refuse(`a dropped finding names the place that shows it false as <path>:<line>: ${shown(answer.place)}`);
      const evidence = needText(answer.evidence.replaceAll('"', "'"), 'the evidence');
      if (typeof evidence !== 'string') return evidence;
      state = `dropped by judge: ${place} "${evidence}"`;
      marks = marks.filter((m) => m.key !== 'judge');
      summary = `dropped by judge: ${place}`;
      break;
    }
    case 'addressed':
    case 'not-addressed': {
      if (!cut.state.startsWith('fixed in ')) return refuse(`finding ${name} is ${shown(cut.state)}, not fixed in a commit: the re-review answers a fix only`);
      const place = placeOf(answer.place);
      const word = answer.answer === 'addressed' ? 'addressed' : 'not addressed';
      if (place === undefined) return refuse(`${word} names a place as <path>:<line>: ${shown(answer.place)}`);
      setMark(answer.answer === 'addressed' ? 'addressed' : 'notAddressed', `${word}: ${place}`, [answer.answer === 'addressed' ? 'notAddressed' : 'addressed']);
      summary = `${word}: ${place}`;
      break;
    }
    case 'owner': {
      const words = needText(answer.words.replaceAll('"', "'"), "the owner's words");
      if (typeof words !== 'string') return words;
      if (review) {
        if (!cut.state.startsWith('dropped by judge:')) return refuse(`finding ${name} is ${shown(cut.state)}, not dropped by the judge: the owner's words close a risk finding the judge dropped`);
        setMark('owner', `owner: "${words}"`);
      } else {
        if (!open && !cut.state.startsWith('does not hold')) return refuse(`finding ${name} is ${shown(cut.state)}: the owner's words close an open finding`);
        state = `owner: "${words}"`;
      }
      summary = 'owner';
      break;
    }
    case 'withdrawn': {
      if (!WITHDRAWABLE.has(found.state ?? '')) return refuse(`finding ${name} is ${shown(cut.state)}: withdrawn answers a finding that is open, unverified, does not hold, accepted risk or deferred`);
      state = 'withdrawn';
      summary = 'withdrawn';
      break;
    }
    case 'repeated-as': {
      if (found.state === undefined || found.state === 'owner' || found.state === 'repeated') return refuse(`finding ${name} is ${shown(cut.state)}: repeated as is not written over the owner's drop, an earlier repeated as or a state accord cannot read`);
      const target = `${answer.round}.${answer.n}`;
      if (answer.round <= p) return refuse(`${target} is not in a later round than ${ref}: a finding is repeated as one a later round raised`);
      const later = cycle.rounds[answer.round - 1]?.findings.find((f) => f.n === answer.n);
      if (later === undefined) return refuse(`round ${answer.round} of cycle ${c + 1} holds no finding ${answer.n}: a finding is repeated as one the record holds`);
      // the risk goes on to the later finding, so one that is settled already would take the finding off the approval with no fix
      if (risky && holds(found) && !endHolds(cycle, later, answer.round)) {
        return refuse(`finding ${name} is marked risk: data-loss or risk: security, or carries a finding that is: repeated as ${target} would close it, since what ${target} leads to is settled; fix ${name}`);
      }
      state = `repeated as ${target}`;
      summary = state;
      break;
    }
    case 'open': {
      if (found.state !== 'open' && found.state !== 'notHeld') return refuse(`finding ${name} is ${shown(cut.state)}: the owner keeps an open finding open`);
      const words = needText(answer.words.replaceAll('"', "'"), "the owner's words");
      if (typeof words !== 'string') return words;
      state = `open, owner: "${words}"`;
      summary = 'open, owner';
      break;
    }
    case 'class': {
      head = head.replace(/^(\s*(?:[-*+] )?(?:Must|Should|Nice) [1-9][0-9]*)(?: \[(?:patch|plan-gap|intent-gap)\])?: /i, `$1 [${answer.value}]: `);
      summary = `class ${answer.value}`;
      break;
    }
  }
  const line = head + state + marks.map((m) => ` — ${m.raw}`).join('');
  if (unclosedComment(line)) return refuse('a line that opens an HTML comment it does not close would hide every later line of the record');
  const next = [...lines];
  next[found.line - 1] = line;
  const after = next.join('\n');

  // the ledger, with the one line added under its heading (an entry the ledger already holds is not written twice)
  let added: LedgerAdd | undefined;
  let ledgerNow = opts.ledgerText;
  if (ledger !== undefined) {
    const entry = ledger;
    const holds = (t: string): boolean => {
      const l = parseLedger(opts.ledgerFile, t);
      return entry.heading === 'Deferred'
        ? (l.deferred ?? []).some((d) => d.kind === kind && d.round === p && d.n === n && d.cycle === c + 1)
        : l.rulings.some((r) => r.startsWith(`Ruling: accepted risk — ${kind} ${p}.${n}${cyc}: `));
    };
    if (!(opts.ledgerText !== undefined && holds(opts.ledgerText))) {
      const result = appendLedger(opts.ledgerText, entry.heading, entry.line, holds);
      if ('reason' in result) return refuse(result.reason, 'ledger');
      added = { heading: entry.heading, line: entry.line, text: result.text };
      ledgerNow = result.text;
    }
  }

  // read back: the finding reads as the answer says, and the record has no problem it did not have
  const rec = parseRounds(opts.file, after, kind);
  const f = rec.cycles[c]?.rounds[p - 1]?.findings.find((x) => x.n === n);
  const reads =
    f !== undefined &&
    f.severity === found.severity &&
    (() => {
      switch (answer.answer) {
        case 'fixed':
          return review ? f.state === 'fixed' && f.checked?.join(', ') === (readPlaces((answer.checked ?? []).join(', ')) ?? []).join(', ') : f.state === 'fixed';
        case 'deferred':
          return f.state === 'deferred';
        case 'unverified':
          return f.state === 'open';
        case 'does-not-hold':
          return f.state === 'notHeld' && f.notHeld !== undefined;
        case 'accepted-risk':
          return f.state === 'accepted' && f.why !== undefined;
        case 'ambiguous':
          return f.state === 'ambiguous' && f.ambiguous?.ac === answer.ac;
        case 'judge':
          return f.judge === answer.verdict;
        case 'judge-drop':
          return f.state === 'dropped' && f.dropped !== undefined;
        case 'addressed':
          return f.addressed !== undefined && f.notAddressed === undefined;
        case 'not-addressed':
          return f.notAddressed !== undefined && f.addressed === undefined;
        case 'owner':
          return review ? f.owner !== undefined : f.state === 'owner';
        case 'class':
          return line.includes(`[${answer.value}]:`);
        case 'withdrawn':
          return f.state === 'withdrawn' && f.risk === found.risk;
        case 'repeated-as':
          return f.state === 'repeated' && f.repeatedAs?.round === answer.round && f.repeatedAs.n === answer.n && f.risk === found.risk;
        case 'open':
          return f.state === 'open' && f.risk === found.risk;
      }
    })();
  if (!reads) return refuse(`finding ${name} does not read back from the record as the answer was written`, 'record', found.line);
  const key = (x: { line: number; reason: string }): string => `${x.line}|${bare(x.reason)}`;
  const problems = (r: RoundRecord, l: Ledger | undefined): { line: number; reason: string }[] => [...r.unreadable, ...(opts.check?.(r, l) ?? [])];
  const known = new Set(problems(old, opts.ledgerText === undefined ? undefined : parseLedger(opts.ledgerFile, opts.ledgerText)).map(key));
  const fresh = problems(rec, ledgerNow === undefined ? undefined : parseLedger(opts.ledgerFile, ledgerNow)).filter((x) => !known.has(key(x)));
  if (fresh.length > 0) return { faults: fresh.map((x) => ({ of: 'record' as const, line: x.line, reason: bare(x.reason) })) };
  return { text: inShape(shape, after), ...(added === undefined ? {} : { ledger: added }), summary };
}

/** The faults of an appended line: those the record did not have before (`before`) and has now (`rec`). */
function newProblems(before: RoundRecord, rec: RoundRecord, check: ((rec: RoundRecord) => { line: number; reason: string }[]) | undefined): MarkFault[] {
  const key = (x: { line: number; reason: string }): string => `${x.line}|${bare(x.reason)}`;
  const known = new Set([...before.unreadable, ...(check?.(before) ?? [])].map(key));
  return [...rec.unreadable, ...(check?.(rec) ?? [])].filter((x) => !known.has(key(x))).map((x) => ({ of: 'record' as const, line: x.line, reason: bare(x.reason) }));
}

/**
 * The record with `verdict: converged` or `verdict: accepted-by-owner "<words>"` as its last line, or the faults that stop it. The last cycle must hold a round and no verdict after it; the verdict is read back as the cycle's last one
 * (and quoted, for the owner's), and no problem the record did not have is new. A plan or approach record takes its verdict before its `## Closed` line, never after it.
 */
export function appendVerdict(
  kind: RoundKind,
  recordText: string | undefined,
  value: 'converged' | 'accepted-by-owner',
  words: string | undefined,
  opts: { file: string; check?: (rec: RoundRecord) => { line: number; reason: string }[] },
): LineResult {
  const refuse = (reason: string, line?: number): LineResult => ({ faults: [{ of: line === undefined ? 'answer' : 'record', reason, ...(line === undefined ? {} : { line }) }] });
  if (recordText === undefined) return refuse(`${opts.file} does not exist: nothing to end with a verdict`);
  const shape = shapeOf(recordText);
  const text = normaliseText(recordText);
  const old = parseRounds(opts.file, text, kind);
  if (!old.versioned || (kind === 'review' && old.version !== 2)) return refuse('the record is no round record of the version this command writes', 1);
  const last = old.cycles[old.cycles.length - 1];
  if (last.rounds.length === 0) return refuse('the record has no round after its last cycle opened, so there is nothing to end with a verdict', last.line);
  if (!cycleOpen(last)) return refuse('the last round already has a verdict after it', last.verdicts[last.verdicts.length - 1].line);
  let said: string;
  if (value === 'accepted-by-owner') {
    const w = words === undefined ? '' : segment(words, true);
    if (w === '') return refuse("verdict: accepted-by-owner carries the owner's words, in quotes");
    said = `verdict: accepted-by-owner "${w}"`;
  } else {
    if (words !== undefined && words.trim() !== '') return refuse('verdict: converged carries no words');
    said = 'verdict: converged';
  }
  const lines = text.split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  const after = [...lines, '', said].join('\n') + '\n';
  const rec = parseRounds(opts.file, after, kind);
  const now = rec.cycles[rec.cycles.length - 1];
  const read = now.verdicts[now.verdicts.length - 1];
  if (read === undefined || read.value !== value || (value === 'accepted-by-owner' && !read.quoted) || rec.cycles.length !== old.cycles.length) {
    return refuse('the verdict does not read back from the record as it was written', lines.length + 2);
  }
  const fresh = newProblems(old, rec, opts.check);
  return fresh.length > 0 ? { faults: fresh } : { text: inShape(shape, after), summary: said };
}

/**
 * The plan or approach record with `## Closed <words>` appended (the line that ends the cycle; a review record has none), or the faults that stop it. The last cycle must hold a round; the heading is read back as the cycle's close
 * and the record then opens a new cycle, and no problem the record did not have is new.
 */
export function appendClosed(
  kind: RoundKind,
  recordText: string | undefined,
  words: string,
  opts: { file: string; check?: (rec: RoundRecord) => { line: number; reason: string }[] },
): LineResult {
  const refuse = (reason: string, line?: number): LineResult => ({ faults: [{ of: line === undefined ? 'answer' : 'record', reason, ...(line === undefined ? {} : { line }) }] });
  if (kind === 'review') return refuse('a review record has no ## Closed line: it ends with its verdict');
  if (recordText === undefined) return refuse(`${opts.file} does not exist: nothing to close`);
  const w = segment(words);
  if (w === '') return refuse('the words after ## Closed are empty');
  const shape = shapeOf(recordText);
  const text = normaliseText(recordText);
  const old = parseRounds(opts.file, text, kind);
  if (!old.versioned) return refuse('the record has no "Round record: 1" line above its first heading, so it is no round record this command can close', 1);
  const last = old.cycles[old.cycles.length - 1];
  if (last.rounds.length === 0) return refuse('the record has no round after its last ## Closed line, so there is nothing to close', last.line);
  const heading = `## Closed ${w}`;
  if (unclosedComment(heading)) return refuse('a line that opens an HTML comment it does not close would hide every later line of the record');
  const lines = text.split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  const after = [...lines, '', heading].join('\n') + '\n';
  const rec = parseRounds(opts.file, after, kind);
  if (rec.cycles.length !== old.cycles.length + 1 || rec.cycles[old.cycles.length - 1].closed === undefined) return refuse('the ## Closed line does not read back from the record as it was written', lines.length + 2);
  const fresh = newProblems(old, rec, opts.check);
  return fresh.length > 0 ? { faults: fresh } : { text: inShape(shape, after), summary: heading };
}
