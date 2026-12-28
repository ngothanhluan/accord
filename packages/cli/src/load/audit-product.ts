// Group 7 of `accord audit`: the facts and gaps about the product files. It judges the files as the working tree holds them (a file with no live line, bold phrases of open tickets the glossary lacks)
// and, from the snapshot of the default branch, a rule changed after merge: a ticket done there that names a business rule whose line is no longer the one its review recorded. The default branch's
// files ride in the one batch that already reads its tickets, so no git process starts per ticket, and nothing here fails a gate: every result is a gap a person reads.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  afterMergeMismatches,
  BUSINESS_RULES_FILE,
  CANDIDATE_STALE_DAYS,
  CANDIDATES_FILE,
  candidateLines,
  candidateStatus,
  capOf,
  CONVENTIONS_FILE,
  decisionsOf,
  emptyProduct,
  GLOSSARY_FILE,
  glossaryCode,
  mapEnabled,
  mapExcludes,
  mapLayout,
  mapPathspecs,
  mapStale,
  missingCode,
  missingTerms,
  productBytes,
  rejectedLines,
  ruleIndex,
  testTargets,
} from '@accord-dev/accord-core';
import type { AuditFact, AuditGap, CandidateReady, RepoSnapshot } from '@accord-dev/accord-core';
import type { CommandContext } from '../run.js';
import { withDefaultRef } from './fs.js';
import { shown } from './script-trust.js';

/** At most this many gaps (and status lines) name a ticket; the fact (and a last line) counts the rest. */
export const AFTER_MERGE_LISTED = 5;
/** At most this many gaps list one kind of finding of this group; the fact counts them all. */
export const PRODUCT_LISTED = 5;

/** The done tickets of the default branch that name a rule whose line there changed after their review, read from `snapshot.defaultRef`; none when the host loaded no default branch. */
export function ruleChangedAfterMerge(snapshot: RepoSnapshot): { id: string; rule: string }[] {
  const def = snapshot.defaultRef?.snapshot;
  if (def === undefined) return [];
  return afterMergeMismatches(def, Object.hasOwn(def.files, BUSINESS_RULES_FILE) ? def.files[BUSINESS_RULES_FILE] : undefined);
}

/** The line `accord status` prints for one mismatch. */
export const afterMergeLine = (m: { id: string; rule: string }): string => `rule changed after merge: ${shown(m.id)} names ${shown(m.rule)}`;

const RULES_FIX = 'write the rules the team already decides by, one line each, with accord rules write <file> (it opens its own pull request)';
const GLOSSARY_FIX = 'write the words the team uses, one entry each, with accord glossary write <file> (it opens its own pull request)';

/** The product files read as the working tree holds them: an absent file is no file, a file that is not a regular one was never read into the snapshot. */
const textOf = (ctx: CommandContext, path: string): string | undefined => (Object.hasOwn(ctx.snapshot.files, path) ? ctx.snapshot.files[path] : undefined);

/** Files with no live line, as one gap each, and the one fact that counts what the two files hold. */
function emptyFiles(ctx: CommandContext, facts: AuditFact[], gaps: AuditGap[]): void {
  const rules = textOf(ctx, BUSINESS_RULES_FILE);
  const glossary = textOf(ctx, GLOSSARY_FILE);
  const empty = emptyProduct({ ...(rules === undefined ? {} : { rules }), ...(glossary === undefined ? {} : { glossary }) });
  for (const e of empty) {
    const file = e.kind === 'rules' ? BUSINESS_RULES_FILE : GLOSSARY_FILE;
    gaps.push({
      id: 'product-empty',
      text: `${file} ${e.state === 'missing' ? 'does not exist' : 'holds no live line'}, so no agent receives ${e.kind === 'rules' ? 'a business rule' : 'a glossary term'} from it`,
      fix: e.kind === 'rules' ? RULES_FIX : GLOSSARY_FIX,
    });
  }
  facts.push({ name: 'product-files', value: empty.length === 0 ? 'the rules file and the glossary each hold a live line' : `${empty.length} of the 2 product files hold no live line` });
}

/** Bold phrases of open tickets that the glossary lacks, listed up to `PRODUCT_LISTED` and counted in the fact. */
function terms(ctx: CommandContext, facts: AuditFact[], gaps: AuditGap[]): void {
  const glossary = textOf(ctx, GLOSSARY_FILE);
  const found = missingTerms(Object.values(ctx.snapshot.tickets), glossary);
  if (glossary === undefined || emptyProduct({ glossary }).some((e) => e.kind === 'glossary')) {
    facts.push({ name: 'glossary-terms', value: 'not checked (the glossary holds no live entry)' });
    return;
  }
  facts.push({
    name: 'glossary-terms',
    value: found.length === 0 ? 'no open ticket uses a bold phrase the glossary lacks' : `${found.length} bold ${found.length === 1 ? 'phrase' : 'phrases'} of open tickets not in the glossary` + (found.length > PRODUCT_LISTED ? `, ${found.length - PRODUCT_LISTED} more not listed` : ''),
  });
  for (const f of found.slice(0, PRODUCT_LISTED)) {
    gaps.push(
      f.kind === 'synonym'
        ? { id: 'glossary-term-missing', text: shown(`${f.ticket} uses **${f.phrase}**, which ${GLOSSARY_FILE} lists as Not: ${f.phrase} for the term ${f.term}`), fix: shown(`write ${f.term} in ${f.ticket}; nothing is blocked`) }
        : { id: 'glossary-term-missing', text: shown(`${f.ticket} uses **${f.phrase}**, which ${GLOSSARY_FILE} does not hold`), fix: shown(`add the term with accord glossary write <file>, or use the word the glossary holds in ${f.ticket}; nothing is blocked`) },
    );
  }
}

/** The characters of `-e` arguments one `git grep` gets; far below the command line limit of Windows, so a long glossary is searched in a few processes and never fails on length. */
const GREP_ARGS_CHARS = 16_000;
/** One search may run this long and print this much; past either the identifiers are reported as not checked. */
const GREP_TIMEOUT_MS = 30_000;
const GREP_MAX_BUFFER = 64 * 1024 * 1024;

/** `identifiers` in groups whose arguments stay within `GREP_ARGS_CHARS`; none of them is in an empty group. */
function grepChunks(identifiers: readonly string[]): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const id of identifiers) {
    if (chars + id.length > GREP_ARGS_CHARS && current.length > 0) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(id);
    chars += id.length + 4;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Why a search did not end: the two limits in words, anything else as git or node gave it. */
function grepFailure(error: NodeJS.ErrnoException): string {
  if (error.code === 'ENOBUFS') return `the search printed more than ${GREP_MAX_BUFFER / (1024 * 1024)} MiB`;
  if (error.code === 'ETIMEDOUT') return `the search took longer than ${GREP_TIMEOUT_MS / 1000} seconds`;
  return error.message.split(/\r?\n/)[0].slice(0, 120);
}

/**
 * The identifiers of `identifiers` that some tracked file outside `accord/` holds as a whole word, found with one `git grep` for all of them (more only when their arguments pass the length bound, or
 * for a name inside another, below). Each is the value of its own `-e`, so one that starts with a dash is a pattern and never an option; the pattern is fixed text, case-sensitive; no shell is involved.
 * git prints only the longest name at a place, so a name inside it is not seen there: the names still missing that are part of a printed one are searched again without it, for as long as that finds
 * something new. A name that is part of no printed one is not searched again. A failure is the message, not a thrown error.
 */
export function gitGrepFound(root: string, identifiers: readonly string[]): { found: Set<string> } | { error: string } {
  const found = new Set<string>();
  let pending = identifiers;
  while (pending.length > 0) {
    const before = found.size;
    for (const chunk of grepChunks(pending)) {
      const r = spawnSync('git', ['grep', '-I', '-o', '-h', '-F', '-w', '--no-color', ...chunk.flatMap((id) => ['-e', id]), '--', '.', ':(exclude)accord'], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: GREP_MAX_BUFFER,
        timeout: GREP_TIMEOUT_MS,
      });
      if (r.error !== undefined) return { error: grepFailure(r.error) };
      // git grep exits 1 when nothing matched
      if (r.status !== 0 && r.status !== 1) return { error: (r.stderr.split(/\r?\n/).find((l) => l.trim() !== '') ?? `git grep exited ${r.status}`).slice(0, 120) };
      for (const line of r.stdout.split(/\r?\n/)) if (line !== '') found.add(line);
    }
    if (found.size === before) break;
    const printed = [...found];
    pending = identifiers.filter((id) => !found.has(id) && printed.some((p) => p.includes(id)));
  }
  return { found };
}

/** Glossary `Code:` identifiers that no tracked file of this repository holds, from one batched search; the repositories a ticket spans besides this one are not searched. */
function identifiers(ctx: CommandContext, facts: AuditFact[], gaps: AuditGap[]): void {
  const { checked, skipped } = glossaryCode(textOf(ctx, GLOSSARY_FILE));
  const note = skipped.length === 0 ? '' : `; ${skipped.length} skipped (a space or a control character)`;
  if (checked.length === 0) {
    facts.push({ name: 'glossary-code', value: `no live entry names a Code identifier to search${note}` });
    return;
  }
  const unique = [...new Set(checked.map((c) => c.identifier))];
  const result = gitGrepFound(ctx.root, unique);
  if ('error' in result) {
    facts.push({ name: 'glossary-code', value: shown(`not checked (${result.error})${note}`) });
    return;
  }
  const missing = missingCode(checked, result.found);
  facts.push({
    name: 'glossary-code',
    value: `${unique.length} ${unique.length === 1 ? 'identifier' : 'identifiers'} searched in one pass over the tracked files of this repository outside accord/; ${missing.length} not found${note}` + (missing.length > PRODUCT_LISTED ? `, ${missing.length - PRODUCT_LISTED} more not listed` : ''),
  });
  for (const m of missing.slice(0, PRODUCT_LISTED)) {
    gaps.push({
      id: 'glossary-code-missing',
      text: shown(`the entry ${m.term} names Code: ${m.identifier}, which no tracked file of this repository outside accord/ holds`),
      fix: shown(`correct or remove the identifier with accord glossary write <file>; a repository the ticket spans besides this one is not searched; nothing is blocked`),
    });
  }
}

/** The default branch's combined product text over the cap: one gap naming both numbers. */
function overCap(ctx: CommandContext, read: RepoSnapshot, gaps: AuditGap[]): void {
  const def = read.defaultRef?.snapshot;
  if (def === undefined) return;
  const bytes = productBytes(def.files);
  const cap = capOf(def.config ?? ctx.snapshot.config);
  if (bytes <= cap) return;
  gaps.push({
    id: 'product-over-cap',
    text: shown(`the product text on ${read.defaultRef?.ref ?? 'the default branch'} is ${bytes} bytes, over the cap of ${cap}`),
    fix: 'move rationale into accord/product/rules/<domain>.md, retire rules no longer in force, or raise product.max_bytes in accord/config.yml; nothing is blocked',
  });
}

/** The rules enforced by a test file that the full report holds no case of; with no report the fact says so and nothing is listed. */
function ruleTests(ctx: CommandContext, facts: AuditFact[], gaps: AuditGap[]): void {
  const rules = textOf(ctx, BUSINESS_RULES_FILE);
  const index = rules === undefined ? [] : ruleIndex(rules);
  const named = index.filter((l) => l.enforced?.kind === 'test').length;
  if (named === 0) {
    facts.push({ name: 'rule-tests', value: 'no rule names a test file' });
    return;
  }
  const noun = `${named} ${named === 1 ? 'rule names' : 'rules name'} a test file`;
  const tests = ctx.snapshot.tests;
  if (tests === undefined || Object.keys(tests).length === 0) {
    facts.push({ name: 'rule-tests', value: `${noun}; not checked (no test report is read: set tests.report to the full run's report)` });
    return;
  }
  const missing = testTargets(index, tests);
  facts.push({ name: 'rule-tests', value: `${noun}; ${missing.length} with no testcase in the report` + (missing.length > PRODUCT_LISTED ? `, ${missing.length - PRODUCT_LISTED} more not listed` : '') });
  for (const m of missing.slice(0, PRODUCT_LISTED)) {
    gaps.push({
      id: 'rule-test-missing',
      text: shown(`rule ${m.rule} names the test file ${m.file}, which has no testcase in the test report`),
      fix: 'run the full suite and read the report, or correct the test: target of the rule with accord rules write <file>; nothing is blocked',
    });
  }
}

/** The text of a regular file of the working tree, or undefined (absent, a link, unreadable). */
function readText(root: string, path: string): string | undefined {
  try {
    const abs = join(root, ...path.split('/'));
    return lstatSync(abs).isFile() ? readFileSync(abs, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

const READY_BECAUSE: Readonly<Record<CandidateReady, string>> = {
  test: 'its test file exists',
  rejected: 'a Rejected line holds three words of it',
  source: 'its source ticket holds the decision it names',
};

/** Candidate lines that meet a promotion condition, and those older than the stale age; the first list is not repeated in the second. */
function candidates(ctx: CommandContext, facts: AuditFact[], gaps: AuditGap[]): void {
  const text = readText(ctx.root, CANDIDATES_FILE);
  if (text === undefined) {
    facts.push({ name: 'candidates', value: 'no file' });
    return;
  }
  const { lines, problems } = candidateLines(text);
  const conventions = textOf(ctx, CONVENTIONS_FILE);
  const rules = textOf(ctx, BUSINESS_RULES_FILE);
  const rejected = [
    ...(conventions === undefined ? [] : rejectedLines(conventions)),
    ...(rules === undefined ? [] : rejectedLines({ kind: 'text', copy: 'working', text: rules, file: BUSINESS_RULES_FILE })),
  ];
  const today = new Date().toISOString().slice(0, 10);
  const states = candidateStatus(lines, { tree: new Set(ctx.snapshot.tree), rejected, decisions: decisionsOf(ctx.snapshot.tickets) }, today);
  const ready = states.filter((s) => s.ready !== undefined);
  const stale = states.filter((s) => s.ready === undefined && s.stale);
  const more = (n: number): string => (n > PRODUCT_LISTED ? ` (${PRODUCT_LISTED} listed)` : '');
  facts.push({
    name: 'candidates',
    value: `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}; ${ready.length} ready to promote${more(ready.length)}; ${stale.length} older than ${CANDIDATE_STALE_DAYS} days${more(stale.length)}` + (problems.length === 0 ? '' : `; ${problems.length} not read as a candidate`),
  });
  for (const s of ready.slice(0, PRODUCT_LISTED)) {
    gaps.push({
      id: 'candidate-ready',
      text: shown(`${CANDIDATES_FILE} line ${s.line} meets a promotion condition: ${READY_BECAUSE[s.ready as CandidateReady]}`),
      fix: 'ask the owner in /accord-audit; on a yes accord rules write promotes it into business-rules.md on its own pull request; nothing is blocked',
    });
  }
  for (const s of stale.slice(0, PRODUCT_LISTED)) {
    gaps.push({
      id: 'candidate-stale',
      text: shown(`${CANDIDATES_FILE} line ${s.line} was seen ${s.days} days ago, more than ${CANDIDATE_STALE_DAYS} days`),
      fix: 'ask the owner in /accord-audit whether it still holds; the line stays until the owner decides; nothing is blocked',
    });
  }
}

/** The default branch's snapshot, or undefined with the fact that says why not. */
function defaultBranch(ctx: CommandContext, facts: AuditFact[]): RepoSnapshot | undefined {
  try {
    const read = ctx.snapshot.defaultRef === undefined ? withDefaultRef(ctx.root, ctx.snapshot, undefined, ctx.memo, ctx.frontmatterOnly, ctx.ids) : ctx.snapshot;
    if (read.defaultRef === undefined) {
      facts.push({ name: 'rules-after-merge', value: 'not checked (no default branch to compare with)' });
      return undefined;
    }
    return read;
  } catch (err) {
    const first = (err instanceof Error ? err.message : String(err)).split(/\r?\n/).find((l) => l.trim() !== '') ?? 'unknown error';
    facts.push({ name: 'rules-after-merge', value: shown(`not checked (${first.trim().slice(0, 120)})`) });
    return undefined;
  }
}

/** The rule-changed-after-merge fact and gaps, from the default branch's snapshot. */
function afterMerge(read: RepoSnapshot, facts: AuditFact[], gaps: AuditGap[]): void {
  const mismatches = ruleChangedAfterMerge(read);
  const tickets = new Set(mismatches.map((m) => m.id)).size;
  facts.push({ name: 'rules-after-merge', value: mismatches.length === 0 ? 'no done ticket names a rule changed since its review' : `${tickets} done ${tickets === 1 ? 'ticket names' : 'tickets name'} a rule changed since its review (${mismatches.length} in all)` });
  for (const m of mismatches.slice(0, AFTER_MERGE_LISTED)) {
    gaps.push({
      id: 'rule-changed-after-merge',
      text: shown(`${m.id} names rule ${m.rule}, which no longer reads on the default branch as the ticket's review recorded it`),
      fix: 'read the rule and the ticket; if the ticket no longer matches the rule, queue a ticket for the difference with /accord queue <idea>; nothing is blocked',
    });
  }
}

/** One git call of the stale-map check, run in the main repository: the first line of its output, or the message when git failed. A failure is a value, never a thrown error. */
function gitLine(root: string, args: readonly string[]): { line: string } | { error: string } {
  const r = spawnSync('git', [...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: GREP_MAX_BUFFER, timeout: GREP_TIMEOUT_MS });
  if (r.error !== undefined) return { error: r.error.message.split(/\r?\n/)[0].slice(0, 120) };
  if (r.status !== 0) return { error: (r.stderr.split(/\r?\n/).find((l) => l.trim() !== '') ?? `git exited ${r.status}`).slice(0, 120) };
  return { line: r.stdout.split(/\r?\n/)[0].trim() };
}

/**
 * The stale-map warning of the main repository, read only when `tool` names a map tool: with none set no git process starts and nothing is said. Two git calls whatever the number of tickets and the size of
 * the tree: the last commit that changed a committed file of the configured tool's map, then the count of commits since it that changed a path outside accord/ and outside those files, so a commit to any
 * other path in the tool's folder counts as code. It is a warning a person reads and blocks nothing.
 */
export function staleMap(root: string, tool: string | undefined): { facts: AuditFact[]; gaps: AuditGap[] } {
  const gaps: AuditGap[] = [];
  if (!mapEnabled(tool)) return { facts: [], gaps };
  const notChecked = (why: string): { facts: AuditFact[]; gaps: AuditGap[] } => ({ facts: [{ name: 'map-stale', value: `not checked (${shown(why)})` }], gaps });
  const layout = mapLayout(tool);
  const last = gitLine(root, ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%H', '--', ...mapPathspecs(layout)]);
  if ('error' in last) return notChecked(last.error);
  let later = 0;
  if (last.line !== '') {
    const count = gitLine(root, ['rev-list', '--count', `${last.line}..HEAD`, '--', '.', ':(exclude)accord', ...mapExcludes(layout)]);
    if ('error' in count) return notChecked(count.error);
    later = Number(count.line);
  }
  const draft = mapStale({ enabled: true, folder: layout.folder, ...(last.line === '' ? {} : { lastMapCommit: last.line.slice(0, 7) }), laterCommits: Number.isFinite(later) ? later : 0 });
  if (draft !== undefined) gaps.push({ id: 'map-stale', text: shown(draft.text), fix: draft.fix });
  return { facts: [], gaps };
}

/**
 * Group 7. The default branch's snapshot is read in a guard: `accord audit` keeps its checkout preflight, so a failed read says `not checked` and never stops the other groups. With no default ref
 * the checks that compare with it have nothing to compare with and say so; the checks of the working tree run either way.
 */
export function auditProduct(ctx: CommandContext): { facts: AuditFact[]; gaps: AuditGap[] } {
  const facts: AuditFact[] = [];
  const gaps: AuditGap[] = [];
  const read = defaultBranch(ctx, facts);
  if (read !== undefined) afterMerge(read, facts, gaps);
  emptyFiles(ctx, facts, gaps);
  terms(ctx, facts, gaps);
  identifiers(ctx, facts, gaps);
  if (read !== undefined) overCap(ctx, read, gaps);
  ruleTests(ctx, facts, gaps);
  candidates(ctx, facts, gaps);
  const map = staleMap(ctx.root, ctx.snapshot.config?.map?.tool);
  facts.push(...map.facts);
  gaps.push(...map.gaps);
  return { facts, gaps };
}
