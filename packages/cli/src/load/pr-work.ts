// The file of the work record, `accord/pr-work.json` in the repository's common git directory, beside the holds file: every worktree of the clone shares it and git never tracks it, so holding a reply costs no commit,
// push or CI run. A write happens under the holds lock and replaces the file whole. A file that cannot be read is moved aside, never written over, since it may hold a reply nobody has seen. Sending has a lock of its
// own for each pull request, so that one reply is never sent by two runs, and no other command waits while GitHub is asked.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { emptyWork, formatWork, parseWork } from '@accord-dev/accord-core';
import type { PrWork } from '@accord-dev/accord-core';
import { UsageError } from './fs.js';
import { gitDirsOf } from './gitdir.js';
import { takeLock, withHoldsLock } from './lock.js';

const FILE = 'pr-work.json';
/** Larger than anything the bounds of the record allow for a person's pull requests; a file over it is not read into memory. */
const MAX_BYTES = 32 * 1024 * 1024;
/** A send lock older than this is left over whatever its pid says. A run renews it before each reply, and one reply is a handful of `gh` calls of at most a minute each. */
const SEND_STALE_MS = 15 * 60_000;

const folderOf = (root: string): string => {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new UsageError('the git directory of this checkout cannot be read');
  return dirs.commonDir.replace(/\\/g, '/') + '/accord';
};

/** The path of the record, with forward slashes. */
export const workFile = (root: string): string => `${folderOf(root)}/${FILE}`;

function readFile(file: string): { work: PrWork; whole: boolean } {
  try {
    if (statSync(file).size > MAX_BYTES) return { work: emptyWork(), whole: false };
    return parseWork(readFileSync(file, 'utf8'));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? parseWork(undefined) : { work: emptyWork(), whole: false };
  }
}

/** The record as it stands, read without the lock: a write replaces the file whole. `whole` is false when not all of it could be read. */
export const readWork = (root: string): { work: PrWork; whole: boolean } => readFile(workFile(root));

/** Windows refuses to replace a file another process has open for a moment. */
function replace(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      if (attempt === 50) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

/** The logins a reply was posted under, for the reads of a session without GraphQL. Any trouble gives none: a comment is then taken for another account's, which hides nothing. */
export function selvesOf(root: string): readonly string[] {
  try {
    return readWork(root).work.selves ?? [];
  } catch {
    return [];
  }
}

/**
 * The keys of each held draft, by the record's key of the pull request, for the lines that name what waits. A record that cannot be read whole is moved aside here too, so that it is found, and what could be read of it
 * still counts. Any trouble gives no draft: its item is then named as unhandled, which hides nothing and stops no session.
 */
export function heldOf(root: string): ReadonlyMap<string, string[][]> {
  try {
    const { work, whole } = readWork(root);
    if (!whole) {
      try {
        updateWork(root, (w) => w);
      } catch {
        // another command holds the lock, and the next one that writes the record moves it aside
      }
    }
    return new Map(Object.entries(work.pulls).map(([pull, { held }]) => [pull, held.map((draft) => draft.keys)]));
  } catch {
    return new Map();
  }
}

export interface SendLock {
  /** Before the next reply of a long run, so that its lock does not age out while it is alive. */
  renew(): void;
  release(): void;
}

/** The right to send replies on pull request `pr`, or undefined while another run that is alive has it. The lock of a run that was killed is taken over, since its process is gone. */
export function takeSendLock(root: string, pr: number): SendLock | undefined {
  const dir = folderOf(root);
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/pr-send-${pr}.lock`;
  const taken = takeLock(file, SEND_STALE_MS);
  if (!('release' in taken)) return undefined;
  return {
    renew: () => {
      const now = new Date();
      utimesSync(file, now, now);
    },
    release: taken.release,
  };
}

/** Reads the record, applies `change` and writes the result, all under the holds lock, so two commands never lose each other's drafts. `aside` names the file an unreadable record was moved to. */
export function updateWork(root: string, change: (work: PrWork) => PrWork): { aside?: string } {
  return withHoldsLock(
    folderOf(root),
    (dir) => {
      mkdirSync(dir, { recursive: true });
      const file = `${dir}/${FILE}`;
      const read = readFile(file);
      let aside: string | undefined;
      if (!read.whole) {
        aside = `${file}.unread-${Date.now()}-${process.pid}`;
        replace(file, aside);
      }
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        writeFileSync(tmp, formatWork(change(read.work)));
        replace(tmp, file);
      } finally {
        rmSync(tmp, { force: true });
      }
      return aside === undefined ? {} : { aside };
    },
    (message) => new UsageError(message),
  );
}
