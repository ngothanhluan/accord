// ST-LN-81: the one function that judges a scout report against host facts it is given (a tracked path list and
// a read callback). Pure: no node import, no filesystem; the CLI hands it the working tree's or a commit's facts.
import { matches } from '../gate/scope.js';
import { configLists } from '../load/config.js';
import { normaliseText, splitFrontmatter } from '../load/frontmatter.js';
import { isResearchRecord } from '../load/research.js';
import { parseYamlMap } from '../load/yaml.js';
import { LINE_CAP, patternShape } from './pattern.js';
import { otherPath, parseScoutReport } from './report.js';
import type { Citation } from './report.js';

export interface ScoutFacts {
  path?: string; // the report's repository path, when it lies inside the repository
  ticket?: string; // the id of the ticket the report is for; wins over the id a saved report's own path names
  text: string; // the report
  tracked: readonly string[]; // every path git tracks, posix
  read: (paths: readonly string[]) => (string | undefined)[]; // text of each tracked path, undefined when unreadable
  config?: string; // the working tree's accord/config.yml text
  rendered?: readonly string[]; // the paths accord skills sync writes
  // Phase 08.9.3 D-05: the files of each other repository the report names (`<name>:<path>`), as that repository's own tracked list and reads at its default-branch tip, keyed by the repository name. A name absent from the map is a
  // repository the report names and the host could not offer (config declares no such `repos.<name>`): each path of it fails, naming the repository.
  others?: ReadonlyMap<string, Pick<ScoutFacts, 'tracked' | 'read'>>;
  // PR #459 review: whether a repository path (posix, no `..`) is a folder on disk in the checked tree; absent, no absent claim holds with nothing searched
  folder?: (path: string) => boolean;
}
export interface ScoutLane {
  expected: string[];
  areas: string[];
  sensitive: { path: string; entry: string; area: string; line: number }[];
  lifts: string[];
}
export interface ScoutResult {
  failures: string[];
  expanded: { from: string; to: string }[]; // each shortened path the check read as the one tracked file it ends
  // Phase 10 live check: what the check read as holding without a search or as no path at all (an absent claim about a folder git tracks no file under, a ## Files bullet that is a label); present only when there is one
  notes?: string[];
  lane?: ScoutLane;
  skipped?: string;
}

const SLICE = 100;
const CLAIM_CAP = 80;

/** A claim as printed: backslashes to slashes, whitespace runs to one space, cut at 80 characters with `...`. */
export function printedClaim(claim: string): string {
  const flat = claim.replace(/\\/g, '/').replace(/\s+/g, ' ');
  return flat.length > CLAIM_CAP ? flat.slice(0, CLAIM_CAP) + '...' : flat;
}

const byCodePoint = (a: string, b: string): number => {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] !== y[i]) return x[i].codePointAt(0)! - y[i].codePointAt(0)!;
  }
  return x.length - y.length;
};

/** The lines of a file's text after BOM and CRLF normalisation, one trailing empty element dropped. */
function linesOf(text: string): string[] {
  const lines = normaliseText(text).split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Which tracked paths a list of folder or file entries covers: `\` becomes `/`, a leading `./` goes, and `.`, `/`
 * and the empty string mean the root. An entry covers a path when it is the root, ends in `/` and the path starts
 * with it, is a folder (some tracked path sits below it) the path is below, or is the path itself.
 */
function coverage(entries: readonly string[], tracked: readonly string[]): (path: string) => boolean {
  const tests = entries.map((raw) => {
    const e = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (e === '.' || e === '/' || e === '') return (): boolean => true;
    const folder = !e.endsWith('/') && tracked.some((t) => t.startsWith(e + '/'));
    return (p: string): boolean => (e.endsWith('/') && p.startsWith(e)) || (folder && p.startsWith(e + '/')) || p === e;
  });
  return (p) => tests.some((t) => t(p));
}

/**
 * Phase 10 live check, PR #459 review: an Absent row's folder entry that is a plain repository path (no root, glob, `..`, drive, colon or repository name) with no tracked path under it or equal to it in any
 * letter case is `folder` when the host says it is a folder on disk and `missing` when the host says it is not; any other entry, or any entry without `folder` (a commit's facts), is `other`.
 */
function untrackedFolder(raw: string, lowerTracked: readonly string[], folder: ScoutFacts['folder']): 'folder' | 'missing' | 'other' {
  const e = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (e === '' || e === '.' || e.startsWith('/') || /[*?[\]{}:]/.test(e) || e.split('/').some((s) => s === '' || s === '.' || s === '..')) return 'other';
  const low = e.toLowerCase();
  if (lowerTracked.some((t) => t === low || t.startsWith(low + '/'))) return 'other';
  if (folder === undefined) return 'other';
  return folder(e) ? 'folder' : 'missing';
}

/** The text of each path, read in slices of at most 100; undefined where a file cannot be read. */
function readAll(facts: Pick<ScoutFacts, 'read'>, paths: readonly string[]): (string | undefined)[] {
  const out: (string | undefined)[] = [];
  for (let i = 0; i < paths.length; i += SLICE) out.push(...facts.read(paths.slice(i, i + SLICE)));
  return out;
}

/**
 * The one tracked path that ends with `/` + `path`, so a shortened path reads as the file it names; undefined when no
 * tracked path or more than one does. The caller expands only a path git does not track as written.
 */
export function expandPath(path: string, tracked: readonly string[]): string | undefined {
  if (path === '') return undefined;
  const tail = '/' + path;
  const hits = tracked.filter((t) => t.endsWith(tail));
  return hits.length === 1 ? hits[0] : undefined;
}

const SAVED_REPORT = /^accord\/tickets\/([^/]+)\/scout\.md$/;

/**
 * The files no Absent row searches: the report itself and, for a report of a ticket (a saved report, or any report
 * checked with a ticket id), its ticket file, everything under the ticket's folder, and the research records its
 * ticket lists. A missing or unreadable ticket adds no record.
 */
function ownFiles(facts: ScoutFacts, tracked: readonly string[]): Set<string> {
  const own = new Set<string>();
  if (facts.path !== undefined) own.add(facts.path);
  const id = facts.ticket ?? (facts.path === undefined ? undefined : SAVED_REPORT.exec(facts.path)?.[1]);
  if (id === undefined) return own;
  const ticket = 'accord/tickets/' + id + '.md';
  own.add(ticket);
  for (const p of tracked) if (p.startsWith('accord/tickets/' + id + '/')) own.add(p);
  const text = facts.read([ticket])[0];
  if (text === undefined) return own;
  const yaml = splitFrontmatter(text).yaml;
  if (yaml === null) return own;
  const research = parseYamlMap(ticket, yaml, 1).map?.research;
  if (!Array.isArray(research)) return own;
  for (const entry of research) if (typeof entry === 'string' && isResearchRecord(entry)) own.add(entry);
  return own;
}

const TEST_FOLDER = new Set(['test', 'tests', '__tests__']);
const isTestFile = (path: string): boolean => {
  const segments = path.split('/');
  const name = segments[segments.length - 1];
  return segments.slice(0, -1).some((s) => TEST_FOLDER.has(s)) || name.includes('.test.') || name.includes('.spec.');
};

/** The lane numbers of lane.md over the listed files: expected files, code areas, sensitive matches and the lifts. */
function laneOf(facts: ScoutFacts, listed: readonly string[]): ScoutLane {
  const lists = configLists(facts.config);
  const rendered = new Set(facts.rendered ?? []);
  // D-05: a file of another repository counts as an expected file and sits in an area of its own (`<name>:<folder>`); this repository's generated and rendered paths and its test-folder names are read over that repository's own path
  const expected = listed.filter((p) => {
    const other = otherPath(p);
    return !isTestFile(other?.path ?? p) && (other !== undefined || (!rendered.has(p) && !lists.generated.some((e) => matches(e, p))));
  });
  const areaOf = (path: string): string => (path.includes('/') ? path.split('/').slice(0, -1).slice(0, 4).join('/') : '.');
  const areas = [
    ...new Set(
      expected.map((p) => {
        const other = otherPath(p);
        return other === undefined ? areaOf(p) : `${other.repo}:${areaOf(other.path)}`;
      }),
    ),
  ].sort(byCodePoint);
  const sensitive = listed.flatMap((path) =>
    lists.sensitive.filter((e) => matches(e.path, path)).map((e) => ({ path, entry: e.path, area: e.area, line: e.line })),
  );
  const lifts = [
    ...(expected.length > 5 ? ['more than 5 expected files'] : []),
    ...(areas.length > 3 ? ['more than 3 code areas'] : []),
    ...(sensitive.length > 0 ? ['a listed sensitive area'] : []),
  ];
  return { expected, areas, sensitive, lifts };
}

/** The facts of the other repositories a report names (D-05), each one's tracked set made once. */
interface OtherFiles {
  facts(repo: string): Pick<ScoutFacts, 'tracked' | 'read'> | undefined;
  holds(repo: string, path: string): boolean;
}

function otherFilesOf(map: ScoutFacts['others']): OtherFiles | undefined {
  if (map === undefined) return undefined;
  const sets = new Map<string, Set<string>>();
  return {
    facts: (repo) => map.get(repo),
    holds: (repo, path) => {
      const found = map.get(repo);
      if (found === undefined) return false;
      let set = sets.get(repo);
      if (set === undefined) {
        set = new Set(found.tracked);
        sets.set(repo, set);
      }
      return set.has(path);
    },
  };
}

const notDeclared = (repo: string): string => `the report names repository ${repo}, and accord/config.yml has no repos.${repo}`;

/** The failures of citations whose path is already expanded: a path git does not track, one that cannot be read, a line beyond the file. Each tracked cited path is read once. */
function citationProblems(citations: readonly Citation[], trackedSet: ReadonlySet<string>, facts: Pick<ScoutFacts, 'read'>, others?: OtherFiles): string[] {
  const failures: string[] = [];
  const own = citations.filter((c) => otherPath(c.path) === undefined);
  const cited = [...new Set(own.map((c) => c.path).filter((p) => trackedSet.has(p)))];
  const citedTexts = new Map<string, string | undefined>();
  readAll(facts, cited).forEach((text, i) => citedTexts.set(cited[i], text));
  // D-05: the files of another repository are read in batches of that repository's own facts, keyed by the path as cited (`<name>:<path>`)
  const byRepo = new Map<string, string[]>();
  for (const c of citations) {
    const other = otherPath(c.path);
    if (other === undefined || !others?.holds(other.repo, other.path)) continue;
    byRepo.set(other.repo, [...new Set([...(byRepo.get(other.repo) ?? []), other.path])]);
  }
  for (const [repo, paths] of byRepo) readAll(others!.facts(repo)!, paths).forEach((text, i) => citedTexts.set(`${repo}:${paths[i]}`, text));
  for (const c of citations) {
    const where = 'citation ' + c.text + ' does not resolve: ';
    const other = otherPath(c.path);
    if (other !== undefined) {
      if (others?.facts(other.repo) === undefined) {
        failures.push(where + notDeclared(other.repo));
        continue;
      }
      if (!others.holds(other.repo, other.path)) {
        failures.push(where + 'git does not track ' + c.path);
        continue;
      }
    } else if (!trackedSet.has(c.path)) {
      failures.push(where + 'git does not track ' + c.path);
      continue;
    }
    const text = citedTexts.get(c.path);
    if (text === undefined) {
      failures.push(where + c.path + ' cannot be read');
      continue;
    }
    const count = linesOf(text).length;
    if (c.numbers.some((n) => n < 1 || n > count)) failures.push(where + c.path + ' has ' + count + ' lines');
  }
  return failures;
}

/**
 * The failures of the `path:line` citations in `evidence`, one line of text, and of nothing else: no section is read, so no `## Absent` row can exist and no pattern is ever run.
 * A path git does not track as written, but exactly one tracked path ends with, is that file, as in `scoutCheck`. A line break in `evidence` reads as a space.
 */
export function citationFailures(evidence: string, facts: Pick<ScoutFacts, 'tracked' | 'read'>): string[] {
  const tracked = [...facts.tracked].sort(byCodePoint);
  const trackedSet = new Set(tracked);
  const flat = evidence.replace(/[\r\n]/g, ' ');
  const citations = parseScoutReport('## Facts\n- ' + flat + '\n').citations.map((c) => ({ ...c, path: trackedSet.has(c.path) ? c.path : (expandPath(c.path, tracked) ?? c.path) }));
  return citationProblems(citations, trackedSet, facts);
}

export function scoutCheck(facts: ScoutFacts): ScoutResult {
  const report = parseScoutReport(facts.text, { repos: true });
  const others = otherFilesOf(facts.others);
  const tracked = [...facts.tracked].sort(byCodePoint);
  const trackedSet = new Set(tracked);
  const failures: string[] = [];
  // A path git does not track as written, but exactly one tracked path ends with, is that file; every expansion is
  // recorded so the caller can print what the check assumed. `## New files` is never expanded.
  const expanded: { from: string; to: string }[] = [];
  const expand = (path: string): string => {
    if (trackedSet.has(path) || otherPath(path) !== undefined) return path;
    const to = expandPath(path, tracked);
    if (to === undefined) return path;
    if (!expanded.some((e) => e.from === path)) expanded.push({ from: path, to });
    return to;
  };
  // Phase 10 live check and PR #459 review: a bullet that opens with one word with no / and no ., ending in `:` or followed by text (`- Tests:`, `- Updated ...`), whose word no tracked file is named in any letter case,
  // opens with a label: the word is not a path, and the backtick paths after it are still checked. A lone word (`- Makefle`), a name a tracked file has (`Makefile`, `makefile`) and any entry with a / or a . (`gate.ts`)
  // stays a path, so a wrong path or a bare name of two files still fails.
  const notes: string[] = [];
  const names = new Set(tracked.map((t) => t.slice(t.lastIndexOf('/') + 1).toLowerCase()));
  const files = report.fileBullets
    ?.flatMap((bullet) => {
      if (bullet.label === undefined || names.has(bullet.label.toLowerCase())) return [...bullet.entries, ...bullet.after];
      notes.push('## Files bullet ' + bullet.label + ' is not a path: it has no / or . and git tracks no file of that name, so it is not counted');
      return bullet.after;
    })
    .map(expand);
  const citations = report.citations.map((c) => ({ ...c, path: expand(c.path) }));
  if (report.files === undefined) failures.push('the report has no ## Files section, so no lane numbers can be computed');
  failures.push(...report.faults);
  for (const path of files ?? []) {
    const other = otherPath(path);
    if (other === undefined) {
      if (!trackedSet.has(path)) failures.push('## Files lists ' + path + ', which git does not track');
    } else if (others?.facts(other.repo) === undefined) failures.push('## Files lists ' + path + ': ' + notDeclared(other.repo));
    else if (!others.holds(other.repo, other.path)) failures.push('## Files lists ' + path + ', which git does not track in repository ' + other.repo);
  }
  for (const path of report.newFiles) {
    const other = otherPath(path);
    if (other === undefined) {
      if (trackedSet.has(path)) failures.push('## New files lists ' + path + ', which git already tracks');
    } else if (others?.facts(other.repo) === undefined) failures.push('## New files lists ' + path + ': ' + notDeclared(other.repo));
    else if (others.holds(other.repo, other.path)) failures.push('## New files lists ' + path + ', which git already tracks in repository ' + other.repo);
  }

  failures.push(...citationProblems(citations, trackedSet, facts, others));

  const own = report.absent.length > 0 ? ownFiles(facts, tracked) : new Set<string>();
  const lowerTracked = report.absent.length > 0 ? tracked.map((t) => t.toLowerCase()) : [];
  for (const row of report.absent) {
    const where = 'absent claim "' + printedClaim(row.claim) + '" (row ' + row.line + '): ';
    // T-08.4-27: the pattern is read, not run, until its text proves it cheap; a pattern that is not fails its row and is never run
    const shape = patternShape(row.pattern);
    if (shape.problem !== undefined) {
      failures.push(where + 'its pattern is refused: ' + shape.problem);
      continue;
    }
    let pattern: RegExp;
    try {
      pattern = new RegExp(row.pattern);
    } catch {
      failures.push(where + 'its pattern is not a valid JavaScript regular expression');
      continue;
    }
    const covers = coverage(row.folders, tracked);
    const covered = tracked.filter((p) => covers(p));
    // Phase 10 live check, PR #459 review: a claim about folders git tracks no file under holds with nothing searched only when every folder of the row is a plain folder path that the host says is a folder on disk
    // and that no tracked path sits under in another letter case (BUG-LN-28: `.agents/`). A wrong or missing folder, a glob, a file, another repository's folder or a miscased folder keeps the failure below, as do
    // folders whose tracked files are all left out (the report's own files, rendered agent text).
    const kinds = covered.length === 0 ? row.folders.map((f) => untrackedFolder(f, lowerTracked, facts.folder)) : [];
    if (covered.length === 0 && kinds.every((k) => k === 'folder')) {
      notes.push(where + 'git tracks no file under ' + row.folders.join(', ').replace(/\\/g, '/') + ', so the claim holds with nothing searched');
      continue;
    }
    // PR #459 follow-up: a folder that is no folder on disk is named with the fix a scout can make alone on a retry (BUG-LN-28); the fact goes under ## Facts, which the check reads only for citations
    const missing = row.folders.filter((_, i) => kinds[i] === 'missing');
    if (missing.length > 0) {
      failures.push(
        where + missing.join(', ').replace(/\\/g, '/') + ' is no folder on disk, so nothing was searched; check the folder name, or state that the folder does not exist under ## Facts instead of an Absent row',
      );
      continue;
    }
    const searched = covered.filter((p) => !own.has(p) && !p.startsWith('.claude/') && !p.startsWith('.agents/'));
    if (searched.length === 0) {
      failures.push(where + 'its folders cover no tracked file');
      continue;
    }
    const allowed = coverage(row.allowed, tracked);
    const unallowed = searched.filter((p) => !allowed(p));
    const texts = readAll(facts, unallowed);
    unallowed.forEach((path, i) => {
      const text = texts[i];
      if (text === undefined) return;
      const n = linesOf(text).findIndex((l) => (!shape.unbounded || l.length <= LINE_CAP) && pattern.test(l));
      if (n >= 0) failures.push(where + path + ':' + (n + 1) + ' matches its pattern outside its allowed hits');
    });
  }

  const result: ScoutResult = { failures, expanded };
  if (notes.length > 0) result.notes = notes;
  if (files !== undefined) result.lane = laneOf(facts, [...new Set([...files, ...report.newFiles])].sort(byCodePoint));
  if (report.skipped !== undefined) result.skipped = report.skipped;
  return result;
}
