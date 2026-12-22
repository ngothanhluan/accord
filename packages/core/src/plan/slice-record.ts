// The committed record of a slice's start and pull request. One line each under `## Slices` of the ticket's ledger or of a record file (`slices/claim.md`, `slices/<k>.md`: one file per writing branch, so two branches never edit the same file), `- slice <n> start <sha>[ <repo>]` and `- slice <n> pr #<N>[ <repo>]`, so CI and a fresh
// clone read what only the clone that opened the slice has in `<git common dir>/accord/slices`. Pure: no node import, no filesystem; the CLI hands it the ledger text and writes the result. A line is a fact only when
// it matches the strict pattern below (a short sha, an upper-case sha, slice 0, a leading zero, a name with `_` are not), and two different starts for one slice read as a conflict, never as either of them.
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, scan, stripHtmlComments } from '../load/sections.js';

/** The heading of the section; a ticket's ledger carries at most one. */
export const SLICES_SECTION = '## Slices';

const KEY = 'slices';
// One flat pattern per line kind, anchored, no nested repeat: n is 1 to 99 without a leading zero, the sha is 40 or 64 lower-case hex, the pull request 1 to 999999999 without a leading zero, the name is core's REPO_NAME body.
const START = /^- slice ([1-9][0-9]?) start ([0-9a-f]{40}(?:[0-9a-f]{24})?)(?: ([a-z][a-z0-9-]+))?$/;
const PR = /^- slice ([1-9][0-9]?) pr #([1-9][0-9]{0,8})(?: ([a-z][a-z0-9-]+))?$/;

/** What the section holds, by key `<n>` (this repository) or `<n> <repo>`, in file order. A key is never a property of Object.prototype: it starts with a digit. */
export interface SliceRecords {
  starts: Record<string, string[]>;
  prs: Record<string, number[]>;
  /** Set by the loader, and present only when some key holds two different starts: the lines that hold them. */
  startConflicts?: SliceStartConflict[];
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
      (records.prs[key] ??= []).push(Number(p[2]));
    }
  }
  // the highest number is a slice's link, wherever its line sits: each key's list is unique and ascending
  for (const key of Object.keys(records.prs)) records.prs[key] = [...new Set(records.prs[key])].sort((a, b) => a - b);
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

/** True when the record holds no line at all. */
export const noSliceRecords = (r: SliceRecords): boolean => Object.keys(r.starts).length === 0 && Object.keys(r.prs).length === 0;

/** The start of slice `n` (of repository `repo`, or of this repository): the sha when every line agrees, a conflict when they differ, undefined when there is none. */
export function startOf(records: SliceRecords, n: number, repo?: string): SliceStart | undefined {
  const key = keyOf(n, repo);
  const held = Object.hasOwn(records.starts, key) ? records.starts[key] : undefined;
  if (held === undefined || held.length === 0) return undefined;
  return held.every((sha) => sha === held[0]) ? { sha: held[0] } : { conflict: true };
}

/** The pull request of slice `n`: the highest number any `pr` line of its key names (the lists are ascending, so the last entry), undefined when there is none. */
export function prOf(records: SliceRecords, n: number, repo?: string): number | undefined {
  const key = keyOf(n, repo);
  const held = Object.hasOwn(records.prs, key) ? records.prs[key] : undefined;
  return held === undefined || held.length === 0 ? undefined : held[held.length - 1];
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
 * The ledger (or record file) with the pull request line of slice `n` added, or undefined when the key already holds `pr` or a higher number (a second run writes nothing, and a lower number is never written: the highest
 * number is the link), or when an argument is no valid slice number, pull request number or repository name. With no text the result is a record file, `## Slices` and the line.
 */
export function recordSlicePr(text: string | undefined, n: number, pr: number, repo?: string): string | undefined {
  const entry = `- slice ${n} pr #${pr}${repo === undefined ? '' : ' ' + repo}`;
  if (!sliceN(n) || !PR.test(entry)) return undefined;
  const held = prOf(sliceRecords(text ?? ''), n, repo);
  if (held !== undefined && held >= pr) return undefined;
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
 * The records of several files as one: each key's starts are concatenated in the order of `parts`, each key's pull request numbers are joined into one unique ascending list (the highest number is the link, wherever
 * its line sits). Lines in different files have no order between them, which is why nothing here depends on it.
 */
export function mergeSliceRecords(parts: readonly SliceRecords[]): SliceRecords {
  const merged: SliceRecords = { starts: {}, prs: {} };
  for (const part of parts) {
    for (const key of Object.keys(part.starts)) (merged.starts[key] ??= []).push(...part.starts[key]);
    for (const key of Object.keys(part.prs)) (merged.prs[key] ??= []).push(...part.prs[key]);
  }
  for (const key of Object.keys(merged.prs)) merged.prs[key] = [...new Set(merged.prs[key])].sort((a, b) => a - b);
  return merged;
}
