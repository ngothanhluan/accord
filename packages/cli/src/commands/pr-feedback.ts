// `accord pr feedback <pr> --out <name>`: everything that stands on a pull request goes into one quoted file under the git-ignored report folder, and stdout holds counts, states and logins alone, so no text of a comment
// becomes a session's context. It needs no ticket, and reads only: nothing is written to GitHub.
import { feedbackFile, feedbackItems, pullRequestOf, unhandledItems } from '@accord-dev/accord-core';
import type { PrFeedback } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { ghRepoOf } from '../load/gh.js';
import { readFeedback } from '../load/pr-feedback.js';
import { originOf } from '../load/repos.js';
import { checkAgentFile, DIFF_FOLDER, writeAgentFile } from '../load/report.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;

/** The repository and number `<pr>` names: a number is of this repository's origin, a link of the repository it names; anything else is a usage error. */
function targetOf(root: string, pr: string): { repo: string; number: number } {
  const link = pullRequestOf(pr);
  if (link !== undefined) return { repo: `${link.owner}/${link.repo}`, number: link.n };
  if (!PR_NUMBER.test(pr)) throw new UsageError(`pr feedback takes a pull request number or its https://github.com/<owner>/<repo>/pull/<n> link, not ${shown(pr.slice(0, 100))}`);
  const origin = originOf(root);
  const repo = origin === undefined ? undefined : ghRepoOf(origin);
  if (repo === undefined) throw new UsageError("origin is no github.com repository, so a number names no pull request: give the pull request's link");
  return { repo, number: Number(pr) };
}

const counts = (feedback: PrFeedback): string => {
  const items = feedbackItems(feedback);
  const waiting = unhandledItems(items).length;
  return items.length === 0 ? 'items: none' : `items: ${waiting} unhandled, ${items.length - waiting} handled`;
};

export function prFeedback(ctx: CommandContext, pr: string, options: { out: string }): number {
  // what would refuse the file is found before anything is read
  checkAgentFile(ctx.root, DIFF_FOLDER, options.out);
  const { repo, number } = targetOf(ctx.root, pr);
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const read = readFeedback(ctx.root, ctx.env, repo, number);
  if ('failed' in read) {
    say(`pr feedback: not read (${shown(read.failed)})`);
    return 2;
  }
  const path = writeAgentFile(ctx.root, DIFF_FOLDER, options.out, feedbackFile(read.feedback));
  say(counts(read.feedback));
  say(`file: ${path}`);
  return 0;
}
