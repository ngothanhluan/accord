// Phase 9 D-03, D-08: the per-clone pending store of scout attempts. `accord scout check` counts a ladder here, never in the session: one file `<git common dir>/accord/scout-runs/<key>.json` per report file, where the key
// is the first 16 hex characters of the sha256 of the report file's real path (R2), so no input reaches outside that folder (T-09-01). The place is per clone and never committed, beside `holds`, `worktrees` and `repos`,
// under the same lock (`holds.lock`) and the same temp-then-rename write. A leaf module like repos.ts: it imports no load/fs.ts. Core decides the step (`nextStep`); this file only holds the history.
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { nextStep } from '@accord-dev/accord-core';
import type { AttemptKind, LadderStep, Rung } from '@accord-dev/accord-core';
import { gitDirsOf } from './gitdir.js';

/** The version of the store file; a file of another version is replaced, so a format change starts ladders afresh. */
const STORE_VERSION = 1;

interface StoredAttempt {
  n: number;
  sha: string;
  kind: AttemptKind;
  asked: Rung;
  pass: boolean;
  kinds: string[];
  ticket?: string;
  at: string;
}

interface StoreFile {
  v: number;
  file: string;
  start: Rung;
  attempts: StoredAttempt[];
  last?: LadderStep;
}

/** What a check tells the store: the report file, its bytes, whether it passed, the first rung, the ticket when `--ticket` named one, and the failure kinds. */
export interface AttemptInput {
  abs: string;
  bytes: Buffer;
  outcome: 'pass' | 'fail';
  start: Rung;
  ticket?: string;
  kinds: readonly string[];
}

/** The report file's real path with `/` separators, lower-cased on win32 where case does not count. */
function realKey(abs: string): string {
  let real: string;
  try {
    real = realpathSync.native(abs);
  } catch {
    real = resolve(abs);
  }
  const posix = real.replace(/\\/g, '/');
  return process.platform === 'win32' ? posix.toLowerCase() : posix;
}

/** The store key of a report file: 16 hex characters, a hash of its real path (never the path or any reply text). */
export function reportKey(abs: string): string {
  return createHash('sha256').update(realKey(abs)).digest('hex').slice(0, 16);
}

const folderOf = (root: string): string => {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new Error(`${root.replace(/\\/g, '/')} has no readable .git folder`);
  return dirs.commonDir + '/accord';
};

/** The same exclusive lock `accord worktree` takes for the holds file and the worktree record (`holds.lock`): no second lock file, so no two accord commands write the records at once. */
function withLock<T>(root: string, fn: (dir: string) => T): T {
  const dir = folderOf(root);
  const lock = dir + '/holds.lock';
  mkdirSync(dir, { recursive: true });
  const stop = Date.now() + 2000;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(lock, 'wx');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      if (Date.now() > stop) throw new Error('the hold file is locked by another accord command: ' + lock + ' - if none is running, delete that file', { cause: e });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return fn(dir);
  } finally {
    closeSync(fd);
    rmSync(lock, { force: true });
  }
}

function write(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/** The stored ladder of a key, or undefined when there is none or the file does not read as version 1 (it is then replaced on the next write). */
function readEntry(file: string): StoreFile | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  const e = raw as Partial<StoreFile> | null;
  if (e === null || typeof e !== 'object' || e.v !== STORE_VERSION || !Array.isArray(e.attempts)) return undefined;
  return e as StoreFile;
}

/**
 * Records one attempt of the report file `input.abs` and returns the step the check prints next. The attempt is the first of a ladder when the store holds none, else a repair; its `asked` rung is the dispatch the previous
 * check printed (the start rung for the first attempt). Core's `nextStep` decides the step from the kinds of the attempts so far; the step is stored as `last`.
 */
export function recordAttempt(root: string, input: AttemptInput): LadderStep {
  const key = reportKey(input.abs);
  return withLock(root, (dir) => {
    const folder = dir + '/scout-runs';
    mkdirSync(folder, { recursive: true });
    const file = `${folder}/${key}.json`;
    const entry = readEntry(file) ?? { v: STORE_VERSION, file: realKey(input.abs), start: input.start, attempts: [], last: undefined };
    const previous = entry.last;
    const kind: AttemptKind = entry.attempts.length === 0 ? 'first' : 'repair';
    const asked = previous !== undefined && previous.kind === 'retry' ? previous.rung : input.start;
    const attempt: StoredAttempt = {
      n: entry.attempts.length + 1,
      sha: createHash('sha256').update(input.bytes).digest('hex'),
      kind,
      asked,
      pass: input.outcome === 'pass',
      kinds: [...input.kinds],
      ...(input.ticket === undefined ? {} : { ticket: input.ticket }),
      at: new Date().toISOString(),
    };
    const attempts = [...entry.attempts, attempt];
    const step = nextStep({ start: input.start, history: attempts.map((a) => a.kind), outcome: input.outcome });
    write(file, JSON.stringify({ v: STORE_VERSION, file: entry.file, start: input.start, attempts, last: step }) + '\n');
    return step;
  });
}
