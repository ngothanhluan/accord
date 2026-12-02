// ST-LN-81: the scout's fixed reply form, parsed. Pure string rules, no node import (core purity); the host
// decides which files exist and what they hold, and `check.ts` judges the parsed report against those facts.
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, LIST_MARKER, scan, stripHtmlComments } from '../load/sections.js';
import type { Line, Section } from '../model/snapshot.js';
import type { Fence } from '../load/sections.js';

export interface AbsentRow {
  line: number;
  claim: string;
  pattern: string;
  folders: string[];
  allowed: string[];
}
export interface Citation {
  text: string;
  path: string;
  numbers: number[];
}
export interface ScoutReport {
  files?: string[];
  /** The bullets of `## Files`, which `files` flattens; set with it. */
  fileBullets?: FileBullet[];
  newFiles: string[];
  absent: AbsentRow[];
  faults: string[];
  citations: Citation[];
  skipped?: string;
}

const HEADER = ['claim', 'pattern', 'folders', 'allowed hits'];
const SKIPPED = /^\s*(?:[-*+]\s+)?skipped:\s*(\S.*)$/;
// A path, a colon and line numbers. A path preceded by `/`, `:` or another path character never starts a match,
// so a URL or an absolute path is no citation.
const CITATION =
  /(?<![\p{L}\p{N}_.@+\-[\]/:])((?:[\p{L}\p{N}_.@+\-[\]]+\/)*[\p{L}\p{N}_.@+\-[\]]+):(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)(?![\p{L}\p{N}_])/gu;
// Phase 08.9.3 D-05: the same with an optional repository name before the path (`tools:src/Tools.cs:12`). The name is two characters or more of a-z, 0-9 and `-`, starting with a letter, so a drive letter (`C:/x.ts:3`)
// never reads as one, and the path after it never starts with `/`, so a URL (`https://host/a.ts:3`) is no citation either.
const CITATION_REPOS =
  /(?<![\p{L}\p{N}_.@+\-[\]/:])((?:[a-z][a-z0-9-]+:)?(?:[\p{L}\p{N}_.@+\-[\]]+\/)*[\p{L}\p{N}_.@+\-[\]]+):(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)(?![\p{L}\p{N}_])/gu;
// `<name>:<path>`: the form a path of another repository is written in (the plan's `files:` line writes the same). A path starting with `/` after the colon is a URL, not a repository path.
const OTHER_PATH = /^([a-z][a-z0-9-]+):(?!\/)(.+)$/;

/** Phase 08.9.3 D-05: a path written `<name>:<path>` as its repository and the path in it; undefined for any other path. */
export function otherPath(path: string): { repo: string; path: string } | undefined {
  const m = OTHER_PATH.exec(path);
  return m === null ? undefined : { repo: m[1], path: m[2] };
}

/** One wrapping pair of backticks, when the text is at least two characters and starts and ends with one. */
function unwrap(text: string): string {
  return text.length >= 2 && text.startsWith('`') && text.endsWith('`') ? text.slice(1, -1) : text;
}

/** The lines of a section outside fences and HTML comments. */
function bodyLines(section: Section, fences: Fence[]): Line[] {
  const inFence = (n: number) => fences.some((f) => n >= f.open && n <= f.close);
  return stripHtmlComments(section.lines.filter((l) => !inFence(l.line)));
}

// A backtick span at the start of a list line, and what joins one to the next: a comma, `and`, or `, and` (`a.ts`, `b.ts` and `c.ts`).
const LEADING_SPAN = /^`([^`]+)`/;
const SPAN_JOIN = /^\s*(?:,\s*(?:and\s+)?|and\s+)(?=`)/;
// Line numbers after a path: `:12`, `:12-14`, and a comma-joined list with or without spaces (`:968, 985, 1146-1202`).
const LINE_NUMBERS = /:\d+(?:[-,]\s*\d+)*$/;

/** The leading paths of one list line and the text after them: each backtick span of a run joined by commas or `and` at its start, else the first whitespace token with a trailing comma or semicolon dropped. */
function lineTokens(line: string): { tokens: string[]; rest: string } {
  const spans: string[] = [];
  let s = line;
  for (;;) {
    const m = LEADING_SPAN.exec(s);
    if (m === null) break;
    spans.push(m[1]);
    s = s.slice(m[0].length);
    const join = SPAN_JOIN.exec(s);
    if (join === null) break;
    s = s.slice(join[0].length);
  }
  if (spans.length > 0) return { tokens: spans, rest: s };
  const token = line.split(/\s+/)[0] ?? '';
  return { tokens: [token.replace(/[,;]+$/, '')], rest: line.slice(token.length) };
}

/** One token of a list line as a path: one trailing colon goes (`path:` and "`path`:" are the scout's own list form), then a wrapping pair of backticks, a leading `./` and line numbers. */
const cleanEntry = (token: string): string => unwrap(unwrap(token).replace(/:$/, '')).replace(/\\/g, '/').replace(/^\.\//, '').replace(LINE_NUMBERS, '');

// A backtick span that reads as a path: path characters only, with an optional `<name>:` of another repository, and a `/` or a `.` in it.
const PATH_LIKE = /^(?:[a-z][a-z0-9-]+:)?[\p{L}\p{N}_.@+\-[\]/]+$/u;

/**
 * One bullet of a `## Files` or `## New files` list. `entries` are its leading paths. `label` is set when the bullet opens with one word that has no `/` and no `.` and ends in `:` or has text after it (`- Tests:`,
 * `- Updated \`src/a.ts\``): the check decides whether that word is a label or a file name, since it knows the tracked files. `after` holds the backtick spans after such a word that read as paths, so a label never hides them.
 */
export interface FileBullet {
  entries: string[];
  label?: string;
  after: string[];
}

/**
 * The bullets of a `## Files` or `## New files` list. A line that starts with backtick spans joined by commas or `and` gives one path per span (Phase 10 live check: a scout put several paths on one bullet); any other line
 * gives its first token.
 */
function listBullets(lines: Line[]): FileBullet[] {
  const out: FileBullet[] = [];
  for (const { text } of lines) {
    if (!LIST_MARKER.test(text)) continue;
    const { tokens, rest } = lineTokens(text.replace(LIST_MARKER, '').trim());
    const entries = tokens.map(cleanEntry).filter((e) => e !== '');
    if (entries.length === 0) continue;
    const bullet: FileBullet = { entries, after: [] };
    const word = entries[0];
    if (entries.length === 1 && !/[/.:]/.test(word) && (/:$/.test(tokens[0]) || rest.trim() !== '')) {
      bullet.label = word;
      for (const m of rest.matchAll(/`([^`]+)`/g)) {
        const entry = cleanEntry(m[1]);
        if (PATH_LIKE.test(entry) && /[/.]/.test(otherPath(entry)?.path ?? entry)) bullet.after.push(entry);
      }
    }
    out.push(bullet);
  }
  return out;
}

/** The paths a list's bullets name, as written: every leading path and every path after a label word. */
const bulletPaths = (bullets: readonly FileBullet[]): string[] => bullets.flatMap((b) => [...b.entries, ...b.after]);

/** The cells of one table line: edge pipes dropped, split on a pipe that is not `\|`, each cell unescaped. */
function cellsOf(text: string): string[] {
  let t = text.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => unwrap(c.replace(/\\\|/g, '|').trim()));
}

/** A Folders or Allowed hits cell: entries split on whitespace and commas, each losing a wrapping backtick. */
function entriesOf(cell: string): string[] {
  return cell
    .split(/[\s,]+/)
    .map((e) => e.replace(/^`/, '').replace(/`$/, ''))
    .filter((e) => e !== '');
}

/**
 * Parse a scout report. With `repos` a citation may name a file of another repository (`<name>:<path>:<line>`, kept whole in `path`); without it the parse is what it always was, which the evidence of a config
 * proposal and of a finding read (`citationFailures`, `hasCitation`) so a `<name>:` before a path changes nothing there. A `## Files` row is kept as written either way.
 */
export function parseScoutReport(text: string, options: { repos?: boolean } = {}): ScoutReport {
  const norm = normaliseText(text);
  const { sections, fences } = scan(norm, 0);
  const section = (key: string) => sections.find((s) => headingKey(s.heading) === key);
  const filesSection = section('files');
  const newSection = section('new files');
  const absentSection = section('absent');
  const report: ScoutReport = {
    newFiles: newSection === undefined ? [] : bulletPaths(listBullets(bodyLines(newSection, fences))),
    absent: [],
    faults: [],
    citations: [],
  };
  if (filesSection !== undefined) {
    report.fileBullets = listBullets(bodyLines(filesSection, fences));
    report.files = bulletPaths(report.fileBullets);
  }

  if (absentSection !== undefined) {
    const table = bodyLines(absentSection, fences).filter((l) => l.text.trim().startsWith('|'));
    if (table.length > 0) {
      const header = cellsOf(table[0].text).map((c) => c.toLowerCase());
      if (header.length !== HEADER.length || header.some((c, i) => c !== HEADER[i])) {
        report.faults.push('the ## Absent table header is not | Claim | Pattern | Folders | Allowed hits |');
      } else {
        for (const { line, text: rowText } of table.slice(1)) {
          const cells = cellsOf(rowText);
          if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
          if (cells.length !== 4) {
            report.faults.push('## Absent row at line ' + line + ' has ' + cells.length + ' cells, not 4: escape a pipe inside a cell');
            continue;
          }
          const folders = entriesOf(cells[2]);
          report.absent.push({
            line,
            claim: cells[0],
            pattern: cells[1],
            folders: folders.length === 0 ? [''] : folders,
            allowed: entriesOf(cells[3]),
          });
        }
      }
    }
  }

  const seen = new Set<string>();
  // A citation may be written with backslashes (`path\to\file.ts:12`); only this scan reads the slash form, the
  // ## Absent cells above keep their original text because a regular expression holds backslashes of its own.
  for (const m of norm.replace(/\\/g, '/').matchAll(options.repos === true ? CITATION_REPOS : CITATION)) {
    const path = m[1];
    const shape = otherPath(path)?.path ?? path;
    if ((!shape.includes('/') && !shape.includes('.')) || seen.has(m[0])) continue;
    seen.add(m[0]);
    report.citations.push({ text: m[0], path, numbers: (m[2].match(/\d+/g) ?? []).map(Number) });
  }

  const inFence = (n: number) => fences.some((f) => n >= f.open && n <= f.close);
  const raw = norm.split('\n');
  for (let i = 0; i < raw.length; i++) {
    if (inFence(i + 1)) continue;
    const m = SKIPPED.exec(raw[i]);
    if (m) {
      report.skipped = m[1].trim();
      break;
    }
  }
  return report;
}

/**
 * Phase 08.9.3 D-05: the repositories a report names, sorted: the `<name>:` of its `## Files` and `## New files` rows and of its citations (read with `repos`). The host loads the files of exactly these, so a report that
 * names none makes it read nothing outside its own repository.
 */
export function scoutRepoNames(text: string): string[] {
  const report = parseScoutReport(text, { repos: true });
  const names = new Set<string>();
  for (const path of [...(report.files ?? []), ...report.newFiles, ...report.citations.map((c) => c.path)]) {
    const other = otherPath(path);
    if (other !== undefined) names.add(other.repo);
  }
  return [...names].sort();
}
