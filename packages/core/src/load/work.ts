// Workflow-layer records (docs/specs/2026-10-12-workflow-layer-design.md §7-§10): plan.md, ledger.md,
// review.md under accord/tickets/<id>/, and accord/tests-baseline.txt. Pure string work; every parser
// normalises BOM and CRLF itself (D-38), so every encoding variant parses to one value.
import type { LoadFinding } from '../model/finding.js';
import type { Debug, Discuss, DiscussArea, Ledger, Line, Plan, PlanSlice, PlanTask, Review, Section } from '../model/snapshot.js';
import { fnv1a64 } from '../gate/hash.js';
import { trimLineEnd, visibleLines } from '../product/lines.js';
import { noSliceRecords, sliceRecords } from '../plan/slice-record.js';
import { proposalsOf } from '../product/proposed.js';
import { normaliseText, splitFrontmatter } from './frontmatter.js';
import { unfinishedEpisode, unfinishedLine } from './unfinished.js';
import { headingKey, LIST_MARKER, scan, stripHtmlComments, taskBlocks } from './sections.js';
import { parseYamlMap } from './yaml.js';

const TASK = /^Task\s+([1-9][0-9]*)\s*:\s*(.*)$/;
// Phase 15 D-09: `## Slice <n>: <title>`, with its own three fields. One flat quantifier per group, no nested repeat (T-15-28).
const SLICE = /^Slice\s+([1-9][0-9]*)\s*:\s*(.*)$/;
// Review B-WR-04: a heading that starts `Slice` and a digit but fails SLICE (an em dash, no colon, 0, a leading zero, no space) is reported, never read as a plan with no slice. The digit keeps
// a prose heading such as `## Slice analysis` out of it.
const SLICE_LIKE = /^slice\s*[0-9]/i;
// Phase 08.9.3 D-09: `repo:` names the repository a slice is built in; absent means this repository.
const SLICE_FIELD = /^(tasks|covers|estimate|repo):(.*)$/;
// The three fields the older rules read, and the deferral rule reads token by token. `after:` is not one of them (ST-LN-91 CR-01): its own reader is afterField,
// and the deferral rule reads an `after:` line as free text, as it did before the line existed, so a prose line that starts with it never escapes.
export const FIELD = /^(covers|files|verify):(.*)$/;
const DONE = /^\s*[-*+]\s+task\s+([1-9][0-9]*)\s+done\s+([0-9a-fA-F]{7,})\s*$/;
export const RULING = /^\s*(?:[-*+]\s+)?(Ruling:.*\S)\s*$/;
// ST-LN-62: the path is everything up to the first ' — ', so a path may hold spaces.
const WORDING = /^\s*(?:[-*+]\s+)?Wording-only:\s+(\S.*?)\s+—\s+(.*\S)\s*$/;
const CONFIRMED = /^Confirmed wording-only:\s+(.+)$/;
const NOT_INTERFACE = /^Not an interface:\s+(\S.*?)\s+—\s+(.*\S)$/;
// Phase 8.1 D-17: `slop:<kind> <path>:<line> — <reason>`, the justification of a slop hit, with or without a list marker (as WORDING above): the path is everything up to the last `:<line> — `, so a path
// may hold a colon or spaces. Exported for the test; the last `## Round` loop below reads it.
export const SLOP_OK = /^\s*(?:(?:[-*+]|\d+\.)\s+)?slop:([a-z0-9][a-z0-9-]*)\s+(\S.*?):([1-9][0-9]*)\s+—\s+(.*\S)\s*$/;
// Phase 08.8 D-16 (IN-02): a justification clears its hit only when its reason holds a letter or digit (as the reasons of slop/spec.ts do).
const HAS_WORD = /[\p{L}\p{N}]/u;
// Spec §10: the verdict is the first token; accepted-by-owner carries the owner's sentence after it.
const VERDICT = /^verdict:\s*(\S+)(?:\s.*)?$/;

// Phase 08.9.3 D-05: the frontmatter key of another repository's plan baseline.
const REPO_BASELINE = /^baseline_([a-z][a-z0-9-]+)$/;
const MARKER = /^\(@ac-[1-9][0-9]*\)$/;
// Phase 10 D-13: `manual: @ac-<n> — <reason>`, a criterion the red-first task covers by hand. The line is split once at its first em dash, so no input backtracks.
const MANUAL = /^manual:(.*)$/;
// ST-LN-57, ST-LN-91 D-12: `- <review|plan|approach> <round>.<n>[ cycle <k>]: <text>[ — failing case: <case>]` under the ledger's first `## Deferred` section.
const DEFERRED = /^\s*[-*+]\s+(review|plan|approach) ([1-9][0-9]*)\.([1-9][0-9]*)(?: cycle ([1-9][0-9]*))?:\s*\S/;
const FAILING_CASE = / — failing case:\s*\S/;
// `- accepts <review|approach> <round>.<n>[ cycle <k>]: "<the owner's words>"[ — <what stays open>]` under the ledger's first `## Owner decisions` section. The words sit between the first
// pair of quotes (no quote inside them; the reader also refuses words that are only spaces); the open part follows the closing quote after a ` — `. The reader trims the line end first and both ends are anchored, so
// no quantifier overlaps its neighbour and no input backtracks.
// Deliberately not a `Ruling:` line: RULING reads every `Ruling:` line as the builder's framing and as fix-scope authority, and an accept is the owner's.
const OWNER_DECISION = /^\s*[-*+]\s+accepts (review|approach) ([1-9][0-9]*)\.([1-9][0-9]*)(?: cycle ([1-9][0-9]*))?:\s*"([^"]+)"(?:\s+—\s+(\S.*))?$/;
// Phase 08.8 D-03: the ledger's record of the security review while the review stage is off, under the first `## Security` section: `Security: lens security ran at <sha>`, one list marker allowed.
const SECURITY_RAN = /^(?:[-*+]\s+)?security:\s*lens security ran at ([0-9a-f]{7,64})$/i;

/** Phase 08.9.3 D-05: a repository name, two or more of a-z, 0-9 and -, starting with a letter: the names `repos:` of accord/config.yml takes. */
export const REPO_NAME = /^[a-z][a-z0-9-]+$/;
// `<name>:<path>`: a name as above, then a path that starts with no separator, backslash, colon or white space and holds no white space or backslash. One flat quantifier per group, no nested repeat, so no input backtracks. A
// one-letter prefix (`c:foo`, `C:/dir`) is a drive and never matches (Pitfall 3).
const REPO_PATH = /^([a-z][a-z0-9-]+):([^\s:\\/][^\s\\]*)$/;

/**
 * Phase 08.9.3 D-05: a path token of a plan task read as `<name>:<path>`, or as the plain path it is. A token is another repository's only when it matches REPO_PATH and its path is a relative posix path with no `.`, `..`
 * or empty segment (T-08.9.3-08): `tools:../x`, `tools:/abs`, `tools:a\b`, `c:foo` and `tools:src//x` stay plain paths, so the checks every plain path goes through still see them.
 */
export function splitRepoPath(token: string): { repo?: string; path: string } {
  const m = REPO_PATH.exec(token);
  if (m === null || m[2].split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return { path: token };
  return { repo: m[1], path: m[2] };
}

/**
 * Phase 08.9.3 D-09, Decision 3: every repository a task's paths and model paths sit in, `''` standing for this repository, in order of first appearance. A model named as `like` counts for the repository it is written in.
 * One entry means the task is built in one repository; two or more mean it spans them (gate.task-repo-mixed). Empty for a task that names no path.
 */
export function taskRepos(t: Pick<PlanTask, 'files' | 'models' | 'repoFiles' | 'repoModels'>): string[] {
  const named = new Set<string>();
  if (t.files.length > 0) named.add('');
  for (const f of t.repoFiles ?? []) named.add(f.repo);
  for (const m of [...t.models, ...(t.repoModels ?? [])]) if (m.like !== undefined) named.add(splitRepoPath(m.like).repo ?? '');
  return [...named];
}

/** A declared path, trimmed, with one pair of surrounding backticks removed. */
const declared = (t: string): string => {
  const x = t.trim();
  return x.length >= 2 && x.startsWith('`') && x.endsWith('`') ? x.slice(1, -1).trim() : x;
};

type Field = 'covers' | 'files' | 'verify';

/** A field value: tokens separated by whitespace or commas, empty tokens dropped. */
export const tokens = (v: string): string[] => v.split(/[\s,]+/).filter((x) => x !== '');

/** The first line per key that `re` (capture 1 the key, capture 2 the value) reads, outside a fence, list marker stripped. */
function readFields<K extends string>(lines: Line[], re: RegExp): Partial<Record<K, { line: number; value: string }>> {
  if (lines.length === 0) return {};
  const { fences } = scan(lines.map((l) => l.text).join('\n'), lines[0].line - 1);
  const out: Partial<Record<K, { line: number; value: string }>> = {};
  for (const l of lines) {
    if (fences.some((f) => l.line >= f.open && l.line <= f.close)) continue;
    const f = re.exec(l.text.replace(LIST_MARKER, '').trim());
    if (f === null) continue;
    const key = f[1] as K;
    if (out[key] === undefined) out[key] = { line: l.line, value: f[2] };
  }
  return out;
}

/** The parser's own field rule: first `covers:`/`files:`/`verify:` line per field, outside a fence, list marker stripped. */
export function fieldLines(lines: Line[]): Partial<Record<Field, { line: number; value: string }>> {
  return readFields<Field>(lines, FIELD);
}

const TASK_NUMBER = /^[1-9][0-9]*$/;
const ESTIMATE_KINDS = new Set(['code', 'test', 'docs', 'skills']);
const COUNT = /^[0-9]+$/;

/** The `estimate:` value of a slice: pairs of a kind (`code`, `test`, `docs`; `skills` counts with docs) and a count; a token that is not part of a pair goes to `unread`. */
function readEstimate(value: string): { estimate: NonNullable<PlanSlice['estimate']>; unread: string[] } {
  const estimate: NonNullable<PlanSlice['estimate']> = {};
  const unread: string[] = [];
  const found = tokens(value);
  for (let i = 0; i < found.length; i++) {
    const kind = found[i].toLowerCase();
    const count = found[i + 1];
    if (ESTIMATE_KINDS.has(kind) && count !== undefined && COUNT.test(count) && Number.isSafeInteger(Number(count))) {
      const key = kind === 'skills' ? 'docs' : (kind as 'code' | 'test' | 'docs');
      estimate[key] = (estimate[key] ?? 0) + Number(count);
      i++;
    } else {
      unread.push(found[i]);
    }
  }
  return { estimate, unread };
}

/**
 * Phase 10 D-13: the `manual: @ac-<n> — <reason>` lines of a task, outside fences and HTML comments, list marker stripped, in file order. The criterion is the text before the first em dash as written and the reason the text after it
 * (empty with no dash or nothing after it); the gate says what is wrong with one. Undefined when the task holds none.
 */
function manualLines(lines: Line[]): PlanTask['manual'] {
  if (lines.length === 0) return undefined;
  const { fences } = scan(lines.map((l) => l.text).join('\n'), lines[0].line - 1);
  const out: NonNullable<PlanTask['manual']> = [];
  for (const l of stripHtmlComments(lines.filter((x) => !fences.some((f) => x.line >= f.open && x.line <= f.close)))) {
    const m = MANUAL.exec(l.text.replace(LIST_MARKER, '').trim());
    if (m === null) continue;
    const value = m[1].trim();
    const dash = value.indexOf('—');
    out.push({ ac: (dash < 0 ? value : value.slice(0, dash)).trim(), reason: dash < 0 ? '' : value.slice(dash + 1).trim(), line: l.line });
  }
  return out.length === 0 ? undefined : out;
}

/** One slice from its section: the first `tasks:`, `covers:` and `estimate:` lines outside a fence. */
function readSlice(n: number, title: string, s: Section): PlanSlice {
  const found = readFields<'tasks' | 'covers' | 'estimate' | 'repo'>(s.lines, SLICE_FIELD);
  const unread: string[] = [];
  const numbers: number[] = [];
  for (const t of tokens(found.tasks?.value ?? '')) {
    if (TASK_NUMBER.test(t) && Number.isSafeInteger(Number(t))) numbers.push(Number(t));
    else unread.push(t);
  }
  const est = found.estimate === undefined ? undefined : readEstimate(found.estimate.value);
  if (est !== undefined) unread.push(...est.unread);
  const [repo, ...more] = tokens(found.repo?.value ?? '');
  unread.push(...more);
  return {
    n,
    title,
    line: s.line,
    tasks: numbers,
    covers: tokens(found.covers?.value ?? ''),
    ...(est === undefined ? {} : { estimate: est.estimate }),
    ...(est === undefined || est.unread.length === 0 ? {} : { estimateUnread: est.unread }),
    unread,
    ...(repo === undefined ? {} : { repo }),
  };
}

/**
 * ST-LN-91 D-09: the first `after:` line of a task outside its accepted interfaces blocks (group 2 round 3: any other fence line hides nothing), list marker stripped, read as `accord brief` prints the task (WR-01: a comment is text), as `{ line, tasks, unread }`: each token that is a
 * task number goes to `tasks`, `none` is skipped, anything else (and `none` beside another token, which says two things) to `unread`. Undefined with no
 * such line, and when the first one holds no token, so the rule that asks for the line names it.
 */
function afterField(lines: Line[]): PlanTask['after'] {
  const { blocks } = taskBlocks(lines);
  for (const l of lines) {
    if (blocks.some((b) => l.line >= b.open && l.line <= b.close)) continue;
    const m = /^after:(.*)$/.exec(l.text.replace(LIST_MARKER, '').trim());
    if (m === null) continue;
    const found = tokens(m[1]);
    if (found.length === 0) return undefined;
    const named = found.filter((t) => t !== 'none');
    const nums: number[] = [];
    const unread: string[] = [];
    for (const t of new Set(named)) {
      if (TASK_NUMBER.test(t) && Number.isSafeInteger(Number(t))) nums.push(Number(t));
      else unread.push(t);
    }
    if (named.length > 0 && named.length < found.length) unread.push('none');
    return { line: l.line, tasks: nums, unread };
  }
  return undefined;
}

// ST-LN-10 D-12: the two clauses a new path may carry. Each pattern is anchored with one flat quantifier per group, no nested quantifier. The model is one token with no whitespace, comma or parenthesis,
// in one optional pair of backticks; the reason holds no parenthesis (a clause ends at its first `)`) and at least one non-space character, checked after the match.
const LIKE_CLAUSE = /^\(new,\s*like\s+(`[^\s,()`]+`|[^\s,()`]+)\s*\)$/;
const NO_MODEL_CLAUSE = /^\(new,\s*no model:([^()]*)\)$/;

/** What a `(new…` clause says of its path, `clause` being the text from `(new` to its first `)` (or the end of the value), trimmed: a model, a reason, or itself as unread. */
function clauseModel(clause: string): Omit<PlanTask['models'][number], 'path'> {
  const like = LIKE_CLAUSE.exec(clause);
  if (like !== null) return { like: like[1].startsWith('`') ? like[1].slice(1, -1) : like[1] };
  const none = NO_MODEL_CLAUSE.exec(clause);
  const reason = none === null ? '' : none[1].trim();
  return reason === '' ? { unread: clause } : { none: reason };
}

/**
 * The `files:` value of a task as `{ files, newFiles, models }`. A path is a token (whitespace or commas separate them); a bare `(new)` marks the path before it as created, and a
 * leading one marks nothing. ST-LN-10 D-12: a clause that opens at `(new` followed by whitespace, a comma or the end of the value, in any case, and ends at its first `)` (or at the end of
 * the value when unclosed), marks the path before it as created too, and says its model (`(new, like <path>)`) or why there is none (`(new, no model: <reason>)`), or is `unread`. The clause is lifted
 * before the value is split, so its words never become paths, and `files` and `newFiles` hold what a bare `(new)` makes them hold. One pass over the value: each clause is read once and the scan resumes after it.
 */
function readFiles(value: string): { files: string[]; newFiles: string[]; models: PlanTask['models'] } {
  const files: string[] = [];
  const newFiles: string[] = [];
  const models: PlanTask['models'] = [];
  const mark = (what: Omit<PlanTask['models'][number], 'path'>): void => {
    if (files.length === 0) return;
    const path = files[files.length - 1];
    newFiles.push(path);
    models.push({ path, ...what });
  };
  const paths = (text: string): void => {
    for (const t of tokens(text)) {
      if (t !== '(new)') files.push(t);
      else mark({});
    }
  };
  const open = /\(new(?=[\s,]|$)/gi;
  let from = 0;
  for (let m = open.exec(value); m !== null; m = open.exec(value)) {
    paths(value.slice(from, m.index));
    const close = value.indexOf(')', m.index);
    const end = close === -1 ? value.length : close + 1;
    mark(clauseModel(value.slice(m.index, end).trim()));
    from = end;
    open.lastIndex = end;
  }
  paths(value.slice(from));
  return { files, newFiles, models };
}

type FileRead = { files: string[]; newFiles: string[]; models: PlanTask['models'] };

/**
 * Phase 08.9.3 D-05: `readFiles`'s result with every `<name>:<path>` token (and model path) moved out of `files`, `newFiles` and `models` into `repoFiles`, `repoNewFiles` and `repoModels`, and `repo` set to the one other
 * repository the task is built in. A model's `like` is left as written. The four new fields are absent for a task that names no such token, so a plan without one parses to what it always did.
 */
function partitionRepos(read: FileRead): FileRead & Pick<PlanTask, 'repoFiles' | 'repoNewFiles' | 'repoModels' | 'repo'> {
  const files: string[] = [];
  const newFiles: string[] = [];
  const models: PlanTask['models'] = [];
  const repoFiles: NonNullable<PlanTask['repoFiles']> = [];
  const repoNewFiles: NonNullable<PlanTask['repoNewFiles']> = [];
  const repoModels: NonNullable<PlanTask['repoModels']> = [];
  for (const f of read.files) {
    const s = splitRepoPath(f);
    if (s.repo === undefined) files.push(f);
    else repoFiles.push({ repo: s.repo, path: s.path });
  }
  for (const f of read.newFiles) {
    const s = splitRepoPath(f);
    if (s.repo === undefined) newFiles.push(f);
    else repoNewFiles.push({ repo: s.repo, path: s.path });
  }
  for (const m of read.models) {
    const s = splitRepoPath(m.path);
    if (s.repo === undefined) models.push(m);
    else repoModels.push({ ...m, repo: s.repo, path: s.path });
  }
  if (repoFiles.length === 0 && repoNewFiles.length === 0 && repoModels.length === 0) return { files, newFiles, models };
  const named = taskRepos({ files, models, repoFiles, repoModels });
  return {
    files,
    newFiles,
    models,
    ...(repoFiles.length === 0 ? {} : { repoFiles }),
    ...(repoNewFiles.length === 0 ? {} : { repoNewFiles }),
    ...(repoModels.length === 0 ? {} : { repoModels }),
    ...(named.length === 1 && named[0] !== '' ? { repo: named[0] } : {}),
  };
}

// The body lines above the first task or slice heading (1-based Markdown line), or the whole body when there is none.
function preamble(body: string, bodyOffset: number, firstLine: number | undefined): string {
  if (firstLine === undefined) return body;
  const above = body.split('\n').slice(0, firstLine - bodyOffset - 1);
  return above.length > 0 ? above.join('\n') + '\n' : '';
}

// The body lines above the heading at Markdown line `line`, each with its own line in the file, for a rule that reads what stands above the tasks.
const linesAbove = (body: string, bodyOffset: number, line: number): Line[] =>
  body
    .split('\n')
    .slice(0, line - bodyOffset - 1)
    .map((text, i) => ({ line: bodyOffset + i + 1, text }));

/**
 * One task per `## Task <n>: <title>` section and one slice per `## Slice <n>: <title>` section (Phase 15 D-09); any other section is prose and is skipped. `preamble` is the
 * body above the first task or slice heading, verbatim (Ruling R9). A field is the
 * first `covers:`, `files:`, or `verify:` line in the section, outside a fence, with an optional list
 * marker. `baseline:` in the frontmatter names the commit the plan was written against. A repeated task number keeps the first section and reports the second.
 */
export function parsePlan(file: string, text: string): { plan: Plan; findings: LoadFinding[] } {
  const { yaml, body, bodyOffset } = splitFrontmatter(text);
  const { sections } = scan(body, bodyOffset);
  const findings: LoadFinding[] = [];
  const tasks: PlanTask[] = [];
  const slices: PlanSlice[] = [];
  for (const s of sections) {
    const sl = SLICE.exec(s.heading);
    if (sl !== null) {
      const n = Number(sl[1]);
      if (slices.some((x) => x.n === n)) {
        findings.push({ file, line: s.line, rule: 'load.slice-duplicate', reason: `duplicate "## Slice ${n}"; the first occurrence is used` });
      } else {
        slices.push(readSlice(n, sl[2].trim(), s));
      }
      continue;
    }
    if (SLICE_LIKE.test(s.heading)) {
      findings.push({ file, line: s.line, rule: 'load.slice-heading', reason: `"## ${s.heading}" is not "## Slice <n>: <title>" (n from 1, no leading zero); it is not read as a slice` });
      continue;
    }
    const m = TASK.exec(s.heading);
    if (!m) continue;
    const n = Number(m[1]);
    if (tasks.some((t) => t.n === n)) {
      findings.push({
        file,
        line: s.line,
        rule: 'load.task-duplicate',
        reason: `duplicate "## Task ${n}"; the first occurrence is used`,
      });
      continue;
    }
    const found = fieldLines(s.lines);
    const fields: Partial<Record<Field, string[]>> = {};
    for (const k of ['covers', 'verify'] as const) {
      const v = found[k];
      if (v !== undefined) fields[k] = tokens(v.value);
    }
    const { files, newFiles, models, ...elsewhere } = partitionRepos(found.files === undefined ? { files: [], newFiles: [], models: [] } : readFiles(found.files.value));
    // `(@ac-n)` maps the test id before it to that scenario; a leading one maps nothing.
    const verify: string[] = [];
    const maps: PlanTask['maps'] = [];
    for (const t of fields.verify ?? []) {
      if (!MARKER.test(t)) verify.push(t);
      else if (verify.length > 0) maps.push({ test: verify[verify.length - 1], ac: t.slice(1, -1) });
    }
    const after = afterField(s.lines);
    const manual = manualLines(s.lines);
    tasks.push({
      n,
      title: m[2].trim(),
      line: s.line,
      covers: fields.covers ?? [],
      files,
      newFiles,
      models,
      ...elsewhere,
      verify,
      maps,
      lines: s.lines,
      ...(after === undefined ? {} : { after }),
      ...(manual === undefined ? {} : { manual }),
    });
  }
  // A broken or non-string baseline is simply absent; gate.plan-baseline-missing says what to write.
  const map = yaml === null ? undefined : parseYamlMap(file, yaml, 1).map;
  const { baseline, plan_hash: planHash } = map ?? {};
  // Phase 08.9.3 D-05: one `baseline_<name>: <sha>` per other repository, beside `baseline:`; a value that is not a string is absent, and gate.repo-baseline-missing says what to write.
  const repoBaselines: Record<string, string> = {};
  for (const [key, value] of Object.entries(map ?? {})) {
    const named = REPO_BASELINE.exec(key);
    if (named !== null && typeof value === 'string') repoBaselines[named[1]] = value;
  }
  const unfinished = unfinishedLine(body, bodyOffset); // ST-LN-72 D-11: the body as split, comments kept, so no section reader's comment stripping hides it
  const firstTask = sections.find((s) => TASK.test(s.heading));
  const plan: Plan = {
    file,
    tasks,
    ...(firstTask === undefined ? {} : { beforeTasks: linesAbove(body, bodyOffset, firstTask.line) }),
    ...(slices.length === 0 ? {} : { slices }),
    preamble: preamble(body, bodyOffset, sections.find((s) => TASK.test(s.heading) || SLICE.test(s.heading))?.line),
    bodyHash: fnv1a64(body),
    ...(typeof baseline === 'string' ? { baseline } : {}),
    ...(Object.keys(repoBaselines).length === 0 ? {} : { repoBaselines }),
    ...(typeof planHash === 'string' ? { planHash } : {}),
    ...(unfinished === undefined ? {} : { unfinished }),
  };
  return { plan, findings };
}

/** ST-LN-72 review round 1: debug.md, kept only for the marker of its last open episode (the raw text, so no comment stripping hides it). */
export function parseDebug(file: string, text: string): Debug {
  const unfinished = unfinishedEpisode(text);
  return { file, ...(unfinished === undefined ? {} : { unfinished }) };
}

/**
 * `- task <n> done <sha>` lines, the first per task winning, every `Ruling:` line anywhere in the file, and
 * the first `## Rulings` section as written, comments and blank lines dropped, when the file has one. ST-LN-28 D-15: the lines of the `## Epic lessons` section
 * (`- Lesson: <lesson> — "<the owner's words>"`) in order, absent without any.
 */
export function parseLedger(file: string, text: string): Ledger {
  const done: Record<string, string> = {};
  const rulings: string[] = [];
  const wordingOnly: { path: string; reason: string }[] = [];
  for (const line of normaliseText(text).split('\n')) {
    const w = WORDING.exec(line);
    if (w) wordingOnly.push({ path: declared(w[1]), reason: w[2] });
    const d = DONE.exec(line);
    if (d) {
      if (!Object.hasOwn(done, d[1])) done[d[1]] = d[2];
      continue;
    }
    const r = RULING.exec(line);
    if (r) rulings.push(r[1]);
  }
  const { sections, fences } = scan(normaliseText(text), 0);
  const section = sections.find((s) => headingKey(s.heading) === 'rulings');
  const deferred: NonNullable<Ledger['deferred']> = [];
  const deferredSection = sections.find((s) => headingKey(s.heading) === 'deferred');
  const unfenced = (deferredSection?.lines ?? []).filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  for (const l of stripHtmlComments(unfenced)) {
    const d = DEFERRED.exec(l.text);
    if (d) {
      deferred.push({
        kind: d[1] as 'review' | 'plan' | 'approach',
        round: Number(d[2]),
        n: Number(d[3]),
        cycle: d[4] === undefined ? 1 : Number(d[4]),
        ...(FAILING_CASE.test(l.text) ? { failingCase: true as const } : {}),
      });
    }
  }
  const owner = ownerDecisionRecord(sections, fences);
  const epicLessons = epicLessonLines(sections);
  const security = securityRecord(sections, fences);
  const product = productAnswers(sections, fences);
  const conventions = sectionLines(sections, fences, 'conventions');
  const slices = sliceRecords(text);
  const extra = {
    ...(product.yes.length > 0 || product.no.length > 0 ? { product } : {}),
    ...(conventions.length > 0 ? { conventions } : {}),
    ...(noSliceRecords(slices) ? {} : { slices }),
    ...(wordingOnly.length > 0 ? { wordingOnly } : {}),
    ...(deferred.length > 0 ? { deferred } : {}),
    ...(epicLessons.length > 0 ? { epicLessons } : {}),
    ...(owner.decisions.length > 0 ? { ownerDecisions: owner.decisions } : {}),
    ...(owner.unread.length > 0 ? { ownerDecisionsUnread: owner.unread } : {}),
    ...(security.review === undefined ? {} : { securityReview: security.review }),
    ...(security.unread.length > 0 ? { securityUnread: security.unread } : {}),
  };
  if (section === undefined) return { file, done, rulings, ...extra };
  const written = stripHtmlComments(section.lines).map((l) => l.text).filter((t) => t.trim() !== '');
  return { file, done, rulings, rulingsSection: written, ...extra };
}

const ANSWER_YES = /^[-*+]\s+yes:\s+(\S.*)$/;
const ANSWER_NO = /^[-*+]\s+no:\s+(\S.*)$/;
const ANSWER_SEPARATOR = ' — ';

/** The non-blank lines of the first section whose heading key is `key`, outside fences, comments stripped, each as written with its end spaces trimmed. */
function sectionLines(sections: readonly Section[], fences: readonly { open: number; close: number }[], key: string): string[] {
  const section = sections.find((s) => headingKey(s.heading) === key);
  const unfenced = (section?.lines ?? []).filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  return stripHtmlComments(unfenced).map((l) => trimLineEnd(l.text)).filter((t) => t.trim() !== '');
}

/** The owner's answers of the `## Product` section: `- yes: <line>` and `- no: <line>[ — <reason>]`, the reason being the text after the last ` — `. */
function productAnswers(sections: readonly Section[], fences: readonly { open: number; close: number }[]): NonNullable<Ledger['product']> {
  const yes: string[] = [];
  const no: { line: string; reason: string }[] = [];
  for (const text of sectionLines(sections, fences, 'product')) {
    const y = ANSWER_YES.exec(text);
    if (y !== null) yes.push(y[1].trim());
    const n = ANSWER_NO.exec(text);
    if (n === null) continue;
    const at = n[1].lastIndexOf(ANSWER_SEPARATOR);
    no.push(at < 0 ? { line: n[1].trim(), reason: '' } : { line: n[1].slice(0, at).trim(), reason: n[1].slice(at + ANSWER_SEPARATOR.length).trim() });
  }
  return { yes, no };
}

/**
 * Phase 08.8 D-03: the security review a ticket's ledger records while its review stage is off, read from the first `## Security` section, outside fences and comments: the last
 * `Security: lens security ran at <sha>` line (one list marker allowed) is the record; every other non-blank line is `unread`, kept with its file line (the rule says it is not read).
 */
function securityRecord(sections: readonly Section[], fences: readonly { open: number; close: number }[]): { review?: { line: number; head: string }; unread: { line: number; text: string }[] } {
  const section = sections.find((s) => headingKey(s.heading) === 'security');
  const unread: { line: number; text: string }[] = [];
  let review: { line: number; head: string } | undefined;
  if (section === undefined) return { unread };
  const unfenced = section.lines.filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  for (const l of stripHtmlComments(unfenced)) {
    const text = l.text.trim();
    if (text === '') continue;
    const ran = SECURITY_RAN.exec(text);
    if (ran !== null) review = { line: l.line, head: ran[1] };
    else unread.push({ line: l.line, text: text.length > 160 ? text.slice(0, 157) + '...' : text });
  }
  return { ...(review === undefined ? {} : { review }), unread };
}

/** Whether `text` is still a template placeholder (`<the owner's words>`, `<what stays open>`): wholly one angle-bracketed span. The line a refusal prints is not an accept until the owner's own text replaces it. */
function ownerPlaceholder(text: string): boolean {
  return /^<[^<>]*>$/.test(text.trim());
}

/**
 * the first `## Owner decisions` section, read as `OWNER_DECISION` lines, fenced lines and comments left out as for `## Deferred`. Every other non-blank line of the section
 * (no quoted words, a bad id, an unknown kind, a `Ruling:` line, or words or an open part still the printed `<…>` placeholder) is kept as unread with its file line, so the refusals that need an accept can name it instead of ignoring it.
 */
function ownerDecisionRecord(sections: readonly Section[], fences: readonly { open: number; close: number }[]): { decisions: NonNullable<Ledger['ownerDecisions']>; unread: { line: number; text: string }[] } {
  const decisions: NonNullable<Ledger['ownerDecisions']> = [];
  const unread: { line: number; text: string }[] = [];
  const section = sections.find((s) => headingKey(s.heading) === 'owner decisions');
  if (section === undefined) return { decisions, unread };
  const unfenced = section.lines.filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  for (const l of stripHtmlComments(unfenced)) {
    const text = l.text.trim();
    if (text === '') continue;
    const d = OWNER_DECISION.exec(l.text.trimEnd());
    if (d === null || d[5].trim() === '' || ownerPlaceholder(d[5]) || (d[6] !== undefined && ownerPlaceholder(d[6]))) {
      unread.push({ line: l.line, text: text.length > 160 ? text.slice(0, 157) + '...' : text });
      continue;
    }
    decisions.push({
      kind: d[1] as 'review' | 'approach',
      round: Number(d[2]),
      n: Number(d[3]),
      cycle: d[4] === undefined ? 1 : Number(d[4]),
      words: d[5],
      ...(d[6] === undefined ? {} : { open: d[6] }),
      line: l.line,
    });
  }
  return { decisions, unread };
}

/**
 * Phase 08.8 D-05: the lines of the `## Epic lessons` section that hold text, each with its file line. A closed comment is removed (the line is kept without it); a line that opens a comment that
 * never closes is kept as written and is not read as a comment, so the lessons after it stay visible (P7, `visibleLines`); the reader (`ticketLines`) withholds that line and checks the rest.
 */
function epicLessonLines(sections: readonly Section[]): Line[] {
  const section = sections.find((s) => headingKey(s.heading) === headingKey('Epic lessons'));
  if (section === undefined) return [];
  const { visible, unclosed, commented } = visibleLines(section.lines.map((l) => l.text));
  const kept: Line[] = [];
  section.lines.forEach((l, i) => {
    if (unclosed.has(i)) kept.push(l);
    else if (visible[i].trim() !== '') kept.push(commented.has(i) ? { line: l.line, text: trimLineEnd(visible[i]) } : l);
  });
  return kept;
}

/** The last `verdict:` line decides; a record with none has no verdict. The last `## Round` also yields its declaration lines. */
export function parseReview(file: string, text: string): Review {
  let review: Review = { file };
  const normal = normaliseText(text);
  normal
    .split('\n')
    .forEach((line, i) => {
      const m = VERDICT.exec(line.trim());
      if (m) review = { file, verdict: m[1], line: i + 1 };
      else if (review.verdict !== undefined && line.trim() !== '') review = { ...review, trailing: true };
    });
  const { sections, fences } = scan(normal, 0);
  const rounds = sections.filter((s) => headingKey(s.heading).startsWith('round '));
  const confirmed: string[] = [];
  const notInterface: string[] = [];
  const slopJustified: { kind: string; path: string; line: number; reason: string }[] = [];
  for (const l of rounds[rounds.length - 1]?.lines ?? []) {
    const t = l.text.replace(LIST_MARKER, '').trim();
    const c = CONFIRMED.exec(t);
    if (c) confirmed.push(declared(c[1]));
    const n = NOT_INTERFACE.exec(t);
    if (n) notInterface.push(declared(n[1]));
    const o = SLOP_OK.exec(t);
    if (o && HAS_WORD.test(o[4])) slopJustified.push({ kind: o[1], path: o[2], line: Number(o[3]), reason: o[4] });
  }
  if (confirmed.length > 0) review = { ...review, confirmed };
  if (notInterface.length > 0) review = { ...review, notInterface };
  if (slopJustified.length > 0) review = { ...review, slopJustified };
  // the last round's proposals: outside fences and comments, each checked where it is read as it was where it was recorded
  const unfenced = (rounds[rounds.length - 1]?.lines ?? []).filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  const { proposed, refused } = proposalsOf(stripHtmlComments(unfenced));
  if (proposed.length > 0) review = { ...review, proposed };
  if (refused.length > 0) review = { ...review, proposedRefused: refused };
  return review;
}

// ST-LN-91 D-04: the last part of a gray-area item: `D-07` or `D-07, D-08`. Anchored, and the alternatives cannot overlap, so no input backtracks.
const DISCUSS_DECISIONS = /^D-[0-9]+(?:\s*,\s*D-[0-9]+)*$/;
const DISCUSS_SEPARATOR = ' — ';
// Phase 10 D-12: the part of an area line that opens its Ruling: ` — Ruling: <default> — <cost if wrong>`.
const RULING_MARK = 'Ruling:';
// An area is a list item at the top level of its line (ST-LN-91 IN-01, RR-WR-03, WR-02): up to three leading spaces, and, as CommonMark reads a list, not indented
// as far as the text of the area before it (a sub-bullet under `- ` starts at column 2, under `1. ` at column 3). Four or more spaces and a tab are never an area.
const AREA_MARKER = /^( {0,3})([-*+]|\d+[.)])(\s+)/;

/** The columns of white space at the start of a line (a tab to the next multiple of 4). */
function leadingColumns(text: string): number {
  let col = 0;
  for (const c of text) {
    if (c === ' ') col++;
    else if (c === '\t') col += 4 - (col % 4);
    else break;
  }
  return col;
}

/** The column at which the text of a list item starts: its indent, its marker and the spaces after it (a tab to the next multiple of 4; five or more columns of space count as one). */
function textColumn(indent: number, marker: string, gap: string): number {
  let col = indent + marker.length;
  const start = col;
  for (const c of gap) col = c === '\t' ? col + 4 - (col % 4) : col + 1;
  return col - start > 4 ? start + 1 : col;
}

/**
 * ST-LN-91 D-04: `accord/tickets/<id>/discuss.md`. The areas are the list items at the top level of a line (up to three spaces of indent, and indented less than the text
 * of the area before it: a sub-bullet two spaces under `- ` is a note, WR-02) under every
 * `## Gray areas` heading and every heading whose key starts with `gray areas`, such as `## Gray areas (cont.)` (WR-03, RR-WR-03: the headings other than the one
 * exact `## Gray areas` are listed in `extraHeadings`, which the gate reports), outside fences and HTML comments: `- <group> — <gray area in plain words> — D-07` or `— D-07, D-08`. The text between the first and the last
 * ` — ` is the gray area; with no `D-nn` last part the text is everything after the group, and an item with no separator is all text.
 * Phase 10 D-12: a part after the group that starts with `Ruling:` opens the area's Ruling (`ruling.default`, then the rest as `ruling.cost`); the text is what lies between the group and it, and no `D-nn` after it is a Decision.
 * Plain `split` on a fixed separator and one anchored pattern, so a long hostile line is read in linear time.
 */
export function parseDiscuss(file: string, text: string): Discuss {
  const { sections, fences } = scan(normaliseText(text), 0);
  const grays = sections.filter((s) => headingKey(s.heading).startsWith('gray areas'));
  const unfenced = grays.flatMap((s) => s.lines).filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  const sectionOf = new Map(grays.flatMap((s, i) => s.lines.map((l) => [l.line, i] as const)));
  const areas: DiscussArea[] = [];
  let column = 0; // where the text of the last top-level item of the section starts: a line indented to it or beyond is nested in it
  let inSection = -1;
  let blank = true; // the line before is blank (or this is the first of the section)
  for (const l of stripHtmlComments(unfenced)) {
    if (sectionOf.get(l.line) !== inSection) {
      inSection = sectionOf.get(l.line)!;
      column = 0;
      blank = true;
    }
    const after = blank;
    blank = l.text.trim() === '';
    const marker = AREA_MARKER.exec(l.text);
    if (marker === null) {
      // WR-02 (round 4): as CommonMark reads it, a paragraph after a blank line, indented less than the text of the item, ends the list: a list item after it is top-level again.
      // A line with no blank line before it continues the item's paragraph and ends nothing.
      if (after && !blank && column > 0 && leadingColumns(l.text) < column) column = 0;
      continue;
    }
    if (column > 0 && marker[1].length >= column) continue;
    column = textColumn(marker[1].length, marker[2], marker[3]);
    const item = l.text.slice(marker[0].length).trim();
    if (item === '') continue;
    const parts = item.split(DISCUSS_SEPARATOR).map((p) => p.trim());
    if (parts.length === 1) {
      areas.push({ line: l.line, group: '', text: item, decisions: [] });
      continue;
    }
    const last = parts[parts.length - 1];
    const named = DISCUSS_DECISIONS.test(last);
    const read: DiscussArea = {
      line: l.line,
      group: parts[0],
      text: parts.slice(1, named ? -1 : undefined).join(DISCUSS_SEPARATOR),
      decisions: named ? last.split(',').map((d) => d.trim()) : [],
    };
    // Phase 10 D-12: a part after the group that starts with `Ruling:` ends the gray area's text; the rest is the Ruling and names no Decision, a `D-nn` in it being text. The reading above stays as `legacy` for a ticket claimed before DISCUSS_RULINGS_FROM.
    const ruled = parts.findIndex((p, i) => i > 0 && p.startsWith(RULING_MARK));
    areas.push(
      ruled < 1
        ? read
        : {
            line: l.line,
            group: parts[0],
            text: parts.slice(1, ruled).join(DISCUSS_SEPARATOR),
            decisions: [],
            ruling: { default: parts[ruled].slice(RULING_MARK.length).trim(), cost: parts.slice(ruled + 1).join(DISCUSS_SEPARATOR) },
            legacy: { text: read.text, decisions: read.decisions },
          },
    );
  }
  const plain = grays.findIndex((s) => headingKey(s.heading) === 'gray areas');
  const extraHeadings = grays.filter((_, i) => i !== plain).map((s) => s.line);
  return { file, areas, ...(extraHeadings.length > 0 ? { extraHeadings } : {}) };
}

/** One report case id per line; blank lines and comments (`#` alone or `# ` plus text) are skipped; `#123-x` is an id; sorted and unique. */
export function parseBaseline(text: string): string[] {
  const ids = normaliseText(text)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && l !== '#' && !l.startsWith('# '));
  return [...new Set(ids)].sort();
}
