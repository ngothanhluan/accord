// The committed record of a slice's start and pull request. One line each under `## Slices` of the ticket's ledger or of a record file (`slices/claim.md`, `slices/<k>.md`: one file per writing branch, so two branches never edit the same file), `- slice <n> start <sha>[ <repo>]` and `- slice <n> pr #<N>[ <repo>]`, so CI and a fresh
// clone read what only the clone that opened the slice has in `<git common dir>/accord/slices`. Pure: no node import, no filesystem; the CLI hands it the ledger text and writes the result. A line is a fact only when
// it matches the strict pattern below (a short sha, an upper-case sha, slice 0, a leading zero, a name with `_` are not), and two different starts for one slice read as a conflict, never as either of them.
// A pull request line may end in ` (closed)`: accord's own record, made at slice open, of a pull request gh reported CLOSED. A slice's link is the highest number among its unmarked lines, else the highest marked one.
import { subjectsFor } from '../commits/subjects.js';
import { normaliseText } from '../load/frontmatter.js';
import type { AccordConfig } from '../model/snapshot.js';
import { headingKey, scan, stripHtmlComments } from '../load/sections.js';

/** The heading of the section; a ticket's ledger carries at most one. */
export const SLICES_SECTION = '## Slices';

const KEY = 'slices';
// One flat pattern per line kind, anchored, no nested repeat: n is 1 to 99 without a leading zero, the sha is 40 or 64 lower-case hex, the pull request 1 to 999999999 without a leading zero, the name is core's REPO_NAME body.
const START = /^- slice ([1-9][0-9]?) start ([0-9a-f]{40}(?:[0-9a-f]{24})?)(?: ([a-z][a-z0-9-]+))?$/;
// the optional mark follows the optional repository name; a repository name never holds a parenthesis, so the two cannot be confused
const PR = /^- slice ([1-9][0-9]?) pr #([1-9][0-9]{0,8})(?: ([a-z][a-z0-9-]+))?( \(closed\))?$/;

/**
 * What the section holds, by key `<n>` (this repository) or `<n> <repo>`, in file order. A key is never a property of Object.prototype: it starts with a digit. `prs` holds the unmarked pull request lines, unique and
 * ascending; `closedPrs` the lines marked `(closed)` (accord's record of a closed pull request it found at slice open), same shape, and exists only when a marked line was read.
 */
export interface SliceRecords {
  starts: Record<string, string[]>;
  prs: Record<string, number[]>;
  closedPrs?: Record<string, number[]>;
  /** Set by the loader, and present only when some key holds two different starts: the lines that hold them. */
  startConflicts?: SliceStartConflict[];
  /** Set by the loader only, keyed like `prs`, and present only when a pull request line was read: where the line that is each key's link stands (`linkPlaces`). */
  linkAt?: Record<string, LinkPlace>;
}

/** A line of a committed record: the file's path and the line's number. */
export interface LinkPlace {
  file: string;
  line: number;
}

/** One slice with two or more different recorded starts: its number, its repository when that is another one, and every start line of the key, in source order. */
export interface SliceStartConflict {
  n: number;
  repo?: string;
  lines: { file: string; line: number; sha: string }[];
}

/** The start of one slice as the record reads: its sha, or a conflict when the record holds two different ones. */
export type SliceStart = { sha: string } | { conflict: true };

const keyOf = (n: number, repo?: string): string => (repo === undefined ? String(n) : `${n} ${repo}`);

/** Each list of `lists` made unique and ascending, in place. */
function uniqueAscending(lists: Record<string, number[]>): void {
  for (const key of Object.keys(lists)) lists[key] = [...new Set(lists[key])].sort((a, b) => a - b);
}

/** The numbers of `list` under `key`, ascending; none when the key or the list is absent. */
const heldBy = (list: Record<string, number[]> | undefined, key: string): number[] => (list !== undefined && Object.hasOwn(list, key) ? list[key] : []);

/** The readable lines of the first `## Slices` section, trailing blanks cut: fenced lines and HTML comments left out. The one walk every reader of the section uses. */
function sectionLines(text: string): { line: number; text: string }[] {
  const { sections, fences } = scan(normaliseText(text), 0);
  const section = sections.find((s) => headingKey(s.heading) === KEY);
  if (section === undefined) return [];
  const unfenced = section.lines.filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  return stripHtmlComments(unfenced).map((l) => ({ line: l.line, text: l.text.trimEnd() }));
}

/** The records of the first `## Slices` section of a ledger. Fenced lines, HTML comments, blank lines and every line that is no valid start or pull request line are skipped. */
export function sliceRecords(ledgerText: string): SliceRecords {
  const records: SliceRecords = { starts: {}, prs: {} };
  for (const { text } of sectionLines(ledgerText)) {
    const s = START.exec(text);
    if (s !== null) {
      const key = keyOf(Number(s[1]), s[3]);
      (records.starts[key] ??= []).push(s[2]);
      continue;
    }
    const p = PR.exec(text);
    if (p !== null) {
      const key = keyOf(Number(p[1]), p[3]);
      if (p[4] === undefined) (records.prs[key] ??= []).push(Number(p[2]));
      else ((records.closedPrs ??= {})[key] ??= []).push(Number(p[2]));
    }
  }
  // the highest number is a slice's link, wherever its line sits: each key's list is unique and ascending
  uniqueAscending(records.prs);
  if (records.closedPrs !== undefined) uniqueAscending(records.closedPrs);
  return records;
}

/**
 * Every key whose start lines over all `sources` name two or more different commits, by slice number and then repository (this repository first), each with all its start lines as file, line and sha in the order of the sources.
 */
export function startConflicts(sources: readonly { file: string; text: string }[]): SliceStartConflict[] {
  const keys = new Map<string, SliceStartConflict>();
  for (const { file, text } of sources) {
    for (const l of sectionLines(text)) {
      const s = START.exec(l.text);
      if (s === null) continue;
      const key = keyOf(Number(s[1]), s[3]);
      let held = keys.get(key);
      if (held === undefined) keys.set(key, (held = { n: Number(s[1]), ...(s[3] === undefined ? {} : { repo: s[3] }), lines: [] }));
      held.lines.push({ file, line: l.line, sha: s[2] });
    }
  }
  const name = (c: SliceStartConflict): string => c.repo ?? '';
  return [...keys.values()]
    .filter((c) => c.lines.some((l) => l.sha !== c.lines[0].sha))
    .sort((a, b) => a.n - b.n || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));
}

/**
 * For every key with a pull request line in `sources`, the file and line of the line `prOf` answers from: the highest unmarked number, else the highest marked one. When two lines hold it, the first source wins.
 */
export function linkPlaces(sources: readonly { file: string; text: string }[]): Record<string, LinkPlace> {
  type Held = Record<string, LinkPlace & { pr: number }>;
  const open: Held = {};
  const closed: Held = {};
  for (const { file, text } of sources) {
    for (const l of sectionLines(text)) {
      const p = PR.exec(l.text);
      if (p === null) continue;
      const key = keyOf(Number(p[1]), p[3]);
      const held = p[4] === undefined ? open : closed;
      const pr = Number(p[2]);
      if (!Object.hasOwn(held, key) || pr > held[key].pr) held[key] = { pr, file, line: l.line };
    }
  }
  return Object.fromEntries(Object.entries({ ...closed, ...open }).map(([key, { file, line }]) => [key, { file, line }]));
}

/** True when the record holds no line at all. */
export const noSliceRecords = (r: SliceRecords): boolean => Object.keys(r.starts).length === 0 && Object.keys(r.prs).length === 0 && Object.keys(r.closedPrs ?? {}).length === 0;

/** The start of slice `n` (of repository `repo`, or of this repository): the sha when every line agrees, a conflict when they differ, undefined when there is none. */
export function startOf(records: SliceRecords, n: number, repo?: string): SliceStart | undefined {
  const key = keyOf(n, repo);
  const held = Object.hasOwn(records.starts, key) ? records.starts[key] : undefined;
  if (held === undefined || held.length === 0) return undefined;
  return held.every((sha) => sha === held[0]) ? { sha: held[0] } : { conflict: true };
}

/**
 * The pull request of slice `n`: the highest number among the `pr` lines of its key that are not marked `(closed)` (pull request numbers rise with time, and lines in several files have no order, so the highest number is the
 * newest); when every line of the key is marked, the highest marked one. A marked line is accord's record of a closed pull request found at slice open, so it never outranks an open or merged pull request a person links.
 * Undefined when the key has no line.
 */
export function prOf(records: SliceRecords, n: number, repo?: string): number | undefined {
  const key = keyOf(n, repo);
  const held = heldBy(records.prs, key);
  const closed = heldBy(records.closedPrs, key);
  const list = held.length > 0 ? held : closed;
  return list.length === 0 ? undefined : list[list.length - 1];
}

/**
 * The exact pull request lines of slice `n` (of repository `repo`, or of this repository) that are not marked `(closed)` and name a higher number than `pr`, ascending: while one stands, `pr` cannot be the slice's link.
 * None when there are no records.
 */
export function linesAbove(records: SliceRecords | undefined, n: number, pr: number, repo?: string): string[] {
  return heldBy(records?.prs, keyOf(n, repo)).filter((m) => m > pr).map((m) => `- slice ${n} pr #${m}${repo === undefined ? '' : ' ' + repo}`);
}

/**
 * The `next:` text that makes `pr` the link of slice `n` of ticket `id`: the `accord pr link` command alone, or, when higher unmarked lines stand, those lines to delete and commit first (the highest number is the link, so
 * `accord pr link` refuses a lower one while they are there). Built from the ticket id, whole numbers and a repository name only, never from the text of a record line.
 */
export function linkStep(id: string, records: SliceRecords | undefined, n: number, pr: number, repo?: string): string {
  const run = `accord pr link ${id} --slice ${n} ${pr}`;
  const above = linesAbove(records, n, pr, repo);
  return above.length === 0 ? `next: ${run}` : `next: delete each ${above.join(' and ')} line under accord/tickets/${id}/ and commit that, then run ${run}`;
}

/** True when `after` is `before` with one or more pull request lines taken out and nothing else changed (line endings and blank lines at the end aside): the edit `linkStep` asks a person to commit. */
export function dropsOnlyPrLines(before: string, after: string): boolean {
  const lines = (text: string): string[] => normaliseText(text).trimEnd().split('\n');
  const now = lines(after);
  let kept = 0;
  let dropped = 0;
  for (const line of lines(before)) {
    if (kept < now.length && now[kept] === line) kept++;
    else if (PR.test(line.trimEnd())) dropped++;
    else return false;
  }
  return kept === now.length && dropped > 0;
}

/**
 * The slice of this repository whose `pr` lines (marked `(closed)` or not) name pull request `pr`: its number when exactly one slice does, undefined when none does or two or more do (a hand-edited record that names one pull request twice
 * says nothing). Lines that name a repository are another clone's pull requests and are not read.
 */
export function sliceOfPr(records: SliceRecords, pr: number): number | undefined {
  const keys = new Set([...Object.keys(records.prs), ...Object.keys(records.closedPrs ?? {})]);
  const found = [...keys].filter((key) => /^[0-9]+$/.test(key) && (heldBy(records.prs, key).includes(pr) || heldBy(records.closedPrs, key).includes(pr))).map(Number);
  return found.length === 1 ? found[0] : undefined;
}

/** `text` with `entry` as the last line of `## Slices`, the section appended at the end (one blank line before it) when the text has none. Output is LF. */
function appended(text: string, entry: string): string {
  const base = normaliseText(text);
  const lines = base.replace(/\n$/, '').split('\n');
  const { sections } = scan(base, 0);
  const section = sections.find((s) => headingKey(s.heading) === KEY);
  if (section === undefined) return [...lines, '', SLICES_SECTION, entry].join('\n') + '\n';
  // the section's last non-blank line, or its heading when it holds none
  let end = section.lines.length === 0 ? section.line : (section.lines[section.lines.length - 1]?.line ?? section.line);
  while (end > section.line && (lines[end - 1] ?? '').trim() === '') end--;
  lines.splice(end, 0, entry);
  return lines.join('\n') + '\n';
}

const sliceN = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= 99;

/**
 * The ledger with the start line of slice `n` added, or undefined when nothing is to be written: the key already has a start (the first recorded start is kept, so a second open never moves it), or an argument is
 * no valid slice number, sha or repository name (nothing that would not read back is ever written).
 */
export function recordSliceStart(text: string | undefined, n: number, sha: string, repo?: string): string | undefined {
  const entry = `- slice ${n} start ${sha}${repo === undefined ? '' : ' ' + repo}`;
  if (!sliceN(n) || !START.test(entry)) return undefined;
  if (startOf(sliceRecords(text ?? ''), n, repo) !== undefined) return undefined;
  // no text is a missing record file: it is written as one (`## Slices` and the line), never as a ledger skeleton
  return appended(text ?? `${SLICES_SECTION}\n`, entry);
}

/**
 * The ledger (or record file) with the pull request line of slice `n` added, or undefined when nothing is to be written. An unmarked line is not written when the key's unmarked lines already hold `pr` or a higher number (a second
 * run writes nothing, and a lower number is never written: the highest number is the link); marked lines do not count, so a number below a marked one is written and becomes the link. With `closed` the line is marked
 * `(closed)` (accord's record of a closed pull request found at slice open) and is not written when the key already names `pr` in either form. Undefined too when an argument is no valid slice number, pull request number
 * or repository name. With no text the result is a record file, `## Slices` and the line.
 */
export function recordSlicePr(text: string | undefined, n: number, pr: number, repo?: string, options?: { closed?: boolean }): string | undefined {
  const closed = options?.closed === true;
  const entry = `- slice ${n} pr #${pr}${repo === undefined ? '' : ' ' + repo}${closed ? ' (closed)' : ''}`;
  if (!sliceN(n) || !PR.test(entry)) return undefined;
  const records = sliceRecords(text ?? '');
  const key = keyOf(n, repo);
  const open = heldBy(records.prs, key);
  if (closed ? open.includes(pr) || heldBy(records.closedPrs, key).includes(pr) : open.length > 0 && open[open.length - 1] >= pr) return undefined;
  return appended(text ?? `${SLICES_SECTION}\n`, entry);
}

/**
 * A record file of a ticket: `accord/tickets/<id>/slices/claim.md` (written by the claim branch) or `accord/tickets/<id>/slices/<k>.md` (written by slice k's branch, k 1 to 99 without a leading zero). One file per
 * writing branch, so two branches never edit the same file. The id is group 1. Flat and anchored: any other name under `slices/` is no record file.
 */
export const SLICE_RECORD_FILE = /^accord\/tickets\/([^/]+)\/slices\/(claim|[1-9][0-9]?)\.md$/;

/** The path of the record file of `key` (`claim`, or a slice number 1 to 99) of ticket `id`; any other key throws. */
export function sliceRecordFile(id: string, key: string | number): string {
  const k = String(key);
  if (!/^(claim|[1-9][0-9]?)$/.test(k)) throw new Error(`no slice record file for key "${k}": expected "claim" or a slice number from 1 to 99`);
  return `accord/tickets/${id}/slices/${k}.md`;
}

/**
 * The records of several files as one: each key's starts are concatenated in the order of `parts`, each key's pull request numbers are joined into one unique ascending list, marked lines apart from unmarked ones (the
 * highest unmarked number is the link, wherever its line sits). Lines in different files have no order between them, which is why nothing here depends on it. `closedPrs` exists only when a part has one.
 */
export function mergeSliceRecords(parts: readonly SliceRecords[]): SliceRecords {
  const merged: SliceRecords = { starts: {}, prs: {} };
  for (const part of parts) {
    for (const key of Object.keys(part.starts)) (merged.starts[key] ??= []).push(...part.starts[key]);
    for (const key of Object.keys(part.prs)) (merged.prs[key] ??= []).push(...part.prs[key]);
    for (const key of Object.keys(part.closedPrs ?? {})) ((merged.closedPrs ??= {})[key] ??= []).push(...(part.closedPrs?.[key] ?? []));
  }
  uniqueAscending(merged.prs);
  if (merged.closedPrs !== undefined) uniqueAscending(merged.closedPrs);
  return merged;
}

// The tail accord writes after a record commit's head: one flat anchored pattern per kind, n 1 to 99 and the pull request 1 to 999999999, neither with a leading zero.
const START_TAIL = /^slice [1-9][0-9]? start$/;
const PR_TAIL = /^slice [1-9][0-9]? pr #[1-9][0-9]{0,8}$/;

/**
 * Whether `subject` is a commit accord made to record a slice of ticket `id` (`slice <n> start` or `slice <n> pr #<N>`): the head is one of the subjects of `slice_start` (current or legacy, from `commits.subjects`) followed by the
 * start tail, or one of `slice_pr` followed by the link tail, so a record commit under a team's wording is still accord's own. The literal head `accord: <id>` that every build wrote before a team set a template is
 * accepted with either tail. The tail is strict and anchored, so a person's subject that merely begins like a record commit is not one. Pure; the caller still checks that the commit holds only a record file.
 */
export function isSliceRecordSubject(config: Pick<AccordConfig, 'commits'> | undefined, id: string, subject: string): boolean {
  const tailOf = (head: string): string | undefined => (subject.startsWith(head + ' ') ? subject.slice(head.length + 1) : undefined);
  const reads = (kind: 'slice_start' | 'slice_pr', tail: RegExp): boolean => subjectsFor(config, kind, id).some((head) => {
    const rest = tailOf(head);
    return rest !== undefined && tail.test(rest);
  });
  if (reads('slice_start', START_TAIL) || reads('slice_pr', PR_TAIL)) return true;
  // the old literal head, whatever the team set since
  const literal = subjectsFor(undefined, 'slice_start', id)[0];
  const rest = tailOf(literal);
  return rest !== undefined && (START_TAIL.test(rest) || PR_TAIL.test(rest));
}
