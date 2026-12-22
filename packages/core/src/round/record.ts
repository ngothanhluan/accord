// ST-LN-17: review.md and plan-review.md read as round records. Pure string work, no git.
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, scan, stripHtmlComments } from '../load/sections.js';
import { printable } from '../product/lines.js';
import { parseDelivered, RULE_ID } from '../product/rules.js';
import { placeText, splitPlace } from './place.js';
import { parseRepoTip, REPO_TIP_START } from './repo-tip.js';
import type { Line, RecordedRound, RoundCycle, RoundFinding, RoundRecord, Severity } from '../model/snapshot.js';

export const ROUND_RECORD_LINE = 'Round record: 1';
export const ROUND_RECORD_LINE_2 = 'Round record: 2';

const ROUND = /^round(?:\s+([0-9]+)\b.*)?$/;
const RETURN = /^return from verify(?:\s+(\S+))?$/i;
const CLOSED = /^closed\b/;
// ST-LN-57: a version 2 heading as headingKey writes it: the head, then at most one mark.
const HEADING_2 = /^round [0-9]+ head ([0-9a-f]{7,40})(?: \((added code round 1|final review)\))?$/;
const SHA = /^[0-9a-f]{7,40}$/i;
// ST-LN-36 D-05 (3): a version 2 round's security line, after at most one list marker: `Security: no pattern matched` or `Security: lens security ran[ <text>]`.
const SECURITY_LINE = /^(?:[-*]\s+)?security:(.*)$/i;
// Phase 11 D-05: a version 2 review round's lens line, after at most one list marker: `Lens: <name> ran`, the name by the lens name rule; any other `Lens:` line is kept as unread.
const LENS_LINE = /^(?:[-*]\s+)?lens:\s*(.*)$/i;
// A `### Lens <name>` heading inside a round, the line `accord record round --lens` writes above the findings of that lens; the writer reads it with this same pattern, and the name is the lens name rule's (lower-case letters, digits and hyphens). Any other heading of three to six `#` ends the stretch it covers.
export const LENS_HEADING = /^### Lens ([a-z0-9][a-z0-9-]*)$/;
const ANY_HEADING = /^#{3,6} /;
// GitHub #521: a version 2 review round's answer on an approach risk the owner accepted, after at most one list marker; any other line that starts `Approach risk` is kept as unread. Case does not matter, as for the Security line.
export const APPROACH_RISK_START = /^(?:[-*]\s+)?approach risk\b/i;
// The place is `<path>:<line>` or a line range `<path>:<a>-<b>`; the answer is kept only when approachRiskPlace reads it (b not below a).
const APPROACH_RISK_LINE = /^(?:[-*]\s+)?approach risk ([1-9][0-9]*)\.([1-9][0-9]*)(?: cycle ([1-9][0-9]*))?: (holds|does not hold) — (\S+:[1-9][0-9]*(?:-[1-9][0-9]*)?)$/i;
const APPROACH_RISK_PLACE = /^(\S+):([1-9][0-9]*)(?:-([1-9][0-9]*))?$/;

/**
 * GitHub #521: the file and line an approach-risk answer's place cites, as the place check reads it: `<path>:<a>` gives line a, a range `<path>:<a>-<b>` with b not below a gives its last line b, so the whole range must lie
 * inside the file. Anything else (a line 0, b below a, no line) gives undefined. The rule (approachRiskProblems) and the host's place fact both key the place through this one function.
 */
export function approachRiskPlace(place: string): { file: string; line: number } | undefined {
  const m = APPROACH_RISK_PLACE.exec(place);
  if (m === null) return undefined;
  const first = Number(m[2]);
  const last = m[3] === undefined ? first : Number(m[3]);
  return last < first ? undefined : { file: m[1], line: last };
}
// GitHub #523: a version 2 review round's answer on whether the slice is safe to merge alone, read as the approach-risk line is; any other line that starts `Safe alone:` is kept as unread.
const SAFE_ALONE_START = /^(?:[-*]\s+)?safe alone:/i;
const SAFE_ALONE_LINE = /^(?:[-*]\s+)?safe alone: (yes|no) — (\S.*)$/i;
const LENS_RAN = /^([a-z0-9][a-z0-9-]*) ran$/;
// The rules a round's package delivered, a line the host writes (accord record round) after the findings: `Delivered: <rule id> <hash>[; ...]`, read by parseDelivered; only a plan or approach record or a version 2 review record holds it.
const DELIVERED_LINE = /^(?:[-*]\s+)?Delivered:/;
// ST-LN-57: the version 2 finding line, read from the end (see parseFindingV2).
const FINDING_2 = /^(Must|Should|Nice) ([1-9][0-9]*)(?: \[(?:patch|plan-gap|intent-gap)\])?: (\S.*)$/i;
const STATE = /^(open|deferred|fixed in [0-9a-f]{7,40})$/;
const VERDICT = /^verdict:\s*(\S+)(.*)$/;
const QUOTED = /^\s+".*\S.*"\s*$/;
const HEAD_NOISE = /^(?:[-*+>]\s+|\d+[.)]\s*|[*_~`]+|[([]\s*)/;
const SEVERITY = new Map<string, Severity>([['must', 'Must'], ['should', 'Should'], ['nice', 'Nice']]);
// What follows a severity word when the writer could not decide: another separator, or a second severity.
const DOUBTFUL = /^\s*(?:[/|?]|(?:or|and)\s+(?:must|should|nice)\b)/i;

const dequote = (v: string): string => (v.length >= 2 && v.startsWith('`') && v.endsWith('`') ? v.slice(1, -1) : v);

// ST-LN-91 rounds 5 and 6 (owner decisions 2026-11-13): a risk is read structurally and never searched for in prose. A plan or approach line is read as segments split on ' — ' only (a hyphen,
// two hyphens or an en dash is part of the text of a state, a reason, a test or a command). The finding's mark slot is a segment after the finding's text, or, in the critic's block, a line
// under the finding that is indented deeper than it and whose key is `rests on`. A segment or line is a RISK SLOT when its key is `risk`, `risks` or `rests on` (markup, a bullet and a
// separator allowed around it) and its value is a security or data-loss kind written some way: right (`risk: security`, any letter case) or wrong (`risks: security`, `data_loss`, backticks,
// quotes, another hyphen, a comma, a semicolon, a full stop). A risk slot is read when readMark parses it; one that does not parse is a record problem. A value that is no such kind
// (`risk: none`, `risk: low`, `risk: a partial file is left on a crash`, `rests on: ac1`) is prose, as is every word anywhere else.
const MARKUP = '[\\s`\'"*_()[\\]]*';
const DASHES = '\\u2010-\\u2015\\u2212-';
const SLOT_HEAD = new RegExp(`^${MARKUP}(?:rests on\\s*[:;=]?\\s*${MARKUP})?risks?[\\s,:;=_${DASHES}]*${MARKUP}`, 'i');
// ST-LN-91 round 8 VR-CR-01: up to three letter runs, each pair separated by one to three non-letters, after any leading non-letters: `data/loss`, `secu-rity`, `securi ty` and `.security` all join to a kind.
const KIND_WORDS = /^[^a-z]*([a-z]+)(?:[^a-z]{1,3}([a-z]+))?(?:[^a-z]{1,3}([a-z]+))?/;

/** True when `a` is `b` or differs from it by one letter: a substitution, an insertion, a deletion or two letters swapped. */
function oneOff(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  if (x.length === y.length) return x.slice(1) === y.slice(1) || (x.length >= 2 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
  return (x.length > y.length ? x.slice(1) === y : y.slice(1) === x);
}

/**
 * A value that starts with a security or data-loss kind, written right or off by one edit (`security`, `secrity`, `data-loss`, `data_loss`, `dataloss`, `data lost`, `data/loss`, `secu-rity`); `none`, `low` and a sentence are no kind.
 * ST-LN-91 round 7 CR-01 and round 8 VR-CR-01: the distance is measured over the whole kind string, the `data` part included, so `date-loss`, `dta-loss` and `data-los` are one edit off `data-loss` as `secrity` is
 * off `security`; the first one, two or three letter runs are joined, whatever up to three non-letters separate them, so a separator inside a word or another one between the words changes nothing.
 */
function kindLike(value: string): boolean {
  return kindReading(value) === 'kind';
}

/** `kind` when the value is a kind written some way, `sentence` when it starts with the kind words and then goes on as a sentence (prose), and undefined when it does not start with a kind. */
function kindReading(value: string): 'kind' | 'sentence' | undefined {
  const lower = value.toLowerCase();
  const m = KIND_WORDS.exec(lower);
  if (m === null) return undefined;
  const words = [m[1], m[2], m[3]].filter((w): w is string => w !== undefined);
  let joined = '';
  let started = false;
  for (let k = 1; k <= words.length; k++) {
    joined += words[k - 1];
    if (!oneOff(joined, 'security') && !oneOff(joined, 'dataloss')) continue;
    started = true;
    // BUG-LN-22 WR-01: the kind words, with markup or punctuation around them, at most one more word (`Security risk`, `security issue`) or punctuation straight after them (`security: tokens reach the log`, `data-loss, the file is
    // overwritten`) are a mark slot: a kind written or annotated wrong, which fails closed. A value that goes on past the kind into two words or more with no punctuation between (`risk: security is unaffected by this change`)
    // is a sentence, which is prose, as `risk: none` is: the group-1 decisions read a risk from the mark slot only, and fail closed on a kind written wrong, never on a sentence.
    const upto = new RegExp(`^[^a-z]*[a-z]+(?:[^a-z]{1,3}[a-z]+){${k - 1}}`).exec(lower)![0];
    const rest = lower.slice(upto.length);
    if ((rest.match(/[a-z]+/g) ?? []).length <= 1 || /^\s*[^a-z\s]/.test(rest)) return 'kind';
  }
  return started ? 'sentence' : undefined;
}

/** The words that open what a warning says about an old sentence-form risk value; `accord round` tells that warning from the others by them. */
export const SENTENCE_RISK_WORDS = ' is a sentence, so it reads as no risk mark';

/** What a warning says about one old sentence-form risk value: it reads as no risk mark, and what to write instead. The value is a record author's text and goes to the terminal, so its control and invisible characters are spaces. */
export const sentenceRiskReason = (value: string): string => `risk: ${printable(value)}${SENTENCE_RISK_WORDS}; write the kind alone, as risk: data-loss, and the reason in the finding`;

/** A finding line of a critic record, with its list marker and number cut off: a severity word comes first. */
const FINDING_START = /^(?:[1-9][0-9]*[.)]\s+)?(?:must|should|nice)\b/i;

/**
 * The lines of a plan or approach record whose `risk:` segment starts with a security or data-loss kind and goes on as a sentence (`risk: data-loss when the old file is overwritten`), with that value. The reader takes such a
 * segment as prose, so the finding reads as having no risk mark and approval is not held; a record written before the mark was a kind alone may hold one. Lines in a fence or an HTML comment are not read. The kind test is
 * the reader's own (`kindReading`), so a value it reads as a kind (`risk: data-loss`, `risk: security: tokens reach the log`) and one that is no kind (`risk: none`) give nothing.
 */
export function sentenceRiskLines(text: string): { line: number; value: string }[] {
  const normal = normaliseText(text);
  const { fences } = scan(normal, 0);
  const all: Line[] = normal.split('\n').map((t, i) => ({ line: i + 1, text: t }));
  const visible = stripHtmlComments(all.filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close)));
  const out: { line: number; value: string }[] = [];
  for (const l of visible) {
    const t = l.text.trim().replace(/^[-*+] /, '');
    if (!FINDING_START.test(t)) continue;
    const segs = splitDashes(t.replace(/^[1-9][0-9]*[.)]\s+/, ''));
    for (const seg of segs.slice(SEVERITY_ONLY.test(segs[0]) ? 2 : 1)) {
      const slot = SLOT_HEAD.exec(seg.trim());
      if (slot === null) continue;
      const value = seg.trim().slice(slot[0].length);
      if (kindReading(value) === 'sentence') out.push({ line: l.line, value: value.trim() });
    }
  }
  return out;
}

/** A segment or block line that sits in a risk slot, whether or not its value parses. */
function inMarkSlot(seg: string): boolean {
  const head = SLOT_HEAD.exec(seg);
  return head !== null && kindLike(seg.slice(head[0].length));
}
/** A trailing segment that has a mark key and a value that is no kind: no mark and no state, so the state is read from the segment before it (`fixed — risk: none`). */
const NEUTRAL_MARK = new RegExp(`^${MARKUP}(?:risks?|rests on)\\s*[:;=]`, 'i');
const isNeutral = (seg: string): boolean => NEUTRAL_MARK.test(seg) && !inMarkSlot(seg);
/** A block line is a mark slot only when its key is `rests on`, as agents/critic.md prints it; every other line under a finding is a note, which is prose. */
const BLOCK_KEY = new RegExp(`^${MARKUP}rests on\\b`, 'i');

/** A segment that is nothing but a severity word: the finding's text is then the next segment (` — `), else it is inside this one (`Must: <text>`, `Must - <text>`, `Must – <text>`). */
const SEVERITY_ONLY = /^[^A-Za-z]*(?:must|should|nice)\b[^A-Za-z0-9]*$/i;

const indentOf = (text: string): number => text.length - text.trimStart().length;

/** Split a line on ' — ' outside double quotes and backticks; a quote with no closing twin is plain text. */
function splitDashes(line: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (let i = 0; i < line.length; ) {
    const c = line[i];
    if ((c === '"' || c === '`') && line.indexOf(c, i + 1) !== -1) {
      i = line.indexOf(c, i + 1) + 1;
    } else if (line.startsWith(' — ', i)) {
      parts.push(line.slice(from, i));
      i += 3;
      from = i;
    } else {
      i++;
    }
  }
  parts.push(line.slice(from));
  return parts;
}

type Mark = Pick<RoundFinding, 'carried' | 'risk' | 'test' | 'command' | 'restsOn' | 'checked' | 'addressed' | 'notAddressed' | 'lens' | 'kind' | 'judge' | 'owner'>;

// ST-LN-56 D-08: one place a fix checked, `<path>` or `<path>:<line>`, the path in backticks when it holds a space; no colon in a path, so `src/a.ts:abc` is no place. A place in another repository of a slice
// is written `<name>:<path>` or `<name>:<path>:<line>` (splitPlace); every place of this file is read through it.

/** A path that names no place: `none`, `n/a`, `-`, `tbd` in any letter case, or a template slot such as `<path>`. */
const NO_PLACE = /^(?:none|n\/a|-|tbd|<.*>)$/i;

/** The `checked:` list of a version 2 finding: comma-separated places, at least one, each well formed and none a placeholder; undefined when any part is not (the whole mark is then unread). */
export function readPlaces(list: string): string[] | undefined {
  const places = list.split(',').map((p) => splitPlace(p.trim()));
  if (places.some((p) => p === undefined || NO_PLACE.test(p.path))) return undefined;
  return places.map((p) => (p!.repo === undefined ? `${p!.path}${p!.line === undefined ? '' : ':' + p!.line}` : placeText(p!)));
}

/**
 * One trailing segment as a mark, or undefined when it is none. `review` (the version 2 review finding line only) adds the three marks of ST-LN-56 D-08 and D-10 and the lens mark of Phase 11 D-06, so a version 1 plan or
 * approach line reads exactly as before.
 */
function readMark(seg: string, review = false, answers = false): Mark | undefined {
  let m: RegExpExecArray | null;
  // The judge's verdict mark and the owner's words on a risk finding the judge dropped, read only for a record parsed with its answers (parseRounds); a mark of an older reading is no mark.
  if (review && answers) {
    if ((m = /^judge: (holds|unclear)$/.exec(seg))) return { judge: m[1] as 'holds' | 'unclear' };
    if ((m = /^owner: "(.*\S.*)"$/.exec(seg))) return { owner: m[1] };
  }
  if (review) {
    if ((m = /^checked: (\S.*)$/.exec(seg))) {
      const checked = readPlaces(m[1]);
      return checked === undefined ? undefined : { checked };
    }
    if ((m = /^(not )?addressed: (\S.*)$/.exec(seg))) {
      const at = splitPlace(m[2]);
      if (at === undefined || at.line === undefined) return undefined;
      const where = { ...(at.repo === undefined ? {} : { repo: at.repo }), file: at.path, line: at.line };
      return m[1] === undefined ? { addressed: where } : { notAddressed: where };
    }
    // The lens a team lens's finding belongs to, by the lens name rule; whether it is honoured is decided by lensMode (round/lens.ts), never here.
    if ((m = /^lens: ([a-z0-9][a-z0-9-]*)$/.exec(seg))) return { lens: m[1] };
    // The kind of the finding, one id of the syntax of round/kinds.ts; whether it is on the list is decided there, never here.
    if ((m = /^kind: ([a-z0-9][a-z0-9-]*(?::[a-z0-9][a-z0-9-]*)?)$/.exec(seg))) return { kind: m[1] };
  }
  if ((m = /^carried from ([1-9][0-9]*)\.([1-9][0-9]*)$/.exec(seg))) return { carried: { round: Number(m[1]), n: Number(m[2]) } };
  // ST-LN-91 CR-01: the critic's template has the session copy `rests on: risk: security`; the letter case is the writer's.
  if ((m = /^(?:rests on:\s*)?risk:\s*(data-loss|security)$/i.exec(seg))) return { risk: m[1].toLowerCase() as 'data-loss' | 'security' };
  // The critic's block prints each alternative after `rests on:`, so `rests on: test: <id>` and `rests on: command: <command>` read as the bare marks do.
  if ((m = /^(?:rests on:\s*)?test: (\S.*)$/.exec(seg))) return { test: dequote(m[1]) };
  if ((m = /^(?:rests on:\s*)?command: (\S.*)$/.exec(seg))) return { command: dequote(m[1]) };
  if ((m = /^rests on: (ac-[1-9][0-9]*)$/.exec(seg))) return { restsOn: { kind: 'ac', ref: m[1] } };
  if ((m = /^rests on: (D-[0-9]{2,})$/.exec(seg))) return { restsOn: { kind: 'decision', ref: m[1] } };
  if ((m = /^rests on: (Veto|Correction|Intent|Understood|Done when) "(.*\S.*)"$/.exec(seg))) {
    return { restsOn: { kind: m[1] as 'Veto' | 'Correction' | 'Intent' | 'Understood' | 'Done when', ref: m[2] } };
  }
  // A rule of the business rules the round's package delivered (the ground holds only against the record's own Delivered lines), and a refusal the team keeps in a Rejected line, quoted.
  if ((m = /^rests on: rule (\S+)$/.exec(seg)) && RULE_ID.test(m[1])) return { restsOn: { kind: 'rule', ref: m[1] } };
  if ((m = /^rests on: Rejected "(.*\S.*)"$/.exec(seg))) return { restsOn: { kind: 'Rejected', ref: m[1] } };
  return undefined;
}

/**
 * ST-LN-91 D-11: a version 1 plan or approach finding line `<n>. <Severity> — <finding> — <state>[ — <mark>]…`, read strictly (round 4): the separator is ' — ' only. The number, the state
 * (open and unverified read as open; `fixed`, `withdrawn[: <reason>]`, `repeated as <r>.<n>` and `owner: "..."` are closed states, each the whole segment), a `repeats <r>.<n>:` carry and the
 * trailing marks are read only when the line has them; a line that splits no further gives nothing, so it reads as before. `markUnread` holds the segments after the finding's text that sit in a mark slot and do not parse.
 */
function readFindingV1(text: string): Partial<Omit<RoundFinding, 'severity' | 'line' | 'text'>> & { markUnread?: string[] } {
  let t = text.trim().replace(/^[-*+] /, '');
  const out: Partial<Omit<RoundFinding, 'severity' | 'line' | 'text'>> & { markUnread?: string[] } = {};
  const num = /^([1-9][0-9]*)[.)]\s+/.exec(t);
  if (num !== null) {
    out.n = Number(num[1]);
    t = t.slice(num[0].length);
  }
  const segs = splitDashes(t);
  // ST-LN-91 round 6 CR-01: the segments before `head` are the severity word and the finding's text; the state and the marks come after them. The text is `segs[1]` after `Must — `
  // and the tail of `segs[0]` after `Must: `, `Must - ` or `Must – ` (the severity is no segment of its own there), so the position comes from the line, not from a fixed index.
  const head = SEVERITY_ONLY.test(segs[0]) ? 2 : 1;
  const marks: Mark = {};
  while (segs.length > head) {
    const last = segs[segs.length - 1].trim();
    const mark = readMark(last);
    if (mark === undefined) {
      if (!isNeutral(last)) break;
      segs.pop(); // ST-LN-91 round 6 WR-01: `risk: none`, `risk: <words>` or `rests on: <no ground>` after the state is neither a mark nor the state
      continue;
    }
    const [kind] = Object.keys(mark) as (keyof Mark)[];
    if (marks[kind] !== undefined) break; // a second mark of one kind is text of the finding
    Object.assign(marks, mark);
    segs.pop();
  }
  // A risk mark written before the state (`<finding> — risk: security — open`) is read too; its segment is taken out.
  for (let k = segs.length - 2; k >= head && marks.risk === undefined; k--) {
    const mark = readMark(segs[k].trim());
    if (mark?.risk !== undefined) {
      marks.risk = mark.risk;
      segs.splice(k, 1);
    }
  }
  if (segs.length > head) {
    const state = segs[segs.length - 1].trim();
    // An `unverified: <reason>` whose reason holds ' — ' is cut into segments; none of them is a state that closes the finding.
    if (segs.slice(head, -1).some((x) => /^unverified\b/.test(x.trim()))) out.state = 'open';
    else if (/^deferred\b/.test(state)) out.state = 'deferred';
    else if (/^(?:open|unverified)\b/.test(state)) out.state = 'open';
    else if (state === 'fixed') out.state = 'fixed';
    // critique.md: the states that close a finding with no fix: the critic's `withdrawn:`, a later round's `repeats`, the owner's drop.
    else if (/^withdrawn(?::.*)?$/.test(state)) out.state = 'withdrawn';
    else if (/^repeated as\b/.test(state)) {
      out.state = 'repeated';
      const to = /^repeated as ([1-9][0-9]*)\.([1-9][0-9]*)\s*$/.exec(state);
      if (to !== null) out.repeatedAs = { round: Number(to[1]), n: Number(to[2]) };
    }
    // The owner's drop needs the owner's words: a bare `owner:` closes nothing and reads as open.
    else if (/^owner:\s*".*\S.*"\s*$/.test(state)) out.state = 'owner';
    // Phase 10 D-14: the planner's `does not hold: <path>:<line>`. A segment that names no readable place is still the state, with no place: a record problem from DOES_NOT_HOLD_FROM, an open finding before it (round/answers.ts).
    else if (/^does not hold\b/.test(state)) {
      out.state = 'notHeld';
      const at = /^does not hold:\s*(\S.*)$/.exec(state);
      const place = at === null ? undefined : splitPlace(at[1].trim());
      if (place !== undefined && place.line !== undefined && !NO_PLACE.test(place.path)) out.notHeld = { ...(place.repo === undefined ? {} : { repo: place.repo }), file: place.path, line: place.line };
    }
    // Phase 10 D-15: `accepted risk: <why>`; with no reason it is the state with no `why` (a record problem from ACCEPTED_RISK_FROM, an open finding before it).
    else if (/^accepted risk\b/.test(state)) {
      out.state = 'accepted';
      const why = /^accepted risk:\s*(\S.*)$/.exec(state);
      if (why !== null) out.why = why[1].trim();
    }
  }
  // A mark slot whose value does not parse: a segment after the finding's text that starts with a mark key and is no mark read. Words anywhere else are prose.
  const unread = segs.slice(head).map((x) => x.trim()).filter((x) => inMarkSlot(x) && readMark(x) === undefined);
  if (unread.length > 0) out.markUnread = unread;
  const repeats = /^repeats ([1-9][0-9]*)\.([1-9][0-9]*):/.exec(t.replace(/^[^A-Za-z]*(?:must|should|nice)\b[^A-Za-z0-9]*/i, ''));
  if (marks.carried === undefined && repeats !== null) marks.carried = { round: Number(repeats[1]), n: Number(repeats[2]) };
  return { ...out, ...marks };
}

/** A version 2 finding line: `<Severity> <n>[ [class]]: <finding> — <location> — <state>[ — <mark>]…`, read from the end. */
// Phase 10 D-15: the version 2 states that close a review finding without a fix, each one ` — ` segment (its text holds no ` — `).
const ACCEPTED_2 = /^accepted risk: (\S.*)$/;
const AMBIGUOUS_2 = /^ambiguous ac-([1-9][0-9]*): built "(.*\S.*)"$/;
// Phase 10 D-11: `dropped by judge: <path>:<line> "<evidence>"`, the place that shows the finding false and the judge's evidence, a quoted sentence that holds no ' — '.
const DROPPED_2 = /^dropped by judge: ((?:[a-z][a-z0-9-]+:)?(?:`[^`]+`|[^\s,`:]+):[1-9][0-9]*) "((?:(?! — ).)*\S(?:(?! — ).)*)"$/;

function parseFindingV2(line: string, answers: boolean): Omit<RoundFinding, 'line' | 'text'> | undefined {
  const head = FINDING_2.exec(line);
  if (head === null) return undefined;
  const segs = splitDashes(head[3]);
  const marks: Mark = {};
  while (segs.length > 2) {
    const mark = readMark(segs[segs.length - 1].trim(), true, answers);
    if (mark === undefined) break;
    const [kind] = Object.keys(mark) as (keyof Mark)[];
    if (marks[kind] !== undefined) return undefined; // each kind at most once
    Object.assign(marks, mark);
    segs.pop();
  }
  if (marks.addressed !== undefined && marks.notAddressed !== undefined) return undefined; // a fix is addressed or it is not (ST-LN-56 D-10): the line is a record problem
  if (segs.length < 3) return undefined;
  const stateText = segs[segs.length - 1].trim();
  const state = STATE.exec(stateText);
  const accepted = answers ? ACCEPTED_2.exec(stateText) : null;
  const ambiguous = answers ? AMBIGUOUS_2.exec(stateText) : null;
  const droppedAt = answers ? DROPPED_2.exec(stateText) : null;
  const droppedPlace = droppedAt === null ? undefined : splitPlace(droppedAt[1]);
  const dropped = droppedPlace === undefined || droppedPlace.line === undefined ? null : droppedAt;
  const where = segs[segs.length - 2].trim();
  if (state === null && accepted === null && ambiguous === null && dropped === null) return undefined;
  if (dropped !== null && NO_PLACE.test(droppedPlace!.path)) return undefined; // a placeholder is no place
  const loc = where === 'none' ? undefined : splitPlace(where, 'location');
  if (where !== 'none' && loc === undefined) return undefined;
  const file = loc?.path;
  if (segs.slice(0, -2).join('').trim() === '') return undefined;
  return {
    severity: SEVERITY.get(head[1].toLowerCase())!,
    n: Number(head[2]),
    ...(file !== undefined ? { file } : {}),
    ...(loc?.repo !== undefined ? { repo: loc.repo } : {}),
    ...(accepted !== null
      ? { state: 'accepted' as const, why: accepted[1].trim() }
      : ambiguous !== null
        ? { state: 'ambiguous' as const, ambiguous: { ac: Number(ambiguous[1]), reading: ambiguous[2] } }
        : dropped !== null
          ? { state: 'dropped' as const, dropped: { ...(droppedPlace!.repo === undefined ? {} : { repo: droppedPlace!.repo }), file: droppedPlace!.path, line: droppedPlace!.line!, evidence: dropped[2] } }
          : { state: state![1].startsWith('fixed') ? ('fixed' as const) : (state![1] as 'open' | 'deferred') }),
    ...marks,
  };
}

/** A finding line cut where one answer can replace it (round/write.ts): everything before the state, the state, the trailing marks as written, and the finding's text. */
export interface CutFinding {
  /** The line up to and including the ` — ` before the state (the severity, number and class of a version 2 line included). */
  before: string;
  /** The state segment as written, trimmed. */
  state: string;
  /** The trailing marks (and, in a version 1 line, the neutral `risk: none` segments) in line order, as written; `key` is the field the reader stores a mark in. */
  marks: { raw: string; key: string | undefined }[];
  /** The finding's text, with its separators as written. */
  text: string;
}

/**
 * Phase 10 D-14: one finding line of a plan, approach or review record cut the way the reader reads it, so a writer replaces the state or one mark and leaves every other byte of the line. `review` is the version 2 review line,
 * otherwise the critic's version 1 line. Undefined when the reader would not read the line as a finding with a state (it would be unreadable, or have no state): the writer never edits such a line.
 */
export function cutFinding(line: string, review: boolean): CutFinding | undefined {
  const text = line.replace(/\s+$/, '');
  const marks: CutFinding['marks'] = [];
  const kinds = new Set<string>();
  if (review) {
    const m = /^(\s*(?:[-*+] )?)((?:Must|Should|Nice) [1-9][0-9]*(?: \[(?:patch|plan-gap|intent-gap)\])?: )(\S.*)$/i.exec(text);
    if (m === null) return undefined;
    const segs = splitDashes(m[3]);
    while (segs.length > 2) {
      const raw = segs[segs.length - 1].trim();
      const mark = readMark(raw, true, true);
      if (mark === undefined) break;
      const [key] = Object.keys(mark);
      if (kinds.has(key)) return undefined; // each kind at most once: the reader refuses the line
      kinds.add(key);
      marks.unshift({ raw, key });
      segs.pop();
    }
    if (segs.length < 3) return undefined;
    const state = segs.pop()!.trim();
    const where = segs.pop()!;
    return { before: m[1] + m[2] + [...segs, where, ''].join(' — '), state, marks, text: segs.join(' — ') };
  }
  const m = /^(\s*(?:[-*+] )?(?:[1-9][0-9]*[.)]\s+)?)(\S.*)$/.exec(text);
  if (m === null) return undefined;
  const segs = splitDashes(m[2]);
  const head = SEVERITY_ONLY.test(segs[0]) ? 2 : 1;
  while (segs.length > head) {
    const raw = segs[segs.length - 1].trim();
    const mark = readMark(raw);
    if (mark === undefined) {
      if (!isNeutral(raw)) break;
      marks.unshift({ raw, key: undefined });
      segs.pop();
      continue;
    }
    const [key] = Object.keys(mark);
    if (kinds.has(key)) break; // a second mark of one kind is text of the finding
    kinds.add(key);
    marks.unshift({ raw, key });
    segs.pop();
  }
  if (segs.length <= head) return undefined;
  const state = segs.pop()!.trim();
  return { before: m[1] + [...segs, ''].join(' — '), state, marks, text: segs.join(' — ').replace(/^[^A-Za-z]*(?:must|should|nice)\b[^A-Za-z0-9]*/i, '') };
}

/** The preamble Ruling on an open cycle: the cycle holds a round and none of its verdicts has a line after its last round's heading line. */
export function cycleOpen(cycle: RoundCycle): boolean {
  const last = cycle.rounds[cycle.rounds.length - 1];
  return last !== undefined && !cycle.verdicts.some((v) => v.line > last.line);
}

type Read =
  | { kind: 'prose' }
  | { kind: 'verdict'; value: string; quoted: boolean }
  | { kind: 'none' }
  | { kind: 'finding'; severity: Severity }
  | { kind: 'unreadable'; reason: string };

function readLine(text: string): Read {
  const trimmed = text.trim();
  const v = VERDICT.exec(trimmed);
  if (v) return { kind: 'verdict', value: v[1], quoted: v[1] === 'accepted-by-owner' && QUOTED.test(v[2]) };
  let head = trimmed;
  for (let m = HEAD_NOISE.exec(head); m; m = HEAD_NOISE.exec(head)) head = head.slice(m[0].length);
  if (/^no findings\b/i.test(head)) return { kind: 'none' };
  const word = /^[A-Za-z]+/.exec(head)?.[0];
  const severity = word === undefined ? undefined : SEVERITY.get(word.toLowerCase());
  if (severity === undefined) return { kind: 'prose' };
  const rest = head.slice(word!.length).replace(/^[*_~`)\]]+/, '');
  if (rest === '' || DOUBTFUL.test(rest)) {
    return { kind: 'unreadable', reason: `a finding whose severity accord cannot read: "${trimmed}"` };
  }
  return { kind: 'finding', severity };
}

/**
 * Read one review.md or plan-review.md into cycles of rounds; a line accord cannot read is reported, never skipped. Phase 10 D-15, 10-ac-11: a version 2 review record that holds an `accepted risk:` or `ambiguous ac-<n>:` state is read a second
 * time as it was before those states and marks (Phase 10 D-11 adds the judge's), and what that reading could not read is kept as `legacyUnreadable`, which a ticket claimed before their cut-off is refused with (round/answers.ts).
 */
export function parseRounds(file: string, text: string, kind: 'review' | 'plan' | 'approach'): RoundRecord {
  const record = readRounds(file, text, kind, true);
  // Phase 10 D-11: the judge's `dropped by judge:` state and its `judge:` and `owner:` marks are read the same way: the second reading is the one a ticket claimed before their cut-off (the same release as the two answers above) is judged by.
  const answered = record.cycles.some((c) =>
    c.rounds.some((r) => r.findings.some((f) => f.state === 'accepted' || f.state === 'ambiguous' || f.state === 'dropped' || f.judge !== undefined || f.owner !== undefined)),
  );
  const read = kind === 'review' && record.version === 2 && answered ? { ...record, legacyUnreadable: readRounds(file, text, kind, false).unreadable } : record;
  // a plan or approach record only: a review record refuses a risk value that is no kind, so a sentence there is a record problem already
  const sentences = kind === 'review' ? [] : sentenceRiskLines(text);
  return sentences.length === 0 ? read : { ...read, sentenceRisks: sentences };
}

function readRounds(file: string, text: string, kind: 'review' | 'plan' | 'approach', answers: boolean): RoundRecord {
  const normal = normaliseText(text);
  const { sections, fences } = scan(normal, 0);
  const inFence = (n: number) => fences.some((f) => n >= f.open && n <= f.close);
  const all: Line[] = normal.split('\n').map((t, i) => ({ line: i + 1, text: t }));
  // Fenced lines are dropped, then comments are cut from what is left; both across the whole file.
  const visible = new Map(stripHtmlComments(all.filter((l) => !inFence(l.line))).map((l) => [l.line, l.text]));
  const textOf = (n: number) => visible.get(n);

  const firstHeading = sections[0]?.line ?? all.length + 1;
  let versioned = false;
  let version2 = false;
  for (let n = 1; n < firstHeading; n++) {
    const t = textOf(n)?.trim();
    if (t === ROUND_RECORD_LINE) versioned = true;
    else if (kind === 'review' && t === ROUND_RECORD_LINE_2) versioned = version2 = true;
  }

  const unreadable: { line: number; reason: string }[] = [];
  const bad = (line: number, reason: string) => unreadable.push({ line, reason });
  const cycles: RoundCycle[] = [{ line: 1, rounds: [], verdicts: [] }];
  const positions = new Map<RecordedRound, number>();
  const allowed = kind === 'review' ? '(## Round <n>, ## Return from verify <sha>)' : '(## Round <n>, ## Closed)';

  for (const section of sections) {
    let cycle = cycles[cycles.length - 1];
    const key = headingKey(section.heading);
    const shown = `"## ${section.heading}"`;
    let round: RecordedRound | undefined;
    let next: RoundCycle | undefined;
    const m = ROUND.exec(key);
    if (m && m[1] !== undefined) {
      round = { line: section.line, findings: [], noFindings: false };
      if (version2) {
        const h = HEADING_2.exec(key);
        if (h === null) {
          bad(section.line, `line ${section.line}: ${shown} is not ## Round <n> head <sha>, optionally followed by (added code round 1) or (final review)`);
        } else {
          round.head = h[1];
          if (h[2] === 'added code round 1') round.added = true;
          else if (h[2] === 'final review') round.final = true;
        }
      }
      cycle.rounds.push(round);
      positions.set(round, cycle.rounds.length);
    } else if (m) {
      bad(section.line, `line ${section.line}: ${shown} names no round number`);
    } else if (kind === 'review' && RETURN.test(key)) {
      const sha = RETURN.exec(section.heading.trim().replace(/\s+/g, ' '))?.[1];
      const ok = sha !== undefined && SHA.test(sha);
      if (!ok) bad(section.line, `line ${section.line}: "## Return from verify" names no commit sha`);
      cycle = { line: section.line, ...(ok ? { marker: sha } : {}), rounds: [], verdicts: [] };
      cycles.push(cycle);
    } else if (kind !== 'review' && CLOSED.test(key)) {
      cycle.closed = section.line;
      next = { line: section.line + 1, rounds: [], verdicts: [] };
    } else {
      bad(section.line, `line ${section.line}: ${shown} is not a heading a round record holds ${allowed}`);
    }

    // Lines of an unknown heading are still read, against the cycle's last round when there is one.
    const target = round ?? cycle.rounds[cycle.rounds.length - 1];
    // ST-LN-91 rounds 5 and 6: the critic's block is the lines under a finding line that are indented deeper than it. Only a block line whose key is `rests on` is a mark slot: it is read as a
    // segment is (a risk, a ground, a test or a command), and one that is a risk slot and does not parse is kept on its round, where the record problems report it. Every other line, a
    // note that starts `Risk:` included, is prose, read as nothing. A line that is no deeper than the finding and comes with no blank line after it (a lazy continuation of the finding in
    // Markdown) is prose too, unless it is a risk slot: then it is a record problem, never silently ignored (WR-02), because the rendered record shows it on the finding.
    const strict = kind !== 'review' && !version2;
    let lensSection: string | undefined;
    let block: { f: RoundFinding; indent: number } | undefined;
    let lazy = false;
    const unread = (line: number, text: string, lazyLine = false) => {
      if (target !== undefined) (target.markUnread ??= []).push({ line, text: text.length > 160 ? text.slice(0, 157) + '...' : text, ...(lazyLine ? { lazy: true as const } : {}) });
    };
    for (const l of section.lines) {
      const t = textOf(l.line);
      if (t === undefined) continue;
      // The `### Lens <name>` heading a version 2 review round holds: the finding lines after it stand under it, until another heading of three to six `#`.
      if (version2 && kind === 'review' && target !== undefined) {
        const heading = LENS_HEADING.exec(t.trim());
        if (heading !== null) {
          lensSection = heading[1];
          continue;
        }
        if (ANY_HEADING.test(t.trim())) lensSection = undefined;
      }
      // The host's `Delivered:` lines are read first, for every record that holds them; a line that does not read whole names no rule.
      if (target !== undefined && (kind !== 'review' || version2) && DELIVERED_LINE.test(t.trim())) {
        for (const r of parseDelivered([t.trim()])) {
          if (!(target.delivered ?? []).some((x) => x.id === r.id)) (target.delivered ??= []).push(r);
        }
        continue;
      }
      // The host's `Repository tip:` lines, read in the round they stand in; a line that does not read whole names no tip. Read for version 2 review records only.
      if (version2 && kind === 'review' && target !== undefined && REPO_TIP_START.test(t.trim())) {
        const tip = parseRepoTip(t);
        if (tip !== undefined && !(target.tips ?? []).some((x) => x.repo === tip.repo && x.slice === tip.slice)) (target.tips ??= []).push(tip);
        continue;
      }
      // ST-LN-36 D-05 (3): a version 2 review round's `Security:` line is read before the prose return; version 1 and plan or approach records read it as prose.
      const sec = version2 && kind === 'review' && target !== undefined ? SECURITY_LINE.exec(t.trim()) : null;
      if (sec !== null) {
        const value = sec[1].trim();
        if (value === 'no pattern matched') target!.security ??= 'none';
        else if (value === 'lens security ran' || value.startsWith('lens security ran ')) target!.security = 'ran';
        else (target!.securityUnread ??= []).push({ line: l.line, text: t.trim().length > 160 ? t.trim().slice(0, 157) + '...' : t.trim() });
        continue;
      }
      // Phase 11 D-05: the lens line, read in the same place and for the same records as the security line.
      const lens = version2 && kind === 'review' && target !== undefined ? LENS_LINE.exec(t.trim()) : null;
      if (lens !== null) {
        const named = LENS_RAN.exec(lens[1].trim());
        if (named !== null) {
          if (!(target!.lenses ?? []).includes(named[1])) (target!.lenses ??= []).push(named[1]);
        } else (target!.lensUnread ??= []).push({ line: l.line, text: t.trim().length > 160 ? t.trim().slice(0, 157) + '...' : t.trim() });
        continue;
      }
      // GitHub #521: the approach-risk answer, read in the same place and for the same records as the lens line.
      if (version2 && kind === 'review' && target !== undefined && APPROACH_RISK_START.test(t.trim())) {
        const risk = APPROACH_RISK_LINE.exec(t.trim());
        if (risk !== null && approachRiskPlace(risk[5]) !== undefined) (target.approachRisks ??= []).push({ line: l.line, round: Number(risk[1]), n: Number(risk[2]), cycle: risk[3] === undefined ? 1 : Number(risk[3]), holds: risk[4].toLowerCase() === 'holds', place: risk[5] });
        else (target.approachRiskUnread ??= []).push({ line: l.line, text: t.trim().length > 160 ? t.trim().slice(0, 157) + '...' : t.trim() });
        continue;
      }
      // GitHub #523: the safe-alone answer, read in the same place and for the same records as the approach-risk line.
      if (version2 && kind === 'review' && target !== undefined && SAFE_ALONE_START.test(t.trim())) {
        const alone = SAFE_ALONE_LINE.exec(t.trim());
        if (alone !== null) (target.safeAlone ??= []).push({ line: l.line, value: alone[1].toLowerCase() === 'yes' ? 'yes' : 'no', reason: alone[2].trim() });
        else (target.safeAloneUnread ??= []).push({ line: l.line, text: t.trim().length > 160 ? t.trim().slice(0, 157) + '...' : t.trim() });
        continue;
      }
      const r = readLine(t);
      if (r.kind !== 'prose' || t.trim() === '') lazy = false;
      if (strict && r.kind === 'prose' && t.trim() !== '') {
        const seg = t.trim().replace(/^[-*+]\s+/, '');
        if (block !== undefined && indentOf(t) > block.indent) {
          if (BLOCK_KEY.test(seg) && (readMark(seg) !== undefined || inMarkSlot(seg))) {
            const mark = readMark(seg);
            const key = mark === undefined ? undefined : (Object.keys(mark) as (keyof Mark)[])[0];
            // A mark that is no mark read (a risk slot written wrongly) is a record problem; so is a second risk that differs from the one the finding has. Any other second mark is read and never a
            // problem (round 7 CR-02): a second, different ground is kept beside the first, and the first test or command stays the one the finding has.
            if (mark === undefined || key === undefined) unread(l.line, t.trim());
            else if (block.f[key] === undefined) Object.assign(block.f, mark);
            else if (JSON.stringify(block.f[key]) !== JSON.stringify(mark[key])) {
              if (key === 'risk') unread(l.line, t.trim());
              else if (key === 'restsOn' && mark.restsOn !== undefined) (block.f.restsOnAlso ??= []).push(mark.restsOn);
            }
          }
        } else {
          if (lazy && inMarkSlot(seg)) unread(l.line, t.trim(), true);
          block = undefined;
        }
        continue;
      }
      if (r.kind === 'verdict') {
        cycle.verdicts.push({ value: r.value, quoted: r.quoted, line: l.line });
      } else if (r.kind === 'none' && target !== undefined) {
        target.noFindings = true;
      } else if (r.kind === 'unreadable') {
        bad(l.line, `line ${l.line}: ${r.reason}`);
      } else if (r.kind === 'finding') {
        if (target === undefined) {
          bad(l.line, `line ${l.line}: a finding outside a ## Round section`);
        } else if (!version2) {
          const { markUnread, ...read } = kind === 'review' ? {} as ReturnType<typeof readFindingV1> : readFindingV1(t);
          const finding: RoundFinding = { severity: r.severity, line: l.line, text: t.trim(), ...read };
          target.findings.push(finding);
          if (strict) {
            block = { f: finding, indent: indentOf(t) };
            lazy = true;
          }
          for (const x of markUnread ?? []) unread(l.line, x);
        } else {
          const shown = t.trim().replace(/^[-*+] /, '');
          const f = parseFindingV2(shown, answers);
          if (f === undefined) {
            bad(l.line, `line ${l.line}: a finding of a version 2 record reads <Severity> <n>[ [class]]: <finding> — <path>[:<line>] or none — open, fixed in <sha> or deferred, then its marks: "${shown}"`);
          } else if (target.findings.some((x) => x.n === f.n)) {
            bad(l.line, `line ${l.line}: finding number ${f.n} is used twice in round ${positions.get(target)}: "${shown}"`);
          } else {
            target.findings.push({ ...f, line: l.line, text: t.trim(), ...(lensSection === undefined ? {} : { lensSection }) });
          }
        }
      }
    }
    if (next !== undefined) cycles.push(next);
  }

  for (const cycle of cycles) {
    for (const round of cycle.rounds) {
      const position = positions.get(round)!;
      const where = `round ${position} at line ${round.line}`;
      const lists = round.findings.length > 0;
      if (!lists && !round.noFindings) bad(round.line, `${where} holds no finding and no "No findings" line`);
      if (lists && round.noFindings) bad(round.line, `${where} says No findings and lists findings`);
      for (const f of round.findings) {
        const c = f.carried;
        if (c === undefined || !version2) continue; // a version 1 carry is read for the grounds rule, never checked
        const earlier = c.round < position ? cycle.rounds[c.round - 1] : undefined;
        if (earlier === undefined || !earlier.findings.some((x) => x.n === c.n)) {
          bad(f.line, `line ${f.line}: "carried from ${c.round}.${c.n}" names no finding ${c.n} of an earlier round of this cycle: "${f.text}"`);
        }
      }
      const verdict = kind === 'review' ? cycle.verdicts.find((v) => v.line < round.line) : undefined;
      if (verdict) {
        bad(round.line, `line ${round.line}: a round follows the verdict at line ${verdict.line} with no ## Return from verify between them`);
      }
    }
  }

  unreadable.sort((a, b) => a.line - b.line);
  return { file, kind, versioned, ...(version2 ? { version: 2 as const } : {}), cycles, unreadable };
}
