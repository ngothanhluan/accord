// `accord pr feedback <pr> --out <name>`: everything that stands on a pull request goes into one quoted file under the git-ignored report folder, and stdout holds counts, states and logins alone, so no text of a comment
// becomes a session's context. It needs no ticket, and reads only: nothing is written to GitHub. With `--unasked`, for a run nobody typed, the file holds no text of an account that may not drive one.
import { approvalsOf, awaiting, feedbackFile, feedbackItems, leftOutOf, mayDrive, pullRequestOf } from '@accord-dev/accord-core';
import type { Allows, PrFeedback, Reviewer } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { ghRepoOf } from '../load/gh.js';
import { readFeedback } from '../load/pr-feedback.js';
import { heldOf, ledgerDismissed } from '../load/pr-work.js';
import { originOf } from '../load/repos.js';
import { checkAgentFile, DIFF_FOLDER, writeAgentFile } from '../load/report.js';
import { shown } from '../load/script-trust.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';
import { originSlug } from './pr-thread.js';
import { branchOf } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;

/** The repository and number `<pr>` names: a number is of this repository's origin, a link of the repository it names; anything else is a usage error. */
export function targetOf(root: string, pr: string, command: string): { repo: string; number: number } {
  const link = pullRequestOf(pr);
  if (link !== undefined) return { repo: `${link.owner}/${link.repo}`, number: link.n };
  if (!PR_NUMBER.test(pr)) throw new UsageError(`${command} takes a pull request number or its https://github.com/<owner>/<repo>/pull/<n> link, not ${shown(pr.slice(0, 100))}`);
  const origin = originOf(root);
  const repo = origin === undefined ? undefined : ghRepoOf(origin);
  if (repo === undefined) throw new UsageError("origin is no github.com repository, so a number names no pull request: give the pull request's link");
  return { repo, number: Number(pr) };
}

// a decision of somebody outside the repository is said as theirs, so that it is not read as an approval that counts
const named = (r: Reviewer): string => (r.login === '' ? '(deleted account)' : r.login) + (r.who === 'outsider' ? ' (outside the repository)' : '');

// what the account `gh` acts as wrote is the person's own, and stays as the answers a judge reads beside the items
const unasked: Allows = (who) => who === 'self' || mayDrive({ who, loopBot: false, typed: false });

/** The lines about the pull request: counts, states, logins as they may be printed and the head's short sha, never a word of a comment or review. The item counts are those of the file. */
function lines(feedback: PrFeedback, allows: Allows | undefined, noGraphql: boolean, dismissed: readonly string[] | undefined): string[] {
  const { repo, number, state, head, threads } = feedback;
  const { approved, changes } = approvalsOf(feedback);
  const decided = [
    ...(approved.length === 0 ? [] : [`approved by ${approved.map(named).join(', ')}`]),
    ...(changes.length === 0 ? [] : [`changes requested by ${changes.map(named).join(', ')}`]),
  ];
  const all = feedbackItems(feedback);
  const items = allows === undefined ? all : all.filter((i) => allows(i.who));
  const leftOut = allows === undefined ? [] : leftOutOf(feedback, allows).items;
  // judged over every item, since a comment left out of the file can still be the one that answers
  const waiting = awaiting(all, dismissed).filter((i) => items.includes(i)).length;
  const resolved = threads.filter((t) => t.isResolved).length;
  const outdated = threads.filter((t) => !t.isResolved && t.isOutdated).length;
  // a thread with no state is neither open nor resolved
  const unknown = threads.filter((t) => t.id === undefined).length;
  return [
    `pull request: ${repo}#${number}, ${state}, head ${head.slice(0, 12)}`,
    `reviews: ${decided.length === 0 ? 'no approval and no request for changes' : decided.join('; ')}`,
    items.length === 0 ? 'items: none' : `items: ${waiting} unhandled, ${items.length - waiting} handled`,
    ...(leftOut.length === 0 ? [] : [`not for this run: ${leftOut.join(', ')}`]),
    threads.length === 0
      ? 'threads: none'
      : noGraphql
        ? 'threads: states not readable here'
        : `threads: ${threads.length - resolved - outdated - unknown} open, ${resolved} resolved, ${outdated} outdated${unknown === 0 ? '' : `, ${unknown} unknown`}`,
  ];
}

/** What a ledger holds as rejected: on the pull request's branch, and on the claim branch of the ticket whose slice branch it is, which keeps what is of another repository. */
function dismissedInLedgers(ctx: CommandContext, repo: string, number: number, head: string): string[] {
  const id = sliceOfBranch(head)?.id;
  const claim = id !== undefined && Object.hasOwn(ctx.snapshot.tickets, id) ? [branchOf(ctx.snapshot, id)] : [];
  const here = originSlug(ctx.root)?.toLowerCase() === repo.toLowerCase();
  return ledgerDismissed(ctx.root, [head, ...claim], number, here ? undefined : repo);
}

export function prFeedback(ctx: CommandContext, pr: string, options: { out: string; unasked?: boolean }): number {
  // what would refuse the file is found before anything is read
  checkAgentFile(ctx.root, DIFF_FOLDER, options.out);
  const { repo, number } = targetOf(ctx.root, pr, 'pr feedback');
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const read = readFeedback(ctx.root, ctx.env, repo, number);
  if ('failed' in read) {
    say(`pr feedback: not read (${shown(read.failed)})`);
    return 2;
  }
  const allows = options.unasked === true ? unasked : undefined;
  // an item whose draft the owner rejected stands as handled, so that no later run drafts it again
  const dismissed = [...(heldOf(ctx.root).get(`${repo}#${number}`.toLowerCase())?.dismissed ?? []), ...dismissedInLedgers(ctx, repo, number, read.pull.branch)];
  const path = writeAgentFile(ctx.root, DIFF_FOLDER, options.out, feedbackFile(read.feedback, allows, dismissed));
  for (const line of lines(read.feedback, allows, read.noGraphql === true, dismissed)) say(line);
  say(`file: ${path}`);
  return 0;
}
