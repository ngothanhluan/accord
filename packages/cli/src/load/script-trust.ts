// A script the repository declares (`tracker.command`, `git.sync` and the other kinds below) is branch content, so it does not run until the person allowed it once
// with `accord trust`, the way `direnv allow` or a workspace-trust prompt works. An allow binds the script kind and its command text in accord/config.yml and nothing
// else: a change to a file the command runs is not noticed, and a change to the command text asks again. The allow is a local record that is never committed,
// `<git common dir>/accord-trust-v3.json`, so every worktree of the repository shares it and nothing under accord/ changes. Record files an older accord wrote are never
// read as an allow; a full revoke deletes them. Built-in adapters (none, github-issues, jira, linear) run no repository script and never come here.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { UsageError } from './fs.js';

/**
 * The repository-declared scripts, named as in accord/config.yml. `build.regenerate` and `ui.screenshots` are never run by the CLI: `accord worktree task merge` prints the
 * first for the build stage and `accord screenshots` prints the second for the verify stage, each only when it is allowed here.
 */
export type ScriptKind = 'tracker.command' | 'git.sync' | 'build.regenerate' | 'commits.message.command' | 'pr.command' | 'audit.command' | 'ui.screenshots';

/** Every kind, in the order accord trust shows them. */
export const SCRIPT_KINDS: readonly ScriptKind[] = ['tracker.command', 'git.sync', 'build.regenerate', 'commits.message.command', 'pr.command', 'audit.command', 'ui.screenshots'];

/** The one record file, in the common git directory; a new name, so an older accord that rewrites the files it knows never opens it. */
export const TRUST_RECORD = 'accord-trust-v3.json';

/** The record files older accord versions wrote. They are never read; a full revoke removes them. */
const OLDER_RECORDS = ['accord-trust.json', 'accord-trust-build.json', 'accord-trust-conventions.json'] as const;

/** One allow: a script kind, its command text and the digest of the two. */
interface Allow {
  kind: ScriptKind;
  command: string;
  digest: string;
  allowedAt?: string;
}

interface TrustFile {
  version: 3;
  allows: Allow[];
}

/** How many allows a kind keeps, the oldest going first: parallel worktrees whose config.yml carry different commands each keep theirs. */
const KEEP_PER_KIND = 16;

/**
 * A command text or a file name on its way to a terminal. Every control character (C0, DEL, C1) and every invisible format character (bidi overrides, zero-width
 * marks) and line or paragraph separator is written as `<U+XXXX>`, so a command cannot hide its start behind ESC[2K or reorder what the person reads before allowing
 * it. Every other character stays as it is. The form has no backslash, because a usage error prints every `\` as `/`.
 */
export function shown(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (ch) => '<U+' + (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0') + '>');
}

/** A record file (the version 3 record unless named) inside the repository's common git directory, which all worktrees share and git never tracks. */
export function trustFile(root: string, name: string = TRUST_RECORD): string {
  let common = commonDirs.get(root);
  if (common === undefined) {
    common = resolve(root, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim());
    commonDirs.set(root, common);
  }
  return join(common, name);
}

/** The common git directory of each root asked about in this process, so one command asks git once. */
const commonDirs = new Map<string, string>();

/** The digest of a script: `sha256:` and the hex sha256 of its kind, a NUL character and its command text. */
function digestOf(kind: ScriptKind, command: string): string {
  return 'sha256:' + createHash('sha256').update(kind + '\0' + command).digest('hex');
}

/** One allow as read from disk: a known kind, a command, and the digest that kind and command have, so a hand-edited entry with another digest grants nothing. */
function isAllow(a: unknown): a is Allow {
  if (typeof a !== 'object' || a === null || Array.isArray(a)) return false;
  const { kind, command, digest, allowedAt } = a as Record<string, unknown>;
  if (!(SCRIPT_KINDS as readonly unknown[]).includes(kind) || typeof command !== 'string' || typeof digest !== 'string') return false;
  if (allowedAt !== undefined && typeof allowedAt !== 'string') return false;
  return digest === digestOf(kind as ScriptKind, command);
}

/**
 * The record as it is on disk, and what of it was not read: `ignored` counts the entries that are not a valid allow (a hand edit or a bad write is read as no
 * allow, never a crash), `unreadable` is true when the file is there but is not a version 3 record at all.
 */
function readRecord(root: string): { record: TrustFile; ignored: number; unreadable: boolean } {
  let text: string;
  try {
    text = readFileSync(trustFile(root), 'utf8');
  } catch {
    return { record: { version: 3, allows: [] }, ignored: 0, unreadable: false };
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed === 'object' && parsed !== null && (parsed as TrustFile).version === 3 && Array.isArray((parsed as TrustFile).allows)) {
      const all = (parsed as { allows: unknown[] }).allows;
      const allows = all.filter(isAllow);
      return { record: { version: 3, allows }, ignored: all.length - allows.length, unreadable: false };
    }
  } catch {
    /* not JSON: read as no allow */
  }
  return { record: { version: 3, allows: [] }, ignored: 0, unreadable: true };
}

/** The warning to print when the record holds entries accord could not read, or is not a record at all; undefined when it reads whole. */
export function recordWarning(root: string): string | undefined {
  const { ignored, unreadable } = readRecord(root);
  const file = shown(trustFile(root).replaceAll('\\', '/'));
  if (unreadable) return `warning: ${file} is not a trust record accord can read, so it is read as no allow; the next accord trust allow writes it again`;
  if (ignored > 0) return `warning: ${file}: ${ignored} ${ignored === 1 ? 'entry is' : 'entries are'} not a valid allow and ${ignored === 1 ? 'was' : 'were'} ignored`;
  return undefined;
}

/** How long a writer waits for the record lock, and the age past which a lock a killed process left behind is taken over. */
const LOCK_WAIT_MS = 15_000;
const LOCK_STALE_MS = 60_000;

/**
 * Run `change` on the record as it is on disk now, under an exclusive lock file beside it, and write what it returns (or remove the record for `'remove'`). Every
 * writer reads the record again inside the lock, so two allows in parallel worktrees both land and an allow made while a revoke ran never brings back what the
 * revoke withdrew.
 */
function update(root: string, name: string, change: (record: TrustFile) => TrustFile | 'remove'): void {
  const file = trustFile(root, name);
  const lock = file + '.lock';
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EBUSY') throw e;
      let age = -1;
      try {
        age = Date.now() - statSync(lock).mtimeMs;
      } catch {
        // no lock file to wait for (EPERM where accord cannot create files): retried until the wait ends, then the OS error is thrown
      }
      if (age > LOCK_STALE_MS) {
        rmSync(lock, { force: true });
        continue;
      }
      if (Date.now() > until) {
        if (age < 0) throw e;
        throw new UsageError(`another accord trust is writing the trust record (its lock ${shown(lock.replaceAll('\\', '/'))} is held) - nothing was changed; run it again, or remove that file if no accord trust is running`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    const next = change(readRecord(root).record);
    if (next === 'remove') rmSync(file, { force: true });
    else write(file, next);
  } finally {
    rmSync(lock, { force: true });
  }
}

/** Write the record whole through a file beside it and a rename, so a reader never sees half of it; the temporary file is removed when the write fails. */
function write(file: string, record: TrustFile): void {
  const part = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(part, JSON.stringify(record, null, 2) + '\n');
    renameSync(part, file);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

/** Where a script stands against the allows of this repository. */
export type TrustState = 'allowed' | 'never' | 'other-command';

/** A declared script as it is now: its digest, and how it stands. */
export interface Inspection {
  kind: ScriptKind;
  command: string;
  digest: string;
  state: TrustState;
}

/** How `command` stands, for `kind`: allowed when this kind and this command were allowed, `other-command` when the kind has allows but not for this command. */
export function inspect(root: string, kind: ScriptKind, command: string): Inspection {
  const digest = digestOf(kind, command);
  const mine = readRecord(root).record.allows.filter((a) => a.kind === kind);
  const state: TrustState = mine.length === 0 ? 'never' : mine.some((a) => a.command === command) ? 'allowed' : 'other-command';
  return { kind, command, digest, state };
}

/** The short form of a digest that accord trust shows and `accord trust <script>@<digest>` takes: its first 16 hex characters (64 bits). */
export function shortDigest(digest: string): string {
  return digest.replace(/^sha256:/, '').slice(0, 16);
}

/** Why `command` may not run, as one line, or undefined when the person allowed exactly this command text. The line names the command, why it did not run, and the commands that show and allow it. */
export function scriptRefusal(root: string, kind: ScriptKind, command: string): string | undefined {
  const i = inspect(root, kind, command);
  if (i.state === 'allowed') return undefined;
  const why = i.state === 'never' ? 'has not been allowed in this repository' : 'is not the command that was allowed';
  // the record is local to the clone, so the line names the checkout it is read in
  return `${kind} "${shown(command)}" ${why}, so it was not run; an allow binds the command text only; run accord trust in "${shown(root.replaceAll('\\', '/'))}" to see it, then accord trust ${kind}@<the digest it shows> there to allow it (accord trust --revoke withdraws every allow)`;
}

/**
 * Record an allow for each script beside the allows already held (the same script allowed again moves to the newest place), in one write: every named digest is
 * checked first, so a wrong one writes nothing, and one rename then holds every kind or none. A kind keeps its newest `KEEP_PER_KIND` allows. Returns each script as
 * it stood just before, for the person to read.
 */
export function allowScripts(root: string, scripts: ReadonlyArray<{ kind: ScriptKind; command: string; digest?: string }>): Inspection[] {
  const seen = scripts.map((s) => inspect(root, s.kind, s.command));
  if (seen.length === 0) return [];
  // the digest the person copied from the preview must be the one of this command text, or nothing is written
  for (const [n, s] of scripts.entries()) {
    if (s.digest !== undefined && !seen[n].digest.replace(/^sha256:/, '').startsWith(s.digest)) {
      throw new UsageError(`${s.kind} "${shown(s.command)}" is not the command accord trust showed (digest ${s.digest.slice(0, 16)} is not this command's digest) - nothing was allowed; run accord trust again and read what it shows`);
    }
  }
  const allowedAt = new Date().toISOString();
  update(root, TRUST_RECORD, (record) => {
    let allows = record.allows;
    for (const i of seen) allows = [...allows.filter((a) => !(a.kind === i.kind && a.command === i.command)), { kind: i.kind, command: i.command, digest: i.digest, allowedAt }];
    return { version: 3, allows: SCRIPT_KINDS.flatMap((k) => allows.filter((a) => a.kind === k).slice(-KEEP_PER_KIND)) };
  });
  return seen;
}

/**
 * Withdraw the allows of the kinds named, or of every kind when none is named, in which case the record files an older accord wrote are deleted too. Returns the
 * kinds that were allowed and are not any more, and the names of the older files that existed.
 */
export function revokeScripts(root: string, kinds: readonly ScriptKind[] = []): { kinds: ScriptKind[]; older: string[] } {
  const gone: ScriptKind[] = [];
  update(root, TRUST_RECORD, (record) => {
    const had = SCRIPT_KINDS.filter((k) => record.allows.some((a) => a.kind === k));
    const out = kinds.length === 0 ? had : had.filter((k) => kinds.includes(k));
    gone.push(...out);
    const rest = kinds.length === 0 ? [] : record.allows.filter((a) => !out.includes(a.kind));
    return rest.length === 0 ? 'remove' : { version: 3, allows: rest };
  });
  const older: string[] = [];
  if (kinds.length === 0) {
    for (const name of OLDER_RECORDS) {
      const file = trustFile(root, name);
      if (existsSync(file)) older.push(name);
      rmSync(file, { force: true });
    }
  }
  return { kinds: gone, older };
}
