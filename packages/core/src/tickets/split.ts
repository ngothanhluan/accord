// ST-LN-28 D-14: the split file an approved epic is written from, `accord new ticket --type epic --lane L --split <file>`.
// The session writes it after the owner approved the split; this reads it and checks it whole, so the CLI refuses a bad split
// before it writes any file. YAML, core schema with numerics kept as strings (a title or an id that looks like a number keeps
// its spelling); no tag builds an object. Pure: no I/O.
import { parseDocument } from 'yaml';
import { scan } from '../load/sections.js';
import { stringNumerics } from '../load/yaml.js';

export interface SplitStory {
  title: string;
  /** one to five lines, each one line of text */
  intent: string[];
  /** 1-based numbers of earlier stories this one depends on, ascending and without repeats */
  after: number[];
  /** the story's ticket id, only in a repository where accord assigns none */
  id?: string;
  /** 15-19, D-02: repository files and folders (a folder ends in `/`) the scout found the story likely to edit; absent when the split gives none */
  touches?: string[];
}

export interface Split {
  title: string;
  intent: string[];
  vetoes: string[];
  /** the epic's Decisions, each "<decision> — \"<the owner's sentence>\"", without a D- number: the CLI numbers them D-01, D-02 in order */
  decisions: string[];
  /** one to three lines saying what makes a goal epic done; absent for an epic that has no done-when line */
  doneWhen?: string[];
  /** two to ten stories in the order they are written and printed, or none for a goal epic created before its tickets exist */
  stories: SplitStory[];
  /** the epic's ticket id, only in a repository where accord assigns none */
  id?: string;
}

const MIN_STORIES = 2;
const MAX_STORIES = 10;
const MAX_INTENT = 5;
const MAX_DONE_WHEN = 3;
const EPIC_KEYS = ['id', 'title', 'intent', 'vetoes', 'decisions', 'done_when', 'stories'];
const MAX_TOUCHES = 30;
const STORY_KEYS = ['id', 'title', 'intent', 'after', 'touches'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `value` as one line of text, or the reason it is not one. */
function oneLine(value: unknown, what: string): string | { problem: string } {
  if (typeof value !== 'string' || value.trim() === '') return { problem: what + ' is missing or empty' };
  if (/[\r\n]/.test(value)) return { problem: what + ' must be one line of text' };
  return value.trim();
}

/**
 * Why `text` would hide what follows it in the ticket it is written into, or undefined: an HTML comment marker opens or closes a comment there. `noun` is what the fix asks to change.
 */
function commentMarker(text: string, noun: 'line' | 'title' | 'touches entry'): string | undefined {
  if (!text.includes('<!--') && !text.includes('-->')) return undefined;
  return 'holds an HTML comment marker: ' + JSON.stringify(text) + ' - fix: take the comment marker out of the ' + noun;
}

/**
 * A title: one line with no comment marker, since it is written into its ticket and, for a story, into the epic's `## Approach`. It stands behind other text there, so it starts no heading.
 */
function titleLine(value: unknown, what: string): string | { problem: string } {
  const title = oneLine(value, what);
  if (typeof title !== 'string') return title;
  const fault = commentMarker(title, 'title');
  return fault === undefined ? title : { problem: what + ' ' + fault };
}

/**
 * Why `line` would break the ticket it is written into, or undefined: the ticket's reader (`scan`) takes it for a section heading, or it holds an HTML comment marker, which would open or
 * close a comment in the ticket.
 */
function breaksTicket(line: string): string | undefined {
  if (scan(line, 0).sections.length > 0) return 'starts a heading: ' + JSON.stringify(line) + ' - fix: reword the line so that it does not start with "##"';
  return commentMarker(line, 'line');
}

/**
 * The warning for intent lines that leave a code fence open. They are written as they stand, so the fence runs over the headings below; the lines of the other lists are written as list
 * items, which open no fence. Called with lines that hold no heading, so a heading added after them is lost only to an open fence.
 */
function openFence(lines: readonly string[], what: string, warnings: string[]): void {
  if (scan([...lines, '## after'].join('\n'), 0).sections.length > 0) return;
  warnings.push(what + ' opens a code fence that no line closes, so the fence hides the sections below it - fix: close the fence or take the line out');
}

/** A list of lines: every entry one line of text that breaks no ticket; the count is checked by the caller. */
function lineList(value: unknown, what: string, problems: string[]): string[] | undefined {
  if (!Array.isArray(value)) {
    problems.push(what + ' must be a list of lines, one "- text" entry per line');
    return undefined;
  }
  const out: string[] = [];
  let bad = false;
  for (const entry of value) {
    const line = oneLine(entry, what + ' line');
    if (typeof line !== 'string') {
      problems.push(line.problem.replace(' is missing or empty', ' has an empty or non-text entry'));
      bad = true;
      break;
    }
    const fault = breaksTicket(line);
    if (fault !== undefined) {
      problems.push(what + ' line ' + fault);
      bad = true;
      break;
    }
    out.push(line);
  }
  return bad ? undefined : out;
}

/** The ids of an `after:` list as 1-based numbers; a scalar counts as a list of one. */
function afterList(value: unknown, n: number, count: number, problems: string[]): number[] {
  const label = 'story ' + n;
  const entries = value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
  const out: number[] = [];
  for (const entry of entries) {
    if (typeof entry !== 'string' || !/^(0|[1-9][0-9]{0,8})$/.test(entry)) {
      problems.push(label + ': after takes story numbers, such as after: [1, 2]');
      return [];
    }
    const k = Number(entry);
    if (k < 1 || k > count) problems.push(label + ': after ' + k + ' is outside the list of ' + count + ' stories');
    else if (k === n) problems.push(label + ': after ' + k + ' names the story itself');
    else if (k > n) problems.push(label + ': after ' + k + ' names a later story, so the depends_on order would not be acyclic');
    else if (!out.includes(k)) out.push(k);
  }
  return out.sort((a, b) => a - b);
}

/**
 * A story's `touches`: a list of repository paths, each one line of text, relative and inside the repository (no leading slash, no drive
 * letter, no `..` segment, no backslash, no backtick, no control character), at most thirty, and none with a comment marker, since each is written into the epic's `## Approach`. Entries are only compared and printed, never opened (T-15-41).
 */
function touchesList(value: unknown, n: number, problems: string[]): string[] | undefined {
  const label = 'story ' + n + ': touches';
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    problems.push(label + ' must be a list of paths, one "- path" entry per line');
    return undefined;
  }
  if (value.length > MAX_TOUCHES) {
    problems.push(label + ' holds ' + value.length + ' entries: at most ' + MAX_TOUCHES);
    return undefined;
  }
  const out: string[] = [];
  for (const entry of value) {
    const bad = typeof entry !== 'string' || entry.trim() === '' || [...entry].some((c) => c === '\\' || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 || c === '`') || /^([/]|[A-Za-z]:)/.test(entry.trim()) || entry.trim().split('/').includes('..');
    if (bad) {
      problems.push(label + ' entry ' + (typeof entry === 'string' ? JSON.stringify(entry.trim()) : 'that is not text') + ' must be a path inside the repository: no leading slash, no drive letter, no .. segment, no backslash, no backtick');
      return undefined;
    }
    const marker = commentMarker((entry as string).trim(), 'touches entry');
    if (marker !== undefined) {
      problems.push(label + ' entry ' + marker);
      return undefined;
    }
    const path = spelled(entry as string);
    if (path === undefined) {
      problems.push(label + ' entry ' + JSON.stringify((entry as string).trim()) + ' names no path inside the repository');
      return undefined;
    }
    if (!out.includes(path)) out.push(path);
  }
  return out.length === 0 ? undefined : out;
}

/**
 * One story's line of the epic's `## Approach`: the id, the title, the ids it waits for and the files it touches. Each touched path is printed as a code span, so a Markdown character
 * in a path cannot break the line; `touchesList` has already refused a path with a backtick, which a code span could not hold.
 */
export function approachLine(id: string, story: SplitStory, after: readonly string[]): string {
  return '- ' + id + ' ' + story.title + (after.length > 0 ? ' \u2014 after ' + after.join(', ') : '') + (story.touches === undefined ? '' : ' \u2014 touches ' + story.touches.map((t) => '`' + t + '`').join(', '));
}

/** One spelling for a path: a leading `./`, `.` segments and doubled slashes are dropped, a trailing slash stays; undefined when no segment is left. Review C-WR-04. */
function spelled(raw: string): string | undefined {
  const segments = raw.trim().split('/').filter((s) => s !== '' && s !== '.');
  return segments.length === 0 ? undefined : segments.join('/') + (raw.trim().endsWith('/') ? '/' : '');
}

const segmentsOf = (path: string): string[] => path.split('/').filter((s) => s !== '').map((s) => s.toLowerCase());

/**
 * The more specific of two overlapping paths, or undefined when neither is the other or inside it. Compared by whole segments and case-folded (Windows and macOS file systems do not tell `Src`
 * from `src`), so a path that has children is a folder whatever its spelling: `src` holds `src/x.ts`, and `src/a/b` does not hold `src/a/bc`. Review C-WR-04.
 */
function sharedPath(a: string, b: string): string | undefined {
  const x = segmentsOf(a);
  const y = segmentsOf(b);
  const inside = (outer: string[], inner: string[]): boolean => outer.length <= inner.length && outer.every((s, i) => s === inner[i]);
  if (!inside(x, y) && !inside(y, x)) return undefined;
  return x.length >= y.length ? a : b;
}

/**
 * D-02 (15-19): every pair of stories whose `touches` share a file, or where one names a folder holding the other's path, must be
 * chained: the later story reaches the earlier one through `after`, directly or through other stories. One problem per pair, naming both
 * stories and the shared path. `after` only names earlier stories, so reachability is a walk back from the later story.
 */
function unchained(stories: readonly SplitStory[], problems: string[]): void {
  const waits = stories.map(() => new Set<number>());
  stories.forEach((s, i) => {
    for (const k of s.after) {
      waits[i].add(k);
      for (const deeper of waits[k - 1]) waits[i].add(deeper);
    }
  });
  for (let j = 1; j < stories.length; j++) {
    for (let i = 0; i < j; i++) {
      if (waits[j].has(i + 1)) continue;
      const found = (stories[i].touches ?? []).flatMap((a) => (stories[j].touches ?? []).flatMap((b) => sharedPath(a, b) ?? []))[0];
      if (found !== undefined) {
        problems.push('stories ' + (i + 1) + ' and ' + (j + 1) + ' both touch ' + found + ' and neither waits for the other: add after: [' + (i + 1) + '] to story ' + (j + 1) + ', or split the shared piece out');
      }
    }
  }
}

/** `id` of the epic or a story: optional, one line when given. */
function idOf(value: unknown, what: string, problems: string[]): string | undefined {
  if (value === undefined) return undefined;
  const id = oneLine(value, what + ' id');
  if (typeof id === 'string') return id;
  problems.push(id.problem);
  return undefined;
}

function unknownKeys(map: Record<string, unknown>, known: readonly string[], what: string, problems: string[]): void {
  for (const key of Object.keys(map)) if (!known.includes(key)) problems.push(what + ': unknown key "' + key + '" (known: ' + known.join(', ') + ')');
}

/**
 * Read a split file: the epic's `title`, `intent` (one to five lines) and `vetoes`, an optional `done_when` (one to three lines; a split with no stories needs it), and two to ten `stories`, each with a `title`,
 * an `intent` and an optional `after` of earlier story numbers and an optional `touches` (the files and folders the scout found it likely to edit; two stories that share one are chained by `after` or refused). An optional `decisions` list holds the epic's Decisions, one line each and
 * without a D- number. A line of an intent, of the vetoes, of the decisions or of the done-when list that starts a section heading or holds a comment marker is a problem, since it would
 * break the ticket, and so is a title or a `touches` entry that holds a comment marker, since it would hide the stories after it. Returns the split when nothing is wrong, else only the problems,
 * one per fault, each naming the epic or the story, and in both cases the warnings (an intent that leaves a code fence open), which refuse nothing. Nothing here touches a file; a story that names itself or a later story in
 * `after` is refused, so the depends_on graph the stories get is acyclic by construction.
 */
export function parseSplit(text: string): { split?: Split; problems: string[]; warnings: string[] } {
  const warnings: string[] = [];
  const doc = parseDocument(text, { schema: 'core', customTags: stringNumerics });
  if (doc.errors.length > 0) return { problems: ['the split is not valid YAML: ' + doc.errors[0].message.split('\n')[0]], warnings };
  const root: unknown = doc.toJS();
  if (!isRecord(root)) return { problems: ['the split must be a YAML mapping with title, intent, vetoes and stories'], warnings };
  const problems: string[] = [];
  unknownKeys(root, EPIC_KEYS, 'epic', problems);

  const title = titleLine(root.title, 'epic title');
  if (typeof title !== 'string') problems.push(title.problem);
  const id = idOf(root.id, 'epic', problems);

  let intent: string[] | undefined;
  if (root.intent === undefined) problems.push('epic intent is missing: one to five lines');
  else {
    intent = lineList(root.intent, 'epic intent', problems);
    if (intent !== undefined && (intent.length < 1 || intent.length > MAX_INTENT)) {
      problems.push('epic intent is ' + intent.length + ' lines: one to at most five lines');
      intent = undefined;
    }
    if (intent !== undefined) openFence(intent, 'epic intent', warnings);
  }
  const vetoes = root.vetoes === undefined || root.vetoes === null ? [] : lineList(root.vetoes, 'epic vetoes', problems);
  const decisions = root.decisions === undefined || root.decisions === null ? [] : lineList(root.decisions, 'epic decisions', problems);
  const numbered = decisions?.findIndex((d) => /^D-[0-9]/.test(d)) ?? -1;
  if (numbered >= 0) problems.push('epic decision ' + (numbered + 1) + ' starts with a D- number: write it without one, the command numbers the decisions D-01, D-02 in order');

  let doneWhen: string[] | undefined;
  if (root.done_when !== undefined) {
    doneWhen = lineList(root.done_when, 'epic done_when', problems);
    if (doneWhen !== undefined && (doneWhen.length < 1 || doneWhen.length > MAX_DONE_WHEN)) {
      problems.push('epic done_when is ' + doneWhen.length + ' lines: one to at most three lines');
      doneWhen = undefined;
    }
  }

  const stories: SplitStory[] = [];
  const noStories = root.stories === undefined || root.stories === null || (Array.isArray(root.stories) && root.stories.length === 0);
  if (noStories) {
    // an epic without stories is a goal epic: it needs its done-when line, and a bad done_when has already reported itself
    if (root.done_when === undefined) problems.push('stories must be a list of ' + MIN_STORIES + ' to ' + MAX_STORIES + ' stories, or give done_when for a goal epic with no stories yet');
  } else if (!Array.isArray(root.stories)) problems.push('stories must be a list of ' + MIN_STORIES + ' to ' + MAX_STORIES + ' stories');
  else if (root.stories.length < MIN_STORIES || root.stories.length > MAX_STORIES) {
    problems.push('the split holds ' + root.stories.length + ' stories: it needs two to ten stories');
  } else {
    const count = root.stories.length;
    root.stories.forEach((item: unknown, i: number) => {
      const n = i + 1;
      const label = 'story ' + n;
      if (!isRecord(item)) {
        problems.push(label + ' must be a mapping with title, intent and optional after');
        return;
      }
      unknownKeys(item, STORY_KEYS, label, problems);
      const t = titleLine(item.title, label + ' title');
      if (typeof t !== 'string') problems.push(t.problem);
      const sid = idOf(item.id, label, problems);
      let lines: string[] | undefined;
      if (item.intent === undefined) problems.push(label + ' intent is missing: one to five lines');
      else {
        lines = lineList(item.intent, label + ' intent', problems);
        if (lines !== undefined && (lines.length < 1 || lines.length > MAX_INTENT)) {
          problems.push(label + ' intent is ' + lines.length + ' lines: one to at most five lines');
          lines = undefined;
        }
        if (lines !== undefined) openFence(lines, label + ' intent', warnings);
      }
      const after = afterList(item.after, n, count, problems);
      const touches = touchesList(item.touches, n, problems);
      if (typeof t === 'string' && lines !== undefined) {
        stories.push({ title: t, intent: lines, after, ...(sid === undefined ? {} : { id: sid }), ...(touches === undefined ? {} : { touches }) });
      }
    });
    // the chain check reads whole stories, so it runs only when every story read cleanly
    if (problems.length === 0 && stories.length === count) unchained(stories, problems);
  }

  if (problems.length > 0 || typeof title !== 'string' || intent === undefined || vetoes === undefined || decisions === undefined) return { problems, warnings };
  return { split: { title, intent, vetoes, decisions, stories, ...(doneWhen === undefined ? {} : { doneWhen }), ...(id === undefined ? {} : { id }) }, problems, warnings };
}
