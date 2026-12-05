// Phase 10.1.1 D-10 (amended), D-12, D-13, D-14 and the CONTEXT Rulings on "whoever posted it" and the empty fix diff: `accord review-rounds <reviews.json> --head <ref>` decides the round of
// a pull request review and the base of a closing round. The skill fetches the reviews with `gh api repos/<owner>/<repo>/pulls/<n>/reviews --paginate --slurp`; this command runs no network
// program (no gh, no curl, no fetch) and only reads that file and the clone's history. Review text comes from any account that may review, so it is data: every login, time and body line
// is printed through `shown`, and the count of marked reviews, not the round a marker claims, decides the round.
import { execFileSync } from 'node:child_process';
import { statSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatMarker, reviewRounds } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';

/** T-10.1.1-16: a reviews file larger than this is refused unread. */
const MAX_BYTES = 8 * 1024 * 1024;

/** The commit a ref names, as its full sha. A ref that starts with `-` is refused before any git call could read it as an option (as `accord diff-package` does). */
function commitOf(root: string, ref: string): string {
  if (ref.startsWith('-')) throw new UsageError('not a git ref: ' + shown(ref));
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    throw new UsageError('unknown ref: ' + shown(ref));
  }
}

/** Whether `base` is `head` or one of its ancestors. Any other answer, a commit this clone does not hold included, is no. */
function isAncestor(root: string, base: string, head: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', base, head], { cwd: root, stdio: ['ignore', 'ignore', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

/** The reviews value from the file: a regular file of at most 8 MiB holding JSON, else a UsageError (exit 2). */
function readReviews(cwd: string, file: string): unknown {
  const abs = resolve(cwd, file);
  const name = shown(file.replace(/\\/g, '/'));
  let text: string;
  try {
    const stat = statSync(abs);
    if (!stat.isFile()) throw new UsageError(`${name} is not a regular file`);
    if (stat.size > MAX_BYTES) throw new UsageError(`${name} is over 8 MiB (${stat.size} bytes); gh api output of one pull request's reviews is far smaller`);
    text = readFileSync(abs, 'utf8');
  } catch (err) {
    if (err instanceof UsageError) throw err;
    throw new UsageError(shown(`cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`.replace(/\\/g, '/')));
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as unknown;
  } catch (err) {
    throw new UsageError(`not JSON: ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function reviewRoundsCommand(ctx: CommandContext, file: string, cwd: string, options: { head: string; out?: string }): number {
  const headSha = commitOf(ctx.root, options.head);
  const reviews = readReviews(cwd, file);
  const result = reviewRounds(reviews);
  const say = (line: string): void => {
    ctx.stdout.write(line + '\n');
  };
  say(`round: ${result.next}`);
  for (const c of result.counted) {
    say(`counted: round ${c.round} by ${shown(c.login)} at ${shown(c.submittedAt)} on ${c.commitId} head ${c.head ?? 'none'}`);
  }
  for (const reason of result.skipped) say(`skipped: ${shown(reason)}`);
  if (result.next === 1 || result.base === undefined) {
    say("base: none (round 1: review from the pull request's base)");
  } else if (isAncestor(ctx.root, result.base, headSha)) {
    say(`base: ${result.base}`);
  }
  say(`marker: ${formatMarker(result.next, headSha)}`);
  return 0;
}
