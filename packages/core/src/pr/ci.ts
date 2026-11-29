// Phase 10 D-14, 10-ac-23: the verdict of `accord ci <id>`, pure. The CLI asks `gh` and hands the runs over; nothing here reads a disk or a network.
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

export function ciVerdict(_runs: readonly CiRun[], _opts: CiOptions): CiVerdict {
  void checkName;
  return { kind: 'pending' };
}

export function requiredLine(_reads: RequiredReads): string {
  return '';
}
