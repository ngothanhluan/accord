// A cycle is one small file a team writes at `accord/cycles/<name>.md`: its name, its first and last day and the ids of its goal epics. A ticket carries no cycle key and the file lists no ticket, so carrying
// a goal over to the next cycle edits no ticket. A body section `## Report` marks a closed cycle. This file reads one cycle file and lists the cycles of a snapshot. Pure: the host reads the files.
import { headingKey } from '../load/sections.js';
import { loadFrontmatter, normaliseText } from '../load/frontmatter.js';
import type { RepoSnapshot } from '../model/snapshot.js';

/** The folder of cycle files, directly under which each `<name>.md` is one cycle. */
export const CYCLE_DIR = 'accord/cycles/';

/** A cycle file is `<name>.md` directly under the cycle folder; a file deeper down or of another type is no cycle. */
export const isCycleFile = (path: string): boolean => path.startsWith(CYCLE_DIR) && /^[^/]+[.]md$/.test(path.slice(CYCLE_DIR.length));

export interface CycleProblem {
  /** The file line, when the reader can name one. */
  line?: number;
  reason: string;
}

export interface CycleFile {
  /** The file stem. */
  name: string;
  /** `start:` and `end:` as written (`YYYY-MM-DD`); absent when the frontmatter did not read or the two days are no real range (each is then a problem). */
  start?: string;
  end?: string;
  /** The goal epic ids, in the order written; empty when the frontmatter did not read. */
  goals: string[];
  /** True when the body holds a `## Report` heading: the cycle has been closed. */
  closed: boolean;
  /** The file line of `start:`, `end:` and of each goal id (the `goals:` line when the id cannot be found), for the findings that name them. */
  lines: { start?: number; end?: number; goals: Record<string, number> };
  problems: CycleProblem[];
}

/** What a cycle file's frontmatter may hold, as the fix every frontmatter problem names. */
const KEYS_FIX = 'a cycle file holds only name, start, end (YYYY-MM-DD) and goals (a list of epic ids)';

/** The cycle name rule: lower-case letters, digits and dashes, starting with a letter or a digit. The name becomes part of a branch name, so nothing else is allowed. */
const NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The cycle name rule as a pattern, for a command that builds a branch name from a name typed on its command line. */
export const CYCLE_NAME = NAME;

const NEWLINE = /\n/;

/** The text of a new cycle file: its name, days and goals as frontmatter, in that order, and no body. The caller has judged every value against its rule, so none needs quoting. */
export const newCycleText = (name: string, start: string, end: string, goals: readonly string[]): string => `---\nname: ${name}\nstart: ${start}\nend: ${end}\ngoals: [${goals.join(', ')}]\n---\n`;

// The characters that must reach neither a terminal nor a committed line: control (C0, DEL, C1), format (bidi overrides, zero-width marks) and the line and paragraph separators.
const UNSAFE = '[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]';

/** True when `text` holds a character a close may not print or commit as it is; the reason check and `shown` read the same class. */
export const hasUnsafeChar = (text: string): boolean => new RegExp(UNSAFE, 'u').test(text);

/** A value as it is printed in a reason or written in a report: quoted, with the control characters JSON escapes left escaped and every other unsafe character written as `<U+XXXX>`, because a team wrote it and a terminal reads it. */
export const shown = (value: string): string =>
  JSON.stringify(value).replace(new RegExp(UNSAFE, 'gu'), (ch) => '<U+' + (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0') + '>');

const stemOf = (path: string): string => {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return file.endsWith('.md') ? file.slice(0, -3) : file;
};

/** The first path segment of a JSON pointer: `/goals/1` is `goals`. */
const keyOf = (pointer: string | undefined): string | undefined => (pointer === undefined || pointer === '' ? undefined : pointer.split('/')[1]);

/** Whether `day` (already `YYYY-MM-DD`) is a day of the calendar: February 30 and month 13 are not. */
const realDay = (day: string): boolean => {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Read one cycle file. Never throws: a file that does not read well gives its reasons in `problems`, each naming the fix, and `accord lint` reports them (lint.cycle-file). A frontmatter that does not read
 * gives no dates and no goals, so the checks that need them (overlap, goal ids) wait until the file reads.
 */
export function parseCycle(path: string, text: string): CycleFile {
  const name = stemOf(path);
  const lines = normaliseText(text).split(NEWLINE);
  const loaded = loadFrontmatter<{ name: string; start: string; end: string; goals: string[] }>(path, text, 'cycle');
  const frontmatter = lines.slice(0, Math.max(loaded.bodyOffset - 1, 0));
  const keyLine = (key: string, from = 0): number | undefined => {
    const n = frontmatter.findIndex((l, i) => i >= from && new RegExp(`^\\s*${key}\\s*:`).test(l));
    return n < 0 ? undefined : n + 1;
  };
  const problems: CycleProblem[] = [];
  const at: CycleFile['lines'] = { goals: {} };
  if (!NAME.test(name)) problems.push({ reason: `the cycle name ${shown(name)} (the file name without .md) must match ^[a-z0-9][a-z0-9-]*$; rename the file with lower-case letters, digits and dashes` });
  let start: string | undefined;
  let end: string | undefined;
  let goals: string[] = [];
  if (loaded.value === undefined) {
    for (const f of loaded.findings) {
      if (f.rule.startsWith('load.')) {
        problems.push({ line: f.line, reason: `${f.reason}; ${KEYS_FIX}` });
        continue;
      }
      // an unknown key is named on its own line; a missing key by the schema's reason; any other problem by the pointer to the value
      const written = f.line === undefined ? undefined : /^\s*([A-Za-z0-9_-]+)\s*:/.exec(lines[f.line - 1] ?? '')?.[1];
      const key = f.rule === 'schema.additionalProperties' ? written : f.rule === 'schema.required' ? /'([^']+)'/.exec(f.reason)?.[1] : keyOf(f.pointer);
      const what =
        f.rule === 'schema.required' || f.rule === 'schema.additionalProperties'
          ? f.reason
          : key === 'start' || key === 'end'
            ? 'must be a day written YYYY-MM-DD, for example 2026-12-07'
            : f.rule === 'schema.uniqueItems'
              ? 'names an epic id twice: remove the repeat'
              : f.reason;
      problems.push({ line: f.line, reason: `${key === undefined ? '' : `the key "${key}": `}${what}; ${KEYS_FIX}` });
    }
  } else {
    const v = loaded.value;
    goals = v.goals;
    if (NAME.test(name) && v.name !== name) problems.push({ ...lineOf(keyLine('name')), reason: `the key "name" is ${shown(v.name)} but the file is ${shown(name + '.md')}; make them equal by renaming the file or changing the name` });
    const days = (['start', 'end'] as const).filter((k) => {
      if (realDay(v[k])) return false;
      problems.push({ ...lineOf(keyLine(k)), reason: `the key "${k}" is ${shown(v[k])}, which is no day of the calendar; write a real day as YYYY-MM-DD` });
      return true;
    });
    if (days.length === 0 && v.end < v.start) {
      problems.push({ ...lineOf(keyLine('end')), reason: `the key "end" (${v.end}) is before start (${v.start}); end is the last day of the cycle, on or after the first` });
    } else if (days.length === 0) {
      start = v.start;
      end = v.end;
    }
    at.start = keyLine('start');
    at.end = keyLine('end');
    const goalsAt = keyLine('goals') ?? 0;
    for (const id of v.goals) {
      const found = frontmatter.findIndex((l, i) => i >= Math.max(goalsAt - 1, 0) && new RegExp(`(^|[\\s\\[,'"])${escaped(id)}($|[\\s\\],'"])`).test(i === goalsAt - 1 ? l.slice(l.indexOf(':') + 1) : l));
      if (found >= 0 || goalsAt > 0) at.goals[id] = found >= 0 ? found + 1 : goalsAt;
    }
  }
  const closed = loaded.body.split(NEWLINE).some((l) => /^##\s/.test(l) && headingKey(l.replace(/^##\s+/, '')) === 'report');
  return { name, ...(start === undefined || end === undefined ? {} : { start, end }), goals, closed, lines: at, problems };
}

const lineOf = (line: number | undefined): { line?: number } => (line === undefined ? {} : { line });

/** Code point order of the start day, then of the name, so the list is the same on every runtime; a cycle with no readable days comes last. */
export const byStart = (a: CycleFile, b: CycleFile): number => {
  const x = a.start ?? '\uffff';
  const y = b.start ?? '\uffff';
  return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/** Every cycle file of the snapshot, read, ordered by first day and then by name. A repository with no cycle folder has none. */
export function cyclesOf(snapshot: RepoSnapshot): CycleFile[] {
  return Object.keys(snapshot.files)
    .filter(isCycleFile)
    .map((file) => parseCycle(file, snapshot.files[file]))
    .sort(byStart);
}
