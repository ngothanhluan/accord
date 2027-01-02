// `accord pr review <pr>` posts a review of a pull request accord did not build, or holds it. It counts the judges' answers itself from the file that holds their replies, reads what stands on the pull request, reads the
// head right before the send and asks core's reviewRule with those facts; beside the rule it checks only the form of the body and whether the review stands already. A held review is not kept: its two files are the
// session's. The review is a comment on the judged commit and nothing else.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { feedbackItems, FULL_SHA, parseMarker, postable, postingOf, pullRequestOf, repositoryOf, reviewRule, uncountedState } from '@accord-dev/accord-core';
import type { AccordConfig, FeedbackReview, ReviewFacts, ReviewFinding } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { ghFirstLine, ghRepoOfDeclared, ghRun } from '../load/gh.js';
import { postReview } from '../load/gh-write.js';
import { readFeedback, readReviews } from '../load/pr-feedback.js';
import { takeSendLock } from '../load/pr-work.js';
import { originUrl } from '../load/product.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { quote } from './brief.js';
import { targetOf } from './pr-feedback.js';
import { attributedText, tidy } from './pr-reply.js';
import { configHere } from './pr-thread.js';

const NUMBERS = /^[1-9][0-9]{0,3}(,[1-9][0-9]{0,3})*$/;

export interface ReviewOptions {
  head: string;
  body: string;
  verdicts: string;
  ownerYes?: boolean;
  with?: string;
}

/** Whose repository the pull request is in: this one by origin, one the default branch's config declares, or any other. */
function repositoryKind(ctx: CommandContext, config: AccordConfig | undefined, repo: string, n: number): ReviewFacts['repository'] {
  if (repositoryOf(pullRequestOf(`https://github.com/${repo}/pull/${n}`), originUrl(ctx.root)).kind === 'this') return 'this';
  const declared = Object.keys(config?.repos ?? {}).some((name) => ghRepoOfDeclared(config, name)?.toLowerCase() === repo.toLowerCase());
  return declared ? 'declared' : 'other';
}

/**
 * The reviews that stand on the pull request, and what a finding that no judge compared is: new when the pull request holds no feedback at all, and otherwise something the rule holds. Where the whole feedback cannot be
 * read, the reviews alone are, so that a review already posted is still seen.
 */
function standing(ctx: CommandContext, repo: string, n: number): { reviews: FeedbackReview[]; uncompared?: 'not compared' | 'not read' } | { failed: string } {
  const read = readFeedback(ctx.root, ctx.env, repo, n);
  if (!('failed' in read)) return { reviews: read.feedback.reviews, ...(feedbackItems(read.feedback).length === 0 ? {} : { uncompared: 'not compared' }) };
  const alone = readReviews(ctx.root, ctx.env, repo, n);
  return 'failed' in alone ? alone : { reviews: alone.reviews, uncompared: 'not read' };
}

/** The head of the pull request as GitHub holds it now. */
function headNow(ctx: CommandContext, repo: string, n: number): string {
  const head = ghRun(ctx.root, ['api', `repos/${repo}/pulls/${n}`, '--jq', '.head.sha'], ctx.env).trim();
  if (!FULL_SHA.test(head)) throw new Error('gh printed an unexpected answer');
  return head;
}

function textOf(ctx: CommandContext, cwd: string | undefined, option: string, file: string): string {
  try {
    return readFileSync(resolve(cwd ?? ctx.root, file), 'utf8');
  } catch {
    throw new UsageError(`${option} ${shown(file)} cannot be read`);
  }
}

/**
 * Exit 0 after `posted`, `held` or `already posted`; exit 1 with `refused` when the review must not go out as it is; exit 2 for a usage error and for a `gh` that cannot answer (`unavailable`). A run that ends in exit 2
 * after the send can have posted it: the next run finds it by its marker line.
 */
export function prReview(ctx: CommandContext, pr: string, options: ReviewOptions, cwd?: string): number {
  const { repo, number: n } = targetOf(ctx.root, pr, 'pr review');
  if (!FULL_SHA.test(options.head)) throw new UsageError('--head takes the full sha of the commit the findings were judged on');
  const ownerYes = options.ownerYes === true;
  if (options.with !== undefined && (!ownerYes || !NUMBERS.test(options.with))) throw new UsageError('--with goes with --owner-yes and takes finding numbers, as in 2,5');
  const body = textOf(ctx, cwd, '--body', options.body);
  const verdicts = textOf(ctx, cwd, '--verdicts', options.verdicts);
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const form = postable(body, verdicts, options.head);
  if ('problem' in form) {
    say(`refused: ${form.problem}`);
    return 1;
  }
  // one run at a time sends on a pull request, so that two of them never post one review twice
  const lock = takeSendLock(ctx.root, n);
  if (lock === undefined) {
    say(`unavailable: another run is sending on #${n}; this one posted nothing, so run it again when that one has ended`);
    return 2;
  }
  try {
    const stands = standing(ctx, repo, n);
    if ('failed' in stands) {
      say(`unavailable: ${shown(stands.failed)}`);
      return 2;
    }
    const link = `https://github.com/${repo}/pull/${n}`;
    const twin = stands.reviews.find((r) => {
      const marker = r.note.who === 'self' ? parseMarker(r.note.body) : undefined;
      return marker !== undefined && marker.round === form.round && marker.head === options.head;
    });
    if (twin !== undefined) {
      say(`already posted: ${link}#pullrequestreview-${twin.note.id}`);
      return 0;
    }
    const marked = stands.reviews.filter((r) => uncountedState({ state: r.state }) === undefined && parseMarker(r.note.body) !== undefined).length;
    const findings = form.findings.map((f): ReviewFinding => (f.dup === undefined && stands.uncompared !== undefined ? { ...f, dup: stands.uncompared } : f));
    const config = configHere(ctx);
    const posting = postingOf(config);
    const repository = repositoryKind(ctx, config, repo, n);
    const rule = reviewRule({
      level: posting.post,
      attribution: posting.attribution,
      repository,
      findings,
      // the round of the marker, and never less than what stands on the pull request says
      asks: Math.max(form.round, marked + 1) >= 3,
      stray: form.stray,
      judgedHead: options.head,
      // read last: nothing stands between this answer and the send
      head: headNow(ctx, repo, n),
      ownerYes,
      named: options.with === undefined ? [] : options.with.split(',').map(Number),
    });
    if (!rule.ok) {
      say(`${rule.hold ? 'held' : 'refused'}: ${rule.why}`);
      if (rule.hold && !ownerYes) {
        say(`after the yes: accord pr review ${quote(pr)} --head ${options.head} --body ${quote(options.body)} --verdicts ${quote(options.verdicts)} --owner-yes (and --with <n,...> for each finding not confirmed or not new that the owner names)`);
      }
      return rule.hold ? 0 : 1;
    }
    const id = postReview(ctx.root, ctx.env, repo, n, options.head, (rule.attributed ? attributedText(body) : tidy(body)) + '\n');
    say(`posted: ${id === undefined ? link : `${link}#pullrequestreview-${id}`}`);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) throw err;
    say(`unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  } finally {
    lock.release();
  }
}
