// The file of the work record, `accord/pr-work.json` in the repository's common git directory, beside the holds file: every worktree of the clone shares it and git never tracks it, so holding a reply costs no commit,
// push or CI run. A write happens under the holds lock and replaces the file whole. A file that cannot be read is moved aside, never written over, since it may hold a reply nobody has seen.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { emptyWork, formatWork, parseWork } from '@accord-dev/accord-core';
import type { PrWork } from '@accord-dev/accord-core';
import { UsageError } from './fs.js';
import { gitDirsOf } from './gitdir.js';
import { withHoldsLock } from './lock.js';

const FILE = 'pr-work.json';
/** Larger than anything the bounds of the record allow for a person's pull requests; a file over it is not read into memory. */
const MAX_BYTES = 32 * 1024 * 1024;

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
