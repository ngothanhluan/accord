// Phase 9 D-03, D-08: the per-clone pending store of scout attempts. `accord scout check` counts a ladder here, never in the session: one file `<git common dir>/accord/scout-runs/<key>.json` per report file, where the key
// is the first 16 hex characters of the sha256 of the report file's real path (R2), so no input reaches outside that folder (T-09-01). The place is per clone and never committed, beside `holds`, `worktrees` and `repos`,
// under the same lock (`holds.lock`) and the same temp-then-rename write. A leaf module like repos.ts: it imports no load/fs.ts. Core decides the step (`nextStep`); this file only holds the history.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { nextStep } from '@accord-dev/accord-core';
import type { AttemptKind, LadderStep, Rung } from '@accord-dev/accord-core';
import { gitDirsOf } from './gitdir.js';
import { withHoldsLock } from './lock.js';

/** R2: a ladder whose last attempt is older than this restarts, so an abandoned ladder never makes a new reply at a reused file name read as repair 2/3. */
export const LADDER_IDLE_MS = 24 * 60 * 60 * 1000;
/** R2: an entry whose last attempt is older than this is deleted on the next write. */
export const PENDING_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** The version of the store file; a file of another version is replaced, so a format change starts ladders afresh. */
const STORE_VERSION = 1;

/** One stored attempt, as the pending store holds it and the save commit turns it into a record. */
export interface StoredAttempt {
  n: number;
  sha: string;
  kind: AttemptKind;
  asked: Rung;
  pass: boolean;
  outcome?: 'pass' | 'fail' | 'candidates'; // absent in an entry written before the candidates step: read as pass or fail
  kinds: string[];
  candidates: { listed: number; confirmed: number; rejected: number }; // Phase 9 D-05: the wiring candidates this reply was judged for (zeros when none were)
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
  outcome: 'pass' | 'fail' | 'candidates';
  start: Rung;
  ticket?: string;
  kinds: readonly string[];
  candidates?: { listed: number; confirmed: number; rejected: number };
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

const KINDS: readonly string[] = ['first', 'repair', 'candidates'];
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const isRung = (r: unknown): boolean => typeof (r as Rung | null | undefined)?.model === 'string' && typeof (r as Rung).effort === 'string';

/** True when a stored attempt has every field a ladder is counted from and a record is written from, since a record name is a counter and hex and never other text. */
function wellFormed(a: StoredAttempt | null): boolean {
  const c = a?.candidates as StoredAttempt['candidates'] | undefined;
  return (
    a !== null &&
    typeof a === 'object' &&
    isCount(a.n) &&
    a.n >= 1 &&
    typeof a.sha === 'string' &&
    /^[0-9a-f]{64}$/.test(a.sha) &&
    KINDS.includes(a.kind) &&
    isRung(a.asked) &&
    typeof a.pass === 'boolean' &&
    Array.isArray(a.kinds) &&
    a.kinds.every((k) => typeof k === 'string') &&
    c !== undefined &&
    c !== null &&
    isCount(c.listed) &&
    isCount(c.confirmed) &&
    isCount(c.rejected) &&
    typeof a.at === 'string' &&
    !Number.isNaN(Date.parse(a.at))
  );
}

/** True when a stored step has every field the check prints it from. */
function wellFormedStep(step: LadderStep | null): boolean {
  if (step === null || typeof step !== 'object') return false;
  if (step.kind === 'pass') return true;
  if (step.kind === 'ask') return isCount(step.repairs);
  const dispatch = isRung(step.rung) && typeof step.named === 'boolean';
  if (step.kind === 'candidates') return dispatch;
  return step.kind === 'retry' && dispatch && isCount(step.n) && isCount(step.of);
}

function write(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/** The stored ladder of a key, or undefined when there is none or the file does not read as version 1 (it is then replaced on the next write). One attempt or a last step of another shape makes the whole entry unreadable, since a ladder with a hole would count wrong. */
function readEntry(file: string): StoreFile | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  const e = raw as Partial<StoreFile> | null;
  if (e === null || typeof e !== 'object' || e.v !== STORE_VERSION || !Array.isArray(e.attempts)) return undefined;
  if (!e.attempts.every(wellFormed) || (e.last !== undefined && !wellFormedStep(e.last))) return undefined;
  return e as StoreFile;
}

const timeOf = (e: StoreFile): number => {
  const last = e.attempts[e.attempts.length - 1];
  const t = last === undefined ? NaN : Date.parse(last.at);
  return Number.isNaN(t) ? 0 : t;
};

/** The name `write` gives its temporary file, `<key>.json.<pid>.tmp`; one stays behind when a process stops between the write and the rename. */
const TEMPORARY = /^[0-9a-f]{16}\.json\.\d+\.tmp$/;

/** Deletes every entry of the folder except `keep` whose last attempt is older than `PENDING_KEEP_MS`, and every temporary file of the store that old; a file that does not read as version 1, and a temporary file, are judged by their modification time. A file of another name is never touched, and one that cannot be removed is left. */
function prune(folder: string, keep: string, now: number): void {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return;
  }
  for (const name of names) {
    const temporary = TEMPORARY.test(name);
    if (name === keep || !(temporary || name.endsWith('.json'))) continue;
    const file = `${folder}/${name}`;
    try {
      const entry = temporary ? undefined : readEntry(file);
      const at = entry === undefined ? statSync(file).mtimeMs : timeOf(entry);
      if (now - at > PENDING_KEEP_MS) rmSync(file, { force: true });
    } catch {
      // left in place; the next write tries again
    }
  }
}

/** True when `ticket` is named and some attempt names a different ticket; an attempt that names none (a lane scout's) is nobody's. */
const foreign = (attempts: readonly StoredAttempt[], ticket: string | undefined): boolean =>
  ticket !== undefined && attempts.some((a) => typeof a?.ticket === 'string' && a.ticket !== ticket);

/**
 * Records one attempt of the report file `input.abs` and returns the step the check prints next. Rules (R2, R3):
 * - the same bytes with the same outcome as the last attempt are the same reply: the stored step comes back and nothing is added;
 * - a ladder that is closed (its last step is a pass or the ask line), idle for more than `LADDER_IDLE_MS` or holding an attempt of another ticket starts afresh with this reply, as does a closed ladder's next reply of other bytes or outcome;
 * - otherwise the attempt is the first of a ladder when the store holds none, else a repair; its `asked` rung is the dispatch the previous check printed (the start rung for the first attempt).
 * Core's `nextStep` decides the step from the kinds of the attempts so far; the step is stored as `last`. Entries older than `PENDING_KEEP_MS` are pruned on every write.
 */
export function recordAttempt(root: string, input: AttemptInput): LadderStep {
  const key = reportKey(input.abs);
  const sha = createHash('sha256').update(input.bytes).digest('hex');
  const pass = input.outcome === 'pass';
  const outcomeOf = (a: StoredAttempt): string => a.outcome ?? (a.pass ? 'pass' : 'fail');
  return withHoldsLock(folderOf(root), (dir) => {
    const folder = dir + '/scout-runs';
    mkdirSync(folder, { recursive: true });
    const file = `${folder}/${key}.json`;
    const now = Date.now();
    let entry = readEntry(file);
    if (entry !== undefined && now - timeOf(entry) > LADDER_IDLE_MS) entry = undefined;
    // review WR-02: a ladder that holds another ticket's attempt is not this ticket's (undefined to defined stays allowed: the lane scout joins the ticket created from it)
    if (entry !== undefined && foreign(entry.attempts, input.ticket)) entry = undefined;
    const lastAttempt = entry?.attempts[entry.attempts.length - 1];
    if (entry?.last !== undefined && lastAttempt !== undefined && lastAttempt.sha === sha && outcomeOf(lastAttempt) === input.outcome) return entry.last;
    const closed = entry?.last !== undefined && (entry.last.kind === 'pass' || entry.last.kind === 'ask');
    const open = entry !== undefined && !closed ? entry : undefined;
    const history = open?.attempts ?? [];
    const previous = open?.last;
    // D-07: a reply that follows a candidates dispatch answers it and is no repair; its rung is the start rung, the one the dispatch named
    const kind: AttemptKind = history.length === 0 ? 'first' : previous !== undefined && previous.kind === 'candidates' ? 'candidates' : 'repair';
    const attempt: StoredAttempt = {
      n: history.length + 1,
      sha,
      kind,
      asked: previous !== undefined && previous.kind === 'retry' ? previous.rung : input.start,
      pass,
      outcome: input.outcome,
      kinds: [...new Set(input.kinds)], // WR-03: a kind once, however many failures it had
      candidates: input.candidates ?? { listed: 0, confirmed: 0, rejected: 0 },
      ...(input.ticket === undefined ? {} : { ticket: input.ticket }),
      at: new Date(now).toISOString(),
    };
    const attempts = [...history, attempt];
    const step = nextStep({ start: input.start, history: attempts.map((a) => a.kind), outcome: input.outcome });
    write(file, JSON.stringify({ v: STORE_VERSION, file: realKey(input.abs), start: input.start, attempts, last: step }) + '\n');
    prune(folder, `${key}.json`, now);
    return step;
  });
}

/** What the store holds for one report file: its attempts in order (none when there is no entry) and the step the last check printed. */
export interface Pending {
  attempts: StoredAttempt[];
  last?: LadderStep;
}

/**
 * The attempts waiting for the report file `abs` and the step the last check printed, read under the same lock as `recordAttempt`; no entry reads as no attempts, and so does a damaged one.
 * Review WR-02: the same two rules `recordAttempt` applies decide whether the entry is still a live ladder: one idle for more than `LADDER_IDLE_MS`, or holding an attempt of a ticket other than `ticket`, reads as no attempts
 * (`ticket` undefined compares nothing).
 */
export function pendingLadder(root: string, abs: string, ticket?: string): Pending {
  const key = reportKey(abs);
  return withHoldsLock(folderOf(root), (dir) => {
    const entry = readEntry(`${dir}/scout-runs/${key}.json`);
    if (entry === undefined || Date.now() - timeOf(entry) > LADDER_IDLE_MS || foreign(entry.attempts, ticket)) return { attempts: [] };
    return { attempts: entry.attempts, ...(entry.last === undefined ? {} : { last: entry.last }) };
  });
}

/** Deletes the entry of the report file `abs` once its attempts are committed. */
export function dropLadder(root: string, abs: string): void {
  const key = reportKey(abs);
  withHoldsLock(folderOf(root), (dir) => {
    rmSync(`${dir}/scout-runs/${key}.json`, { force: true });
  });
}
