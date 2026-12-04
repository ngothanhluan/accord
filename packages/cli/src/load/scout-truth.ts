// Phase 9 D-10, Rulings R9 to R11 and "scoring storage": a done ticket's truth and scout score read from git each time they are asked for; nothing is written. Core names the git argument lists (`ticketTruthArgs`) and judges
// their output; this file runs them with no shell, `--literal-pathspecs` and a 64 MiB buffer (T-09-11, T-09-12).
import { execFileSync } from 'node:child_process';
import { ownCommit, parseNameStatus, scoutScore, ticketTruth, ticketTruthArgs } from '@accord-dev/accord-core';
import type { NameStatus, ScoutScore } from '@accord-dev/accord-core';
import { gitFilesAt } from './fs.js';

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
}

const lines = (z: string): string[] => z.split('\0').filter((l) => l !== '');

export interface TicketTruth {
  truth: string[]; // modified and deleted files of the ticket's pull requests that the scout's tree held
  scoutCommit: string; // the commit that added the ticket's scout.md
  tracked: string[]; // every path the scout commit's first parent held
}

/**
 * R9, D-09: the files a done ticket's own first-parent commits on `ref` changed (those that add a file under `accord/tickets/<id>/`; a commit that only edits files there is left out), oldest first, kept where tracked just before the commit that added its `scout.md` (its own tree when it has no parent). Undefined when no commit on the ref touches the
 * ticket's folder, the ticket has no `scout.md` there, the id is not a ticket id or git cannot read the ref. A commit with no first parent, or one git cannot diff, is skipped and is not fatal.
 */
export function ticketTruthAt(root: string, ref: string, id: string): TicketTruth | undefined {
  let args: ReturnType<typeof ticketTruthArgs>;
  try {
    args = ticketTruthArgs(ref, id);
  } catch {
    return undefined;
  }
  let commits: string[];
  let scoutCommit: string;
  let tracked: string[];
  try {
    commits = lines(git(root, args.commits)).reverse();
    if (commits.length === 0) return undefined;
    scoutCommit = git(root, args.scoutAdd).trim();
    if (scoutCommit === '') return undefined;
    try {
      tracked = lines(git(root, args.trackedBefore(scoutCommit)));
    } catch {
      tracked = lines(git(root, args.tracked(scoutCommit))); // a scout commit with no parent
    }
  } catch {
    return undefined;
  }
  const changes: NameStatus[][] = [];
  for (const sha of commits) {
    try {
      const diff = parseNameStatus(git(root, args.diff(sha)));
      if (ownCommit(id, diff)) changes.push(diff); // D-09: a commit that only edits the folder's files is not the ticket's
    } catch {
      continue; // no first parent, or an unreadable commit: skipped
    }
  }
  return { truth: ticketTruth({ ticket: id, commits: changes, tracked }), scoutCommit, tracked };
}

/**
 * The score of a done ticket's saved scout report (read at `ref`) against its truth: `recall` over `## Files`, `recallReply` over the whole report, the missed paths with their kinds and the rows of other repositories left out.
 * `config` is the config text for `generated:` (the scout commit's own when not given) and `rendered` the paths `accord skills sync` writes. Undefined when the ticket has no commit on the ref, no saved `scout.md` or an empty truth.
 */
export function ticketScore(root: string, input: { ref: string; id: string; config?: string; rendered: readonly string[] }): (ScoutScore & { truth: string[] }) | undefined {
  const found = ticketTruthAt(root, input.ref, input.id);
  // review WR-06: an empty truth measures nothing (the re-score never scores a reply against an empty list), so such a ticket is not scored and never fills the window of 5
  if (found === undefined || found.truth.length === 0) return undefined;
  const report = gitFilesAt(root, input.ref, ['accord/tickets/' + input.id + '/scout.md'])['accord/tickets/' + input.id + '/scout.md'];
  if (report === undefined) return undefined;
  const config = input.config ?? gitFilesAt(root, found.scoutCommit, ['accord/config.yml'])['accord/config.yml'];
  const score = scoutScore({ report, truth: found.truth, tracked: found.tracked, ...(config === undefined ? {} : { config }), rendered: input.rendered });
  return { ...score, truth: found.truth };
}
