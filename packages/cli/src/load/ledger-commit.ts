// Phase 22 D-04: write one mutation of a ticket's ledger and commit it ALONE, so a record every reader of a fresh clone needs (a slice's start) is in git and not only in the clone that wrote it. The commit is
// `git commit --only -- <ledger path>`: whatever else a person has staged or changed stays exactly as it was, and accord's commit carries no other path. The ledger is committed only when it was clean before the
// write (nothing of a person's in it); a ledger with a change already in it is written and left uncommitted, and the caller says so, because committing it would sweep that change in. A commit that fails (a hook
// refuses, nothing to commit) is never an error here: the line stays written and the result says `written`. The read, the mutation, the write and the commit run under the holds lock, so two accord commands in one
// clone never interleave on the ledger. A leaf module: the loader and the commands both import it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isDone, SAFE_ID } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { gitDirsOf } from './gitdir.js';
import { withHoldsLock } from './lock.js';

/** `committed`: the ledger was clean, the line is written and committed alone. `written`: the line is written and not committed (the ledger was busy, or the commit failed). `unchanged`: the mutation had nothing to write. `done-ticket`: nothing was written. */
export type LedgerWrite = 'committed' | 'written' | 'unchanged' | 'done-ticket';

const GIT_MS = 60_000;

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_MS });
}

/**
 * Apply `mutate` to the ledger of ticket `id` in the checkout at `root` (its text, or undefined when there is no ledger yet; it returns the new text, or undefined for nothing to write), write the result and commit
 * it alone with `subject` when the ledger was clean before. A done ticket (when `snapshot` says so) is never written: its ledger is immutable. Throws only when the write itself cannot be made (a link in the path, an
 * unwritable folder, no readable git folder); a failed commit never throws.
 */
export function writeLedgerLine(root: string, id: string, mutate: (text: string | undefined) => string | undefined, subject: string, snapshot?: RepoSnapshot): LedgerWrite {
  if (!SAFE_ID.test(id)) throw new Error('not a ticket id: ' + id);
  if (snapshot !== undefined && isDone(snapshot, id)) return 'done-ticket';
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new Error(`${root} has no readable .git folder`);
  const rel = `accord/tickets/${id}/ledger.md`;
  const file = `${root}/${rel}`;
  return withHoldsLock(dirs.commonDir + '/accord', () => {
    let clean: boolean;
    try {
      clean = git(root, ['status', '--porcelain', '--', rel]).trim() === '';
    } catch {
      clean = false;
    }
    const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    const next = mutate(before);
    if (next === undefined) return 'unchanged';
    assertNoLink(root, rel);
    mkdirSync(`${root}/accord/tickets/${id}`, { recursive: true });
    writeFileSync(file, next);
    if (!clean) return 'written';
    try {
      // a ledger that git does not track yet (the first line of a new ledger) is added by its own path first; `--only` then takes that one path and nothing else
      let tracked = true;
      try {
        git(root, ['ls-files', '--error-unmatch', '--', rel]);
      } catch {
        tracked = false;
      }
      if (!tracked) git(root, ['add', '--', rel]);
      git(root, ['commit', '-q', '--only', '-m', subject, '--', rel]);
      return 'committed';
    } catch {
      return 'written';
    }
  });
}
