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
  /** `start:` and `end:` as written (`YYYY-MM-DD`); absent when the frontmatter did not read. */
  start?: string;
  end?: string;
  /** The goal epic ids, in the order written; empty when the frontmatter did not read. */
  goals: string[];
  /** True when the body holds a `## Report` heading: the cycle has been closed. */
  closed: boolean;
  /** The file line of `start:`, `end:` and of each goal id, for the findings that name them. */
  lines: { start?: number; end?: number; goals: Record<string, number> };
  problems: CycleProblem[];
}

/** What a cycle file's frontmatter may hold, as the fix every frontmatter problem names. */
const KEYS_FIX = 'a cycle file holds only name, start, end (YYYY-MM-DD) and goals (a list of epic ids)';

const NEWLINE = /\n/;

const stemOf = (path: string): string => {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return file.endsWith('.md') ? file.slice(0, -3) : file;
};

/** The first path segment of a JSON pointer: `/goals/1` is `goals`. */
const keyOf = (pointer: string | undefined): string | undefined => (pointer === undefined || pointer === '' ? undefined : pointer.split('/')[1]);

/**
 * Read one cycle file. Never throws: a file that does not read well gives its reasons in `problems`, each naming the fix, and `accord lint` reports them (lint.cycle-file). A frontmatter that does not read
 * gives no dates and no goals, so the checks that need them (overlap, goal ids) wait until the file reads.
 */
export function parseCycle(path: string, text: string): CycleFile {
  const name = stemOf(path);
  const lines = normaliseText(text).split(NEWLINE);
  const loaded = loadFrontmatter<{ name: string; start: string; end: string; goals: string[] }>(path, text, 'cycle');
  const problems: CycleProblem[] = [];
  const at: CycleFile['lines'] = { goals: {} };
  let value: { start: string; end: string; goals: string[] } | undefined;
  if (loaded.value === undefined) {
    for (const f of loaded.findings) {
      if (f.rule.startsWith('load.')) {
        problems.push({ line: f.line, reason: `${f.reason}; ${KEYS_FIX}` });
        continue;
      }
      // an unknown key is named on its own line; a missing key by the schema's reason; any other problem by the pointer to the value
      const written = f.line === undefined ? undefined : /^\s*([A-Za-z0-9_-]+)\s*:/.exec(lines[f.line - 1] ?? '')?.[1];
      const key = f.rule === 'schema.additionalProperties' ? written : f.rule === 'schema.required' ? /'([^']+)'/.exec(f.reason)?.[1] : keyOf(f.pointer);
      problems.push({ line: f.line, reason: `${key === undefined ? '' : `the key "${key}": `}${f.reason}; ${KEYS_FIX}` });
    }
  } else value = loaded.value;
  const closed = loaded.body.split(NEWLINE).some((l) => /^##\s/.test(l) && headingKey(l.replace(/^##\s+/, '')) === 'report');
  return { name, ...(value === undefined ? { goals: [] } : { start: value.start, end: value.end, goals: value.goals }), closed, lines: at, problems };
}

/** Code point order of the start day, then of the name, so the list is the same on every runtime; a cycle with no readable start comes last. */
const byStart = (a: CycleFile, b: CycleFile): number => {
  const x = a.start ?? '￿';
  const y = b.start ?? '￿';
  return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/** Every cycle file of the snapshot, read, ordered by first day and then by name. A repository with no cycle folder has none. */
export function cyclesOf(snapshot: RepoSnapshot): CycleFile[] {
  return Object.keys(snapshot.files)
    .filter(isCycleFile)
    .map((file) => parseCycle(file, snapshot.files[file]))
    .sort(byStart);
}
