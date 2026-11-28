// Phase 10 D-13 (shrinking D-03), 10-ac-7r: which test a commit changed after the red-first task wrote it. The host fact `accord review-package` and `accord gate done` report by name; neither refuses for it.
// Git is read with literal pathspecs, NUL-separated and without signature output; a path comes from the plan's `files:` line only and never leaves the repository.
import { execFileSync } from 'node:child_process';
import { redFirstTasks, workOf } from '@accord-dev/accord-core';
import type { ChangedTestRow, RepoSnapshot } from '@accord-dev/accord-core';

/** A test id the red-first task `task` wrote into `file`, and the newest commit after the task's ledger line that changed that file. */
export type ChangedTest = ChangedTestRow;

const GIT = {
  encoding: 'utf8' as const,
  stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
};

const SHA = /^[0-9a-f]{7,64}$/;

/** A path of the plan's `files:` line that stays inside the repository: relative, no `..`, no backslash, no control character (scanned, not a regexp: no-control-regex). */
const inside = (path: string): boolean => path !== '' && !path.startsWith('/') && ![...path].some((c) => c === String.fromCharCode(92) || c.charCodeAt(0) < 32) && !path.split('/').includes('..');

/** True when `text` holds `@test:<id>` with the id ending there (not followed by another id character, so `a-one` is not found in `@test:a-one-two`). */
function holdsTag(text: string, id: string): boolean {
  const tag = '@test:' + id;
  for (let at = text.indexOf(tag); at >= 0; at = text.indexOf(tag, at + 1)) {
    if (!/[\w#.:/-]/.test(text.charAt(at + tag.length))) return true;
  }
  return false;
}

/**
 * For a ticket claimed at or after RED_FIRST_FROM, each red-first task (`redFirstTasks`) that the ledger records done: the files of its `files:` line (this repository's, new ones too) that hold one of its mapped test ids as `@test:<id>` at the
 * commit the ledger names, and the newest commit after that one that changed the file. One row per id per file, in task, mapped-id and `files:` order; none for a task not yet done, for a done commit that is not an ancestor of HEAD, and for any git
 * failure (a report must never stop the command that prints it). `claimed` is the snapshot `withClaimPins` returned, so the cut-off is read from the claim.
 */
export function redTestsChanged(root: string, claimed: RepoSnapshot, id: string): ChangedTest[] {
  const done = workOf(claimed, id)?.ledger?.done ?? {};
  const rows: ChangedTest[] = [];
  const git = (args: string[]): string => execFileSync('git', ['-c', 'log.showSignature=false', ...args], { cwd: root, ...GIT });
  for (const { task } of redFirstTasks(claimed, id)) {
    const sha = (done[String(task.n)] ?? '').toLowerCase();
    if (!SHA.test(sha)) continue;
    try {
      git(['merge-base', '--is-ancestor', sha, 'HEAD']);
    } catch {
      continue;
    }
    const files = [...new Set([...task.files, ...task.newFiles])].filter(inside);
    const ids = [...new Set(task.maps.map((m) => m.test))];
    const found = new Map<string, string[]>();
    for (const file of files) {
      let text: string;
      try {
        text = git(['cat-file', 'blob', `${sha}:${file}`]);
      } catch {
        continue;
      }
      for (const test of ids) if (holdsTag(text, test)) found.set(file, [...(found.get(file) ?? []), test]);
    }
    const newest = new Map<string, string | undefined>();
    for (const file of found.keys()) {
      try {
        newest.set(file, git(['log', '--no-show-signature', '--no-renames', '-z', '--format=%h', `${sha}..HEAD`, '--', ':(literal)' + file]).split('\0').find((c) => c !== ''));
      } catch {
        newest.set(file, undefined);
      }
    }
    for (const test of ids) {
      for (const file of files) {
        const commit = newest.get(file);
        if (commit !== undefined && found.get(file)?.includes(test) === true) rows.push({ id: test, file, task: task.n, commit });
      }
    }
  }
  return rows;
}
