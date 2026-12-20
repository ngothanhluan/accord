// ST-LN-81: the one function that judges a scout report against host facts it is given (a tracked path list and
// a read callback). Pure: no node import, no filesystem; the CLI hands it the working tree's or a commit's facts.
import { matches } from '../gate/scope.js';
import { configLists } from '../load/config.js';
import { normaliseText, splitFrontmatter } from '../load/frontmatter.js';
import { isResearchRecord } from '../load/research.js';
import { parseYamlMap } from '../load/yaml.js';
import { buildCandidates, CANDIDATE_CAP, isTestFile } from './candidates.js';
import type { Candidate } from './candidates.js';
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
  // The repositories the report names whose clone is not on this machine: nothing of theirs is read, so no path or citation of them is judged. The host says so to the person; it is never a pass of those files.
  unchecked?: ReadonlySet<string>;
  // Phase 9 D-05: judge the wiring candidates of the reply's `## Files` (a check of a fresh reply); off for a saved report, an approval and the offline scorers, which ask for no candidate (R4)
  candidates?: boolean;
}
export interface ScoutLane {
  expected: string[];
  areas: string[];
  sensitive: { path: string; entry: string; area: string; line: number }[];
  lifts: string[];
}
/** Phase 9 D-08: the kind of each failure `scoutCheck` returns, in `ScoutResult.kinds` (one per failure, same order), so a run record names what failed without parsing prose. */
export const SCOUT_FAILURE_KINDS = [
  'no-files',
  'table-fault',
  'files-untracked',
  'files-other-repo',
  'new-files-tracked',
  'new-files-other-repo',
  'citation',
  'absent-refused',
  'absent-invalid',
  'absent-no-folder',
  'absent-contradicted',
  'candidate-unanswered',
  'wiring-fault',
  'wiring-over-cap',
] as const;
export type ScoutFailureKind = (typeof SCOUT_FAILURE_KINDS)[number];

export interface ScoutResult {
  failures: string[];
  kinds: ScoutFailureKind[]; // the kind of each failure, same length and order as `failures`

  expanded: { from: string; to: string }[]; // each shortened path the check read as the one tracked file it ends
  lane?: ScoutLane;
  skipped?: string;
  // Phase 9 D-05, D-06: set when the candidates were judged (no other failure, R4): the listed candidates, how many were left out by the cap, the `<name>:<path>` seeds that seeded nothing, and how many listed ones the reply confirmed, rejected or left unanswered
  candidates?: { listed: Candidate[]; left: number; otherSeeds: number; confirmed: number; rejected: number; unanswered: number };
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
function citationProblems(citations: readonly Citation[], trackedSet: ReadonlySet<string>, facts: Pick<ScoutFacts, 'read'>, others?: OtherFiles, unchecked?: ReadonlySet<string>): string[] {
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
      if (unchecked?.has(other.repo) === true) continue;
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
  const kinds: ScoutFailureKind[] = [];
  const fail = (kind: ScoutFailureKind, text: string): void => {
    failures.push(text);
    kinds.push(kind);
  };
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
  const files = report.files?.map(expand);
  const citations = report.citations.map((c) => ({ ...c, path: expand(c.path) }));
  if (report.files === undefined) fail('no-files', 'the report has no ## Files section, so no lane numbers can be computed');
  for (const f of report.faults) fail('table-fault', f);
  for (const f of report.wiringFaults) fail('wiring-fault', f);
  // Ruling "`## Wiring` has its own budget": the one length rule, and only for a fresh reply judged for candidates; no line outside `## Wiring` is counted (Ruling "no check of the rest's 30-line cap")
  if (facts.candidates === true && report.wiringLines !== undefined && report.wiringLines > CANDIDATE_CAP) {
    fail('wiring-over-cap', '## Wiring has ' + report.wiringLines + ' lines that are not blank, over its own budget of ' + CANDIDATE_CAP + ' (one line per candidate)');
  }
  // D-06: an answer must agree with `## Files`: a candidate marked touched is listed there, one marked untouched is not
  if (files !== undefined) {
    const listedFiles = new Set(files);
    for (const w of report.wiring) {
      const path = expand(w.path);
      if (w.touched && !listedFiles.has(path)) fail('wiring-fault', '## Wiring line ' + w.line + ' marks ' + path + ' touched, but ## Files does not list it; a touched candidate goes into ## Files');
      else if (!w.touched && listedFiles.has(path)) fail('wiring-fault', '## Wiring line ' + w.line + ' marks ' + path + ' untouched, but ## Files lists it');
    }
  }
  for (const path of files ?? []) {
    const other = otherPath(path);
    if (other === undefined) {
      // Patch 0.25.1 (Phase 10 live check, BUG-LN-27): the line says what the scout can fix alone on a retry; a bullet that is no tracked path still fails
      if (!trackedSet.has(path)) fail('files-untracked', '## Files lists ' + path + ', which git does not track; ## Files takes one tracked path per bullet in backticks, and labels and notes go under ## Facts');
    } else if (facts.unchecked?.has(other.repo) === true) continue;
    else if (others?.facts(other.repo) === undefined) fail('files-other-repo', '## Files lists ' + path + ': ' + notDeclared(other.repo));
    else if (!others.holds(other.repo, other.path)) fail('files-other-repo', '## Files lists ' + path + ', which git does not track in repository ' + other.repo);
  }
  for (const path of report.newFiles) {
    const other = otherPath(path);
    if (other === undefined) {
      if (trackedSet.has(path)) fail('new-files-tracked', '## New files lists ' + path + ', which git already tracks');
    } else if (facts.unchecked?.has(other.repo) === true) continue;
    else if (others?.facts(other.repo) === undefined) fail('new-files-other-repo', '## New files lists ' + path + ': ' + notDeclared(other.repo));
    else if (others.holds(other.repo, other.path)) fail('new-files-other-repo', '## New files lists ' + path + ', which git already tracks in repository ' + other.repo);
  }

  for (const c of citationProblems(citations, trackedSet, facts, others, facts.unchecked)) fail('citation', c);

  const own = report.absent.length > 0 ? ownFiles(facts, tracked) : new Set<string>();
  for (const row of report.absent) {
    const where = 'absent claim "' + printedClaim(row.claim) + '" (row ' + row.line + '): ';
    // T-08.4-27: the pattern is read, not run, until its text proves it cheap; a pattern that is not fails its row and is never run
    const shape = patternShape(row.pattern);
    if (shape.problem !== undefined) {
      fail('absent-refused', where + 'its pattern is refused: ' + shape.problem);
      continue;
    }
    let pattern: RegExp;
    try {
      pattern = new RegExp(row.pattern);
    } catch {
      fail('absent-invalid', where + 'its pattern is not a valid JavaScript regular expression');
      continue;
    }
    const covers = coverage(row.folders, tracked);
    const searched = tracked.filter((p) => covers(p) && !own.has(p) && !p.startsWith('.claude/') && !p.startsWith('.agents/'));
    if (searched.length === 0) {
      // Patch 0.25.1 (Phase 10 live check, BUG-LN-28): folders git tracks nothing under say what the scout can fix alone on a retry; the row still fails, since a wrong folder name looks the same
      const none = !tracked.some(covers);
      fail(
        'absent-no-folder',
        where +
          'its folders cover no tracked file' +
          (none ? ' (git tracks nothing under ' + row.folders.join(', ').replace(/\\/g, '/') + '), so nothing was searched; check the folder name, or state the fact under ## Facts instead of an Absent row' : ''),
      );
      continue;
    }
    const allowed = coverage(row.allowed, tracked);
    const unallowed = searched.filter((p) => !allowed(p));
    const texts = readAll(facts, unallowed);
    unallowed.forEach((path, i) => {
      const text = texts[i];
      if (text === undefined) return;
      const n = linesOf(text).findIndex((l) => (!shape.unbounded || l.length <= LINE_CAP) && pattern.test(l));
      if (n >= 0) fail('absent-contradicted', where + path + ':' + (n + 1) + ' matches its pattern outside its allowed hits');
    });
  }

  const result: ScoutResult = { failures, kinds, expanded };
  // D-05, D-06, R4: the candidates are judged only for a fresh reply (`facts.candidates`) with nothing else left to fix, whose `## Files` exists and which holds no `skipped:` line. A seed is a tracked path of this repository named in `## Files`
  // that `## Wiring` does not confirm (marks touched): a confirmed one seeds nothing, so the list is the same before and after an answer and never grows.
  if (facts.candidates === true && failures.length === 0 && files !== undefined && report.skipped === undefined) {
    const answers = new Map(report.wiring.map((w) => [expand(w.path), w.touched]));
    const confirmedPaths = new Set([...answers].filter(([, touched]) => touched).map(([path]) => path));
    // Ruling multi-repository tickets: a `<name>:<path>` row is no seed (buildCandidates counts it in `otherSeeds`)
    const seeds = files.filter((f) => !confirmedPaths.has(f));
    const made = buildCandidates({ seeds, tracked, read: facts.read, ...(facts.config === undefined ? {} : { config: facts.config }), ...(facts.rendered === undefined ? {} : { rendered: facts.rendered }) });
    const listedFiles = new Set(files);
    const unanswered = made.listed.filter((c) => !listedFiles.has(c.path) && !answers.has(c.path));
    for (const c of unanswered) {
      const reason = c.why === 'test' ? 'a test that imports ' + c.seed : c.why === 'importer' ? 'imports ' + c.seed : 'uses ' + (c.name ?? '') + ' from ' + c.seed;
      fail('candidate-unanswered', 'candidate ' + c.path + ' has no answer under ## Wiring (' + reason + ')');
    }
    result.candidates = {
      ...made,
      confirmed: made.listed.filter((c) => listedFiles.has(c.path) || answers.get(c.path) === true).length,
      rejected: made.listed.filter((c) => !listedFiles.has(c.path) && answers.get(c.path) === false).length,
      unanswered: unanswered.length,
    };
  }
  if (files !== undefined) result.lane = laneOf(facts, [...new Set([...files, ...report.newFiles])].sort(byCodePoint));
  if (report.skipped !== undefined) result.skipped = report.skipped;
  return result;
}
