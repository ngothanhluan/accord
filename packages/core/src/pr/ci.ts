// Phase 10 D-14, 10-ac-23: the verdict of `accord ci <id>`, pure. The CLI asks `gh` and hands the runs over; nothing here reads a disk or a network.
import { parse } from 'yaml';
import { checkName } from './wait.js';

/** One workflow run of a commit, as `gh run list --json databaseId,workflowName,status,conclusion` gives it; `ageMs` is how long ago the command first saw it (the thirty-minute clock of verify-ci.md). */
export interface CiRun {
  databaseId?: number;
  workflowName: string;
  status: string;
  conclusion?: string | null;
  ageMs?: number;
}

export type CiVerdict =
  | { kind: 'passed'; runs: number }
  | { kind: 'failed'; names: string[] }
  | { kind: 'pending' }
  | { kind: 'not-checked'; reason: string };

export interface CiOptions {
  /** The `name:` of the workflow in `.github/workflows/accord.yml`; its run is left out unless `withAccord`. */
  accord?: string;
  withAccord?: boolean;
  /** The commit as it is named in a reason (the short form). */
  sha: string;
  /** Milliseconds since the command started: the ten-minute clock of the first run. */
  waitedMs: number;
}

/** The answer of one read of `gh`: its value, or the first line of what it said when it failed. */
export type Read<T> = { ok: true; value: T } | { ok: false; message: string };

export interface RequiredReads {
  /** The accord check's name (the job name), or why it is not known. */
  job: Read<string>;
  rules: Read<unknown>;
  protection: Read<unknown>;
  strict: Read<unknown>;
}

/**
 * The `name:` of a workflow file's text (the top-level key), or undefined when it holds none, is not a string, or the file does not parse. The runs of a workflow with no `name:` are listed by `gh` under the file's path, which the
 * caller supplies.
 */
export function workflowNameOf(text: string): string | undefined {
  try {
    const doc: unknown = parse(text);
    if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return undefined;
    const name = (doc as Record<string, unknown>).name;
    return typeof name === 'string' && name.trim() !== '' ? name : undefined;
  } catch {
    return undefined;
  }
}

/** verify-ci.md, Wait: no run within ten minutes of the start is not checked. */
export const CI_APPEAR_LIMIT_MS = 10 * 60_000;
/** verify-ci.md, Wait: a run not completed thirty minutes after it appeared is not checked for it, by name. */
export const CI_COMPLETE_LIMIT_MS = 30 * 60_000;

const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);

/**
 * What the runs of one commit say, by the rules of verify-ci.md's Wait. The accord workflow's run is red by construction on the commit it gates, so it is left out unless `withAccord`. With no run to count, the answer is
 * pending until ten minutes passed since the start, then not checked. A run not completed keeps the answer pending until thirty minutes after it was first seen; then it is not checked, by name. Once every counted run is decided
 * a failure is told first (`failure`, `timed_out`, `startup_failure`), then any other conclusion as not checked by name (`cancelled` and `skipped` among them), else passed. A name is printed as `checkName` gives it.
 */
export function ciVerdict(runs: readonly CiRun[], opts: CiOptions): CiVerdict {
  const counted = runs.filter((r) => opts.withAccord === true || opts.accord === undefined || r.workflowName !== opts.accord);
  if (counted.length === 0) return opts.waitedMs >= CI_APPEAR_LIMIT_MS ? { kind: 'not-checked', reason: `no check appeared on ${opts.sha} within ten minutes` } : { kind: 'pending' };
  const failed: string[] = [];
  const unchecked: string[] = [];
  let pending = false;
  for (const r of counted) {
    const name = checkName(r.workflowName);
    if (r.status !== 'completed') {
      if ((r.ageMs ?? 0) >= CI_COMPLETE_LIMIT_MS) unchecked.push(`${name} still running after thirty minutes`);
      else pending = true;
      continue;
    }
    const conclusion = String(r.conclusion ?? '').toLowerCase();
    if (conclusion === 'success') continue;
    if (FAILED.has(conclusion)) {
      if (!failed.includes(name)) failed.push(name);
    } else unchecked.push(`${name} concluded ${checkName(conclusion === '' ? 'nothing' : conclusion)}`);
  }
  if (pending) return { kind: 'pending' };
  if (failed.length > 0) return { kind: 'failed', names: failed };
  if (unchecked.length > 0) return { kind: 'not-checked', reason: unchecked.join('; ') };
  return { kind: 'passed', runs: counted.length };
}

/** verify-ci.md, Required check step 2: the default branch is used only when it matches this and holds no `..`, and is passed to `gh` as one argument. */
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
export function usableBranch(name: string): boolean {
  return BRANCH.test(name) && !name.includes('..');
}

/** gh's text as one line of printable characters, at most 200 (it is text from outside): control characters out. */
function reasonOf(raw: string): string {
  const line = (raw.trim().split(/\r?\n/)[0] ?? '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 200);
  return line === '' ? 'gh failed' : line;
}

/**
 * The name of the accord check as the workflow file gives it: the `name:` of its one job, else that job's key (the context GitHub shows). A file with several jobs, a name built from an expression (`${{ ... }}`) or text that
 * is no workflow names no check, and says so; the caller falls back to this only when no run of the workflow is listed on the commit (verify-ci.md, Required check step 1).
 */
export function accordJobOf(text: string): Read<string> {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch {
    return { ok: false, message: 'the accord workflow file does not parse' };
  }
  const jobs = typeof doc === 'object' && doc !== null && !Array.isArray(doc) ? (doc as Record<string, unknown>).jobs : undefined;
  if (typeof jobs !== 'object' || jobs === null || Array.isArray(jobs)) return { ok: false, message: 'the accord workflow file holds no jobs' };
  const keys = Object.keys(jobs);
  if (keys.length !== 1) return { ok: false, message: keys.length === 0 ? 'the accord workflow file holds no jobs' : 'the accord workflow has more than one job' };
  const job = (jobs as Record<string, unknown>)[keys[0]];
  const name = typeof job === 'object' && job !== null ? (job as Record<string, unknown>).name : undefined;
  if (name === undefined) return { ok: true, value: keys[0] };
  if (typeof name !== 'string' || name.trim() === '' || name.includes('${{')) return { ok: false, message: 'the name of the accord job is not a plain name' };
  return { ok: true, value: name };
}

const GATE_WORDS = "- make it a merge gate as the README's 'Make the accord check a merge gate' section or accord init says";

type Answer<T> = { answered: true; value: T } | { answered: false; message: string };

function objectOf(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/** The contexts a list of `{ context }` entries names. */
function contextsOf(list: unknown): string[] {
  return Array.isArray(list) ? list.flatMap((e) => (typeof objectOf(e)?.context === 'string' ? [objectOf(e)?.context as string] : [])) : [];
}

/** The `required_status_checks` rules of the rules read: each as its listed checks and whether it asks for branches up to date. */
interface StatusRule {
  checks: string[];
  strict: boolean;
}

function rulesAnswer(read: Read<unknown>): Answer<StatusRule[]> {
  if (!read.ok) return { answered: false, message: reasonOf(read.message) };
  if (!Array.isArray(read.value)) return { answered: false, message: 'gh printed no list of rules' };
  const found: StatusRule[] = [];
  for (const r of read.value) {
    const rule = objectOf(r);
    if (rule?.type !== 'required_status_checks') continue;
    const p = objectOf(rule.parameters);
    found.push({ checks: contextsOf(p?.required_status_checks), strict: p?.strict_required_status_checks_policy === true });
  }
  return { answered: true, value: found };
}

/** The classic protection read: whether the branch is protected, and the contexts it requires while its enforcement is not `off`. */
interface Classic {
  enabled: boolean | undefined;
  required: string[];
}

function classicAnswer(read: Read<unknown>): Answer<Classic> {
  if (!read.ok) return { answered: false, message: reasonOf(read.message) };
  const p = objectOf(read.value);
  if (p === undefined) return { answered: false, message: 'gh printed no protection' };
  const rsc = objectOf(p.required_status_checks);
  const on = rsc !== undefined && rsc.enforcement_level !== 'off';
  const required = on ? [...(Array.isArray(rsc.contexts) ? rsc.contexts.filter((c): c is string => typeof c === 'string') : []), ...contextsOf(rsc.checks)] : [];
  return { answered: true, value: { enabled: typeof p.enabled === 'boolean' ? p.enabled : undefined, required } };
}

function strictAnswer(read: Read<unknown>): Answer<boolean> {
  if (!read.ok) return { answered: false, message: reasonOf(read.message) };
  if (typeof read.value !== 'boolean') return { answered: false, message: 'gh printed neither true nor false' };
  return { answered: true, value: read.value };
}

/** The distinct messages of the reads that failed, one line. */
function whyNot(...answers: Answer<unknown>[]): string {
  return [...new Set(answers.flatMap((a) => (a.answered ? [] : [a.message])))].join('; ');
}

/**
 * The line of verify-ci.md's Required check, step 4 to 6, from the reads `gh` gave. Required is yes when the job name equals, character for character (never a prefix, a substring or `<workflow> / <job>`), a context of a
 * `required_status_checks` rule or of the classic protection while its enforcement is not `off`; it is no when every read that could say yes answered and none equals; otherwise it is not checked, with gh's message. Up to date is
 * yes when a rule that lists a check asks for it or the last read prints `true`; no when the rules read answered with no such rule and the classic read says the branch is not protected, or the last read prints `false`; otherwise
 * not checked. A failed read is never a no. When either answer is no the line ends with the merge-gate sentence.
 */
export function requiredLine(reads: RequiredReads): string {
  const rules = rulesAnswer(reads.rules);
  const classic = classicAnswer(reads.protection);
  const strict = strictAnswer(reads.strict);

  let required: string;
  if (!reads.job.ok) required = `not checked (${reasonOf(reads.job.message)})`;
  else {
    const job = reads.job.value;
    const yes = (rules.answered && rules.value.some((r) => r.checks.includes(job))) || (classic.answered && classic.value.required.includes(job));
    required = yes ? 'yes' : rules.answered && classic.answered ? 'no' : `not checked (${whyNot(rules, classic)})`;
  }

  const ruleYes = rules.answered && rules.value.some((r) => r.checks.length > 0 && r.strict);
  let upToDate: string;
  if (ruleYes || (strict.answered && strict.value)) upToDate = 'yes';
  else if ((rules.answered && classic.answered && classic.value.enabled === false) || (strict.answered && !strict.value)) upToDate = 'no';
  else if (!strict.answered && classic.answered && classic.value.enabled === true && /404|not found/i.test(strict.message)) upToDate = `not checked (${strict.message}: the strict setting of a protected branch is readable only with admin rights)`;
  else upToDate = `not checked (${whyNot(rules, classic, strict)})`;

  const line = `accord check required: ${required}; branches must be up to date: ${upToDate}`;
  return required === 'no' || upToDate === 'no' ? `${line} ${GATE_WORDS}` : line;
}
