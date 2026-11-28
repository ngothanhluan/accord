// Phase 10 D-14, 10-ac-22, 10-ac-20, T-10-21: the writer of critic rounds. `appendRound` turns an agent's reply into the next round of a record and returns the new text only when it parses back with no fault, so no
// session matches the round grammar byte for byte and the verb never writes a file it could not read back. Pure string work, no git, no disk. The reply is untrusted model output: it is normalised, its control characters
// are dropped, and it is scanned line by line in linear time. Only a finding line, a mark line under one, `No findings` and (review rounds) a `slop:`, `Confirmed wording-only:` or `Not an interface:` line reach the record,
// each rebuilt from its parts with the CLI's own separators, state and numbers; a line that would read as a heading, a verdict, a Ruling or a version line is refused by name.
import { normaliseText } from '../load/frontmatter.js';
import type { RoundRecord } from '../model/snapshot.js';
import type { RoundKind } from './next.js';
import { parseRounds } from './record.js';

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
}

export type AppendResult =
  | { text: string; round: number; findings: number; niceNotWritten: number; proseSkipped: number }
  | { faults: AppendFault[] };

type Severity = 'Must' | 'Should' | 'Nice';
type MarkKind = 'restsOn' | 'risk' | 'test' | 'command';
interface ReplyMark {
  line: number;
  kind: MarkKind;
  value: string;
}
interface ReplyFinding {
  line: number;
  severity: Severity;
  text: string;
  marks: ReplyMark[];
}
interface Scan {
  findings: ReplyFinding[];
  /** The reply line that says `No findings`. */
  none: number | undefined;
  prose: number;
  faults: AppendFault[];
}

// What may not reach a record from a reply: anything that would read as a heading of the record, a verdict, a Ruling, a record version line or a return from verify.
const HEADING = /^#{1,6}(?:\s|$)/;
const FORGED = /^(verdict|ruling|round record)\s*[*_`]*\s*:/i;
const MARKUP_PREFIX = /^[\s>*_~`+-]*/;
// Control characters, and the characters that hide or reorder text (zero-width and bidirectional marks), are dropped from every line. Scanned by code point, not a regexp (no-control-regex).
const dropped = (cp: number): boolean =>
  cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || cp === 0x2028 || cp === 0x2029 || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff;
const clean = (s: string): string => [...s].filter((ch) => !dropped(ch.codePointAt(0) ?? 0)).join('');
// A finding line of a critic's reply: an optional bullet and number, the severity word between optional markup, then the rest.
const FINDING = /^(?:[-*+]\s+)?(?:(\d+)[.)]\s+)?[*_~`]*(must|should|nice)\b[*_~`]*(.*)$/i;
const DOUBTFUL = /^\s*(?:[/|?]|(?:or|and)\s+(?:must|should|nice)\b)/i;
const SEPARATOR = /^\s*(?:—|–|-|:)\s*/;
const NONE = /^(?:[-*+]\s+)?[*_~`]*no findings\b/i;
const FENCE_ONLY = /^(?:`{3,}|~{3,})[\w-]*$|^[-*_]{3,}$/;
const MARK_LINE = /^[\s>*_~`+-]*(rests on|risk|test|command|reproduce|failing case|violates)\s*[*_`]*\s*:\s*(.*)$/i;
const SEVERITY: Record<string, Severity> = { must: 'Must', should: 'Should', nice: 'Nice' };

const SHOWN = 120;
const shown = (s: string): string => (s.length > SHOWN ? s.slice(0, SHOWN - 3) + '...' : s);

/** True when `s` opens an HTML comment it does not close: every later line of the record would be hidden by it. */
const unclosedComment = (s: string): boolean => {
  const open = s.lastIndexOf('<!--');
  return open >= 0 && s.indexOf('-->', open + 4) < 0;
};

/** A reply's free text as one segment of a record line: the record's own separator inside it would add a segment, so it is written as a hyphen. */
const segmentText = (s: string): string => s.replaceAll(' — ', ' - ').trim();

/**
 * The reply, line by line (T-10-21): a forged heading, verdict, Ruling or version line is a fault at its line; a finding line starts a block whose mark lines follow; `failing case:` and `violates:` lines are read and
 * not written; any other non-blank line is prose, skipped and counted. One pass, each line tested against fixed patterns, so the time is linear in the reply.
 */
function scanReply(reply: string): Scan {
  const out: Scan = { findings: [], none: undefined, prose: 0, faults: [] };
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
      const what = forged[1].toLowerCase() === 'verdict' ? 'a verdict' : forged[1].toLowerCase() === 'ruling' ? 'a Ruling' : 'a record version line';
      fault(line, `${what} ("${shown(trimmed)}") is the session's to write, never a reply's; remove it from the reply`);
      return;
    }
    if (FENCE_ONLY.test(trimmed)) return; // a code fence or a rule around the reply carries nothing
    if (NONE.test(trimmed)) {
      out.none ??= line;
      block = undefined;
      return;
    }
    const f = FINDING.exec(trimmed);
    if (f !== null) {
      const rest = f[3].replace(/^[*_~`)\]]+/, '');
      const numbered = f[1] !== undefined;
      const separated = SEPARATOR.test(rest);
      if (numbered || separated) {
        if (rest.trim() === '' || DOUBTFUL.test(rest)) {
          fault(line, `a finding whose severity accord cannot read: "${shown(trimmed)}"`);
          block = undefined;
          return;
        }
        const body = segmentText(rest.replace(SEPARATOR, ''));
        if (body === '') {
          fault(line, `a finding with no text: "${shown(trimmed)}"`);
          block = undefined;
          return;
        }
        block = { line, severity: SEVERITY[f[2].toLowerCase()], text: body, marks: [] };
        out.findings.push(block);
        return;
      }
    }
    const m = MARK_LINE.exec(trimmed);
    if (m !== null && block !== undefined) {
      const key = m[1].toLowerCase();
      const value = segmentText(m[2]);
      if (key === 'failing case' || key === 'violates') return; // read, and not written
      if (value === '') {
        out.prose++;
        return;
      }
      const inner = /^(risk|test|command)\s*:\s*(\S.*)$/i.exec(value);
      if (key === 'rests on' && inner !== null) block.marks.push({ line, kind: inner[1].toLowerCase() as MarkKind, value: inner[2].trim() });
      else if (key === 'rests on') block.marks.push({ line, kind: 'restsOn', value });
      else if (key === 'reproduce') {
        const via = /^(test|command)\s*:\s*(\S.*)$/i.exec(value);
        if (via === null) out.prose++;
        else block.marks.push({ line, kind: via[1].toLowerCase() as MarkKind, value: via[2].trim() });
      } else block.marks.push({ line, kind: key as MarkKind, value });
      return;
    }
    block = undefined;
    out.prose++;
  });
  return out;
}

/** A line of the text this call adds: where in the reply it came from, when it did. */
interface Added {
  text: string;
  from: number | undefined;
}

const bare = (line: string): string => line.replace(/^line \d+: /, '');

/** The marks of one finding as the indented `rests on:` lines the critic's block form reads, in the reply's order, each value once. */
function blockLines(marks: ReplyMark[]): Added[] {
  const seen = new Set<string>();
  const out: Added[] = [];
  for (const m of marks) {
    const value = m.kind === 'restsOn' ? m.value : `${m.kind}: ${m.value}`;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push({ text: `   rests on: ${value}`, from: m.line });
  }
  return out;
}

/**
 * The record with `reply` appended as its next round, or the faults that stop it. `kind` is the record (`approach` or `plan`, version 1). With no record text the file starts with `Round record: 1`; a record that is no round record,
 * or whose own lines are unreadable, is refused before anything is added. The text is returned only when it parses back (`parseRounds`) with no unreadable line, the host's `check` finds nothing, and the round it holds is the one that was
 * asked for: the same findings, numbered from 1, each `open` (a Nice `deferred`), so a line that swallowed the lines after it cannot go unnoticed.
 */
export function appendRound(kind: RoundKind, recordText: string | undefined, replyText: string, opts: AppendOptions): AppendResult {
  const scan = scanReply(replyText);
  const base = recordText === undefined || recordText.trim() === '' ? '' : recordText.endsWith('\n') ? recordText : recordText + '\n';
  const before = base === '' ? undefined : parseRounds(opts.file, base, kind);
  if (before !== undefined) {
    if (!before.versioned) {
      return { faults: [{ line: 1, of: 'record', reason: 'the record has no "Round record: 1" line above its first heading, so it is no round record this command can add to' }] };
    }
    if (before.unreadable.length > 0) {
      return { faults: before.unreadable.map((u) => ({ line: u.line, of: 'record' as const, reason: bare(u.reason) })) };
    }
  }

  const kept: ReplyFinding[] = [];
  let nice = 0;
  for (const f of scan.findings) {
    const risky = f.marks.some((m) => m.kind === 'risk');
    if (f.severity === 'Nice' && opts.noNice && !risky) nice++;
    else kept.push(f);
  }
  const faults = [...scan.faults];
  if (scan.none !== undefined && kept.length > 0) faults.push({ line: scan.none, of: 'reply', reason: 'the reply says No findings and lists findings' });
  if (scan.none === undefined && scan.findings.length === 0 && faults.length === 0) {
    faults.push({ line: 1, of: 'reply', reason: 'the reply holds no finding and no "No findings" line' });
  }

  const round = (before?.cycles[before.cycles.length - 1]?.rounds.length ?? 0) + 1;
  const added: Added[] = [];
  if (before === undefined) added.push({ text: 'Round record: 1', from: undefined }, { text: '', from: undefined });
  else added.push({ text: '', from: undefined });
  added.push({ text: `## Round ${round} (${round === 1 ? 'whole' : 'diff'})`, from: undefined }, { text: '', from: undefined });
  const expected: { n: number; severity: Severity; state: 'open' | 'deferred'; line: number }[] = [];
  kept.forEach((f, k) => {
    const risky = f.marks.some((m) => m.kind === 'risk');
    const state = f.severity === 'Nice' && !risky ? 'deferred' : 'open';
    expected.push({ n: k + 1, severity: f.severity, state, line: f.line });
    const lines = [{ text: `${k + 1}. ${f.severity} — ${f.text} — ${state}`, from: f.line }, ...blockLines(f.marks)];
    for (const l of lines) {
      if (unclosedComment(l.text)) faults.push({ line: l.from ?? f.line, of: 'reply', reason: 'a line that opens an HTML comment it does not close would hide every later line of the record' });
    }
    added.push(...lines);
  });
  if (kept.length === 0) added.push({ text: 'No findings', from: scan.none });
  if (faults.length > 0) return { faults: dedupe(faults) };

  const start = base === '' ? 1 : base.split('\n').length; // the record line the first added line takes
  const text = base + added.map((l) => l.text).join('\n') + '\n';
  const rec = parseRounds(opts.file, text, kind);
  const mapped = (line: number, reason: string): AppendFault => {
    const at = line - start;
    const src = at >= 0 && at < added.length ? added[at] : undefined;
    return src?.from === undefined ? { line, of: 'record', reason: bare(reason) } : { line: src.from, of: 'reply', reason: bare(reason) };
  };
  const found = [...rec.unreadable.map((u) => mapped(u.line, u.reason)), ...(opts.check?.(rec) ?? []).map((p) => mapped(p.line, p.reason))];
  const last = rec.cycles[rec.cycles.length - 1]?.rounds[rec.cycles[rec.cycles.length - 1].rounds.length - 1];
  const read = last?.findings ?? [];
  const same = last !== undefined && read.length === expected.length && read.every((f, k) => f.n === expected[k].n && f.severity === expected[k].severity && f.state === expected[k].state) && last.noFindings === (kept.length === 0);
  if (!same && found.length === 0) {
    const at = expected.find((e, k) => read[k] === undefined || read[k].n !== e.n || read[k].severity !== e.severity || read[k].state !== e.state);
    found.push({ line: at?.line ?? 1, of: 'reply', reason: 'the round does not read back from the record as the reply was written' });
  }
  if (found.length > 0) return { faults: dedupe(found) };
  return { text, round, findings: kept.length, niceNotWritten: nice, proseSkipped: scan.prose };
}

/** The faults once each, reply faults and record faults in line order. */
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
