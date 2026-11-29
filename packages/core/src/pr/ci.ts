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

export function requiredLine(reads: RequiredReads): string {
  void reads;
  return '';
}

export function usableBranch(name: string): boolean {
  void name;
  return false;
}

export function accordJobOf(text: string): Read<string> {
  void text;
  return { ok: false, message: 'not implemented' };
}
