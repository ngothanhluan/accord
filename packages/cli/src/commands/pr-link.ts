// `accord pr link <id> --slice <n> <PR>` points slice n of a ticket at the pull request that holds its commits: one `- slice <n> pr #<N>` line (with the repository's name after it for a slice built in another repository)
// under `## Slices` of the record file of the branch the command runs on (accord/tickets/<id>/slices/claim.md on the claim branch, slices/<k>.md on slice k's branch), committed alone, so every reader and CI finds the slice's pull request in git and not from a branch name. It reads the pull request with `gh pr view` and writes the line
// only when `prHoldsSlice` says the pull request's head holds the slice's commits; a pull request that does not is refused (exit 1) and one that cannot be checked is refused too (exit 2), each with nothing written.
// The link of a slice is the highest number among its lines in every record file of the ticket, so the command answers from the merged records: a number that already is the link is `already`, and a number lower than the
// recorded link is refused (exit 1) with the hand edit that frees the slice, never printed `linked` for a line that would not take effect.
// A person's uncommitted change in ledger.md or in that record file leaves the line written and uncommitted, with a note (D-04a, as for slice open). It never pushes, merges or edits the pull request (a printed next line says how to push the commit). The number is a validated integer and the repository a declared github.com one before either reaches `gh` or git.
import { isDone, prOf, recordSlicePr, renderSubject, sliceRecordFile, workOf } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { currentBranch, UsageError } from '../load/fs.js';
import { ghRepoOfDeclared } from '../load/gh.js';
import { refuseIgnoredAccord } from '../load/ignored.js';
import { writeSliceRecord } from '../load/ledger-commit.js';
import { prHead, sliceHolds } from '../load/slice-pr.js';
import { sliceHomeOf } from '../load/slice-size.js';
import { sliceNumber, sliceOfBranch } from '../load/slices.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { branchOf, ID } from './worktree.js';

/** A pull request as a person types it: `12` or `#12`, one to nine digits with no sign, point or leading zero. */
const PR_ARG = /^#?([1-9][0-9]{0,8})$/;

export interface PrLinkOptions {
  slice: string;
}

/**
 * Link a slice to its pull request. Exit 0 after `linked` and after `already` (the record already says that pull request); exit 1 `refused` when the pull request's head does not hold the slice's commits and when the slice is already linked to a higher-numbered pull request; exit 2 for a usage
 * error (a done ticket, a slice the plan does not list, a pull request argument that is no number, a checkout on no branch of the ticket) and for a pull request that cannot be read or checked.
 */
export function prLink(ctx: CommandContext, id: string, prArg: string, options: PrLinkOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireLaneTicket(ctx, id);
  if (isDone(ctx.snapshot, id)) throw new UsageError(`${id} is done, so its ledger is not written; nothing was linked`);
  const given = PR_ARG.exec(prArg);
  if (given === null) throw new UsageError(`not a pull request number: ${shown(prArg.slice(0, 40))} - give 12 or #12; nothing was linked`);
  const pr = Number(given[1]);
  const n = sliceNumber(options.slice);
  const planned = workOf(ctx.snapshot, id)?.plan?.slices ?? [];
  if (planned.length === 0) throw new UsageError(`${id}'s plan.md has no ## Slice section, so there is no slice to link; nothing was linked`);
  if (n === undefined || !planned.some((s) => s.n === n)) {
    throw new UsageError(`--slice ${shown(options.slice.slice(0, 40))} is not one of ${id}'s slices (${planned.map((s) => s.n).join(', ')}); nothing was linked`);
  }
  // The commit goes on the branch this checkout is on, so it must be one of the ticket's own and never the default branch.
  const claim = branchOf(ctx.snapshot, id);
  const here = currentBranch(ctx.root) ?? '';
  const mine = here === claim || (sliceOfBranch(here)?.id === id && planned.some((s) => s.n === sliceOfBranch(here)?.n));
  if (!mine) {
    throw new UsageError(`this checkout is on ${here === '' ? 'no branch' : shown(here)}, which is no branch of ${id}: run it in the ticket's checkout (accord worktree slice ${id} <k>, slice 1 being the claim branch ${shown(claim)}); nothing was linked`);
  }

  // the record file of the branch this checkout is on (`mine` above guarantees the claim branch or a slice branch of the ticket): the one path every check below and the writer use
  const key = here === claim ? 'claim' : String(sliceOfBranch(here)?.n);
  const rel = sliceRecordFile(id, key);
  // The line is committed with the ticket's records; a git-ignored accord/ would keep it from ever being read back.
  refuseIgnoredAccord(ctx.root, [rel], 'accord pr link');

  const home = sliceHomeOf(ctx.snapshot, id, n, claim);
  if (home === undefined) throw new UsageError(`${id}: slice ${n} names no branch this command passes to git; nothing was linked`);
  const repo = home.repo;
  let slug: string | undefined;
  if (repo !== undefined) {
    slug = ghRepoOfDeclared(ctx.snapshot.config, repo);
    if (slug === undefined) throw new UsageError(`${repo}: its remote is not a github.com repository, so its pull requests cannot be read with gh; nothing was linked`);
  }
  const say = (line: string): void => void ctx.stdout.write(line + '\n');

  const view = prHead(ctx.root, pr, slug, ctx.env);
  if ('error' in view) {
    say(`pr link: could not read #${pr}: ${shown(view.error)}; nothing was linked`);
    return 2;
  }
  const holds = sliceHolds(ctx.root, ctx.snapshot, id, n, view.head, repo, { pr, refresh: true });
  if (holds.verdict === 'not') {
    say(`pr link: refused: #${pr} does not hold slice ${n}'s commits: ${holds.why}; nothing was linked (open the pull request from slice ${n}'s branch, or give the number of the one that holds it)`);
    return 1;
  }
  if (holds.verdict === 'unknown') {
    say(`pr link: could not check that #${pr} holds slice ${n}'s commits: ${holds.why}; nothing was linked`);
    return 2;
  }

  // the link as every reader sees it: the highest number among the slice's lines in ledger.md and every record file (a line another branch wrote is read once it is merged)
  const records = workOf(ctx.snapshot, id)?.ledger?.slices;
  if (records !== undefined) {
    if (prOf(records, n, repo) === pr) {
      say(`linked: slice ${n} of ${id} is already #${pr}`);
      return 0;
    }
    const newer = (records.prs[repo === undefined ? String(n) : `${n} ${repo}`] ?? []).filter((m) => m > pr);
    if (newer.length > 0) {
      const lines = newer.map((m) => `- slice ${n} pr #${m}${repo === undefined ? '' : ' ' + repo}`);
      say(`pr link: refused: slice ${n} of ${id} is linked to #${newer[newer.length - 1]}, a newer pull request than #${pr}; nothing was linked (the highest number is the link: to point slice ${n} at #${pr}, delete each ${lines.join(' and ')} line under accord/tickets/${id}/ and commit that, then run this again)`);
      return 1;
    }
  }

  assertNoLink(ctx.root, rel);
  const result = writeSliceRecord(ctx.root, id, key, (t) => recordSlicePr(t, n, pr, repo), renderSubject(ctx.snapshot.config, 'slice_pr', id, `slice ${n} pr #${pr}`), ctx.snapshot);
  if (result === 'done-ticket') throw new UsageError(`${id} is done, so its ledger is not written; nothing was linked`);
  if (result === 'unchanged') {
    say(`linked: slice ${n} of ${id} is already #${pr}`);
    return 0;
  }
  say(`linked: slice ${n} of ${id} -> #${pr}`);
  if (result === 'written') say(`note: commit ${rel} with your next commit`);
  else say(`next: push this commit (accord worktree push ${id})`);
  return 0;
}
