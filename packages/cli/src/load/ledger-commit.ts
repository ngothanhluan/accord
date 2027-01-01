// Write one mutation of a slice record and commit it ALONE, so a record every reader of a fresh clone needs (a slice's start) is in git and not only in the clone that wrote it. A record has one file per writing
// branch (`accord/tickets/<id>/slices/<key>.md`: `claim` for the claim branch, the slice number for a slice branch), so two branches that each record something never edit one file and a sync that merges them meets
// no conflict. The commit is `git commit --only -- <record file>`: whatever else a person has staged or changed stays exactly as it was, and accord's commit carries no other path.
// D-04a (owner, 2026-12-20): the record is committed only when nothing of a person's is in the ticket's ledger.md or in the record file; when either carries an uncommitted change the line is written into the
// record file and left uncommitted, and the caller says so, because committing it would sweep that change in (it then rides the slice's first commit). ledger.md is only read here, never written, staged or committed.
// A commit that finds git's index locked is tried again for a short time; one that still fails (a hook refuses, nothing to commit) is never an error here: the line stays written and the result says `written`. Nor is a holds lock that stays busy after the write: the line is left for the person's next commit. The read, the mutation and the write run under the holds lock, so
// two accord commands in one clone never interleave on the file; `git add` and `git commit`, and with them every team hook, run after the lock is released, so a slow hook never holds it. A leaf module: the loader and the commands both import it.
// The replies a cloud session holds go into ledger.md itself and are committed the same way, since another clone has to read them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDone, SAFE_ID, sliceRecordFile } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { gitDirsOf } from './gitdir.js';
import { withHoldsLock } from './lock.js';

/** `committed`: nothing of a person's was in the way, the line is written and committed alone. `written`: the line is written and not committed (a person's change was in the way, the holds lock was busy after the write, or the commit failed). `unchanged`: the mutation had nothing to write. `done-ticket`: nothing was written. */
export type LedgerWrite = 'committed' | 'written' | 'unchanged' | 'done-ticket';

const GIT_MS = 60_000;
/** How long a commit that finds git's index locked is tried again: as long as a busy holds lock is waited for. A call that ran longer than this before failing ran a hook, and is not made again. */
const INDEX_WAIT_MS = 2000;

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_MS });
}

/** The branch checked out at `root` (`HEAD` when detached), or '' when git cannot say. */
function headOf(root: string): string {
  try {
    return git(root, ['rev-parse', '--symbolic-full-name', 'HEAD']).trim();
  } catch {
    return '';
  }
}

/**
 * Apply `mutate` to the record file `key` of ticket `id` in the checkout at `root` (its text, or undefined when there is no file yet; it returns the new text, or undefined for nothing to write), write the result and
 * commit it alone with `subject` when neither the ledger nor the record file held a person's change before. `key` is `claim` or a slice number (`sliceRecordFile` refuses anything else); the caller passes the key of
 * the branch it runs on. A done ticket (when `snapshot` says so) is never written. Throws only when the write itself cannot be made (a link in the path, an unwritable folder, no readable git folder, a key that
 * names no record file). Once the line is on disk nothing throws: a failed commit, or a holds lock that cannot be taken for the second look, answers `written`.
 */
export function writeSliceRecord(root: string, id: string, key: string, mutate: (text: string | undefined) => string | undefined, subject: string, snapshot?: RepoSnapshot): LedgerWrite {
  if (!SAFE_ID.test(id)) throw new Error('not a ticket id: ' + id);
  if (snapshot !== undefined && isDone(snapshot, id)) return 'done-ticket';
  const rel = sliceRecordFile(id, key);
  return writeAlone(root, rel, [ledgerOf(id), rel], mutate, subject);
}

const ledgerOf = (id: string): string => `accord/tickets/${id}` + '/ledger.md';

/** As `writeSliceRecord`, for the ledger of ticket `id` itself. Whether a done ticket is still written is the caller's to decide. */
export function writeLedger(root: string, id: string, mutate: (text: string | undefined) => string | undefined, subject: string): Exclude<LedgerWrite, 'done-ticket'> {
  if (!SAFE_ID.test(id)) throw new Error('not a ticket id: ' + id);
  return writeAlone(root, ledgerOf(id), [ledgerOf(id)], mutate, subject);
}

/** Writes what `mutate` makes of `rel` and commits that file alone, unless one of `watched` held a change that is not committed. */
function writeAlone(root: string, rel: string, watched: string[], mutate: (text: string | undefined) => string | undefined, subject: string): Exclude<LedgerWrite, 'done-ticket'> {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new Error(`${root} has no readable .git folder`);
  const file = `${root}/${rel}`;
  const branch = headOf(root);
  let clean: boolean;
  try {
    // read-only and hook-free; it runs before the lock so the lock never spans a git call
    clean = git(root, ['status', '--porcelain', '--', ...watched]).trim() === '';
  } catch {
    clean = false;
  }
  // the lock covers the read, the mutation and the file write only: the commit below runs the team's hooks, which can take longer than the two seconds another accord command waits for the lock
  let wrote = '';
  const early = withHoldsLock(dirs.commonDir + '/accord', (): 'unchanged' | undefined => {
    const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    const next = mutate(before);
    if (next === undefined) return 'unchanged';
    assertNoLink(root, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
    wrote = next;
    return undefined;
  });
  if (early !== undefined) return early;
  if (!clean) return 'written';
  // any other git command in this checkout can hold index.lock for a moment (another accord run or an editor reading the status refreshes the index), so a commit that finds it locked is tried again, second look and all
  let stop: number | undefined;
  let started = 0;
  for (;;) {
    try {
      // a short second look under the lock: when another accord writer changed the record file after ours was written, its line is not ours to commit under this subject. A lock that cannot be taken for it ends in the catch
      if (withHoldsLock(dirs.commonDir + '/accord', () => (existsSync(file) ? readFileSync(file, 'utf8') : undefined)) !== wrote) return 'written';
      // a record file that git does not track yet (the first line of a new file) is added by its own path first; `--only` then takes that one path and nothing else
      let tracked = true;
      try {
        git(root, ['ls-files', '--error-unmatch', '--', rel]);
      } catch {
        tracked = false;
      }
      // the git command that held the index may have been a switch: the record is not committed on a branch the command did not start on
      if (stop !== undefined && headOf(root) !== branch) return 'written';
      started = Date.now();
      if (!tracked) git(root, ['add', '--', rel]);
      started = Date.now();
      git(root, ['commit', '-q', '--only', '-m', subject, '--', rel]);
      return 'committed';
    } catch (e) {
      const slow = Date.now() - started > INDEX_WAIT_MS;
      stop ??= Date.now() + INDEX_WAIT_MS;
      if (slow || !String((e as { stderr?: unknown }).stderr).includes('index.lock') || Date.now() > stop) return 'written';
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}
