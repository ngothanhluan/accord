// `accord pr wait <id> --bot <name>` waits for one bot's review of the head of the open round of a review loop, and ends on the first of: findings, a clean review, a refusal, merged, closed, or the limit. It reads
// with REST only, so it also waits in a cloud session, and runs on the clock, the limit and the failed polls of the wait of pr-wait.ts. A failed check and a comment of a person end nothing: the accord check may
// be red until the loop ends, and people are answered after it. It writes nothing to GitHub. Of the review it prints a count and a level, never a word of its text, and it finishes the round in accord's record.
import { botName, botVerdict, countedLoop, shownLogin, whoOf, withLoop, workOf } from '@accord-dev/accord-core';
import type { BotVerdict, LoopRound, PrLoop } from '@accord-dev/accord-core';
import { currentBranch, UsageError } from '../load/fs.js';
import { forbidden, ghFirstLine, ghRun } from '../load/gh.js';
import { loginOf, readRound, readRoundPull } from '../load/pr-feedback.js';
import type { RoundPull } from '../load/pr-feedback.js';
import { keepLoop, ledgerLoop, ledgerLoops, readWork, remoteSession, updateWork } from '../load/pr-work.js';
import { shown } from '../load/script-trust.js';
import { sliceHomeOf } from '../load/slice-size.js';
import type { CommandContext } from '../run.js';
import { finalLine, limitOf, PR_WAIT_EVERY_MS, sleepSync, waitLoop } from './pr-wait.js';
import { originSlug } from './pr-thread.js';
import { branchOf, ID } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;

export interface BotWaitOptions {
  bot: string;
  pr?: string;
}

type Ended = { kind: 'merged' } | { kind: 'closed' } | Exclude<BotVerdict, { kind: 'pending' }>;

/** The last round of the loop when it is `bot`'s, the loop is open and no review has finished the round. */
function openRound(loop: PrLoop | undefined, bot: string): LoopRound | undefined {
  if (loop === undefined || loop.closed === true || botName(loop.bot) !== bot) return undefined;
  const last = loop.rounds.at(-1);
  return last === undefined || last.review !== undefined ? undefined : last;
}

/** The open rounds of `bot` on the pull requests of ticket `id`, lowest number first: those of this clone's record, and those the ledgers of the ticket's branches hold. */
function openRounds(ctx: CommandContext, id: string, repo: string, bot: string): { n: number; loop: PrLoop; round: LoopRound }[] {
  const claim = branchOf(ctx.snapshot, id);
  const slices = workOf(ctx.snapshot, id)?.plan?.slices ?? [];
  const branches = [claim, currentBranch(ctx.root) ?? claim, ...slices.flatMap((s) => (s.repo === undefined ? [sliceHomeOf(ctx.snapshot, id, s.n, claim)?.branch ?? claim] : []))];
  const loops = ledgerLoops(ctx.root, id, branches);
  const prefix = `${repo}#`.toLowerCase();
  for (const [key, pull] of Object.entries(readWork(ctx.root).work.pulls)) {
    if (pull.ticket !== id || pull.loop === undefined || !key.toLowerCase().startsWith(prefix)) continue;
    const n = Number(key.slice(prefix.length));
    loops.set(n, countedLoop(pull.loop, loops.get(n)) ?? pull.loop);
  }
  return [...loops]
    .flatMap(([n, loop]) => {
      const round = openRound(loop, bot);
      return round === undefined ? [] : [{ n, loop, round }];
    })
    .sort((a, b) => a.n - b.n);
}

/** The level the review ran at, with the level asked for where they differ. Only Copilot's review names one. */
function levelLine(asked: string | undefined, used: string | undefined): string {
  if (used === undefined) return 'level: not reported by the review';
  return `level: the review ran at ${used}${asked === undefined || asked === used ? '' : `, asked at ${asked}`}`;
}

/**
 * Writes the review that ended the round into the record, and into the ledger where a ledger holds the loop: an open copy there would otherwise stay. A loop that another command has changed meanwhile is left as it
 * stands. Prints what could not be kept, and the push a commit of the ledger needs.
 */
function finish(ctx: CommandContext, id: string, repo: string, n: number, branch: string, round: LoopRound, review: number, used: string | undefined): void {
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const key = `${repo}#${n}`;
  const kept = ledgerLoop(ctx.root, id, branch, n).loop;
  let next: PrLoop | undefined;
  const { aside } = updateWork(ctx.root, (work) => {
    const loop = countedLoop(work.pulls[key]?.loop, kept);
    const last = loop?.rounds.at(-1);
    if (loop === undefined || loop.closed === true || last === undefined || last.head !== round.head || last.after !== round.after || last.review !== undefined) return work;
    next = { ...loop, rounds: [...loop.rounds.slice(0, -1), { ...last, review, ...(used === undefined ? {} : { used }) }] };
    return withLoop(work, key, id, new Date().toISOString(), next);
  });
  if (aside !== undefined) say(`pr-wait: the record of this clone could not be read; it was moved to ${shown(aside)}`);
  if (next === undefined) return say('pr-wait: the loop changed while this waited, so the record is left as it is');
  const cloud = remoteSession(ctx.env);
  if (!cloud && kept === undefined) return;
  const done = keepLoop(ctx, id, branch, n, next);
  if ('why' in done) return say(`pr-wait: accord/tickets/${id}/ledger.md does not hold this round (${done.why})`);
  const push = `accord worktree push ${id} --branch`;
  if (done.wrote === 'uncommitted') say(`next: commit accord/tickets/${id}/ledger.md and push it${cloud ? ' before this session ends' : ''}: ${push}`);
  else if (done.wrote === 'committed') say(cloud ? `next: push this commit before this session ends: ${push}` : `next: push this commit (${push})`);
}

/**
 * Wait for the round that `--bot` has open on the ticket: on the pull request `--pr` names, else on the lowest open one with an open round. Exit 0 with one final line; exit 2 when no round is open, when `gh` cannot
 * be used, and for an argument that is none.
 */
export function prWaitBot(ctx: CommandContext, id: string, options: BotWaitOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  if (options.pr !== undefined && !PR_NUMBER.test(options.pr)) throw new UsageError('--pr takes a pull request number of one to nine digits');
  const bot = botName(options.bot);
  if (bot === '' || shownLogin(bot) !== bot) throw new UsageError('--bot takes the account name of a review bot');
  const repo = originSlug(ctx.root);
  if (repo === undefined) throw new UsageError('origin is no github.com repository, so there is no review to wait for');
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const gh = (args: string[]): string => ghRun(ctx.root, args, ctx.env);

  const rounds = openRounds(ctx, id, repo, bot).filter((r) => options.pr === undefined || r.n === Number(options.pr));
  if (rounds.length === 0) {
    const on = options.pr === undefined ? '' : ` #${options.pr}`;
    say(`pr-wait: no round of ${bot} is open on ${id}${on}; ask for one first: accord pr request ${id} --pr ${options.pr ?? '<n>'} --bot ${bot}`);
    return 2;
  }

  let viewer = '';
  let chosen = rounds[0];
  let pull: RoundPull;
  try {
    try {
      viewer = loginOf(gh(['api', 'user', '--jq', '.login']));
    } catch (err) {
      // a cloud session may be told no account, and then only the progress line counts the owner's own comments as a person's
      if (!forbidden(err) || !remoteSession(ctx.env)) throw err;
    }
    pull = readRoundPull(gh, repo, chosen.n);
    // the loop of a merged or closed pull request stays open until somebody closes it, so a later open one goes first
    for (const other of rounds.slice(1)) {
      if (pull.state === 'open') break;
      const next = readRoundPull(gh, repo, other.n);
      if (next.state === 'open') [chosen, pull] = [other, next];
    }
  } catch (err) {
    say(`pr-wait: unavailable: ${ghFirstLine(err)}`);
    return 2;
  }

  const { n, loop, round } = chosen;
  const k = loop.rounds.length;
  const limitMs = limitOf(ctx);
  say(`pr-wait: watching #${n} https://github.com/${repo}/pull/${n} for ${bot}, round ${k}, limit ${limitMs / 60_000} minutes`);

  let branch = pull.branch;
  /** The comments people had written at the first poll, and how many newer ones were said. */
  let seen: Set<string> | undefined;
  let told = 0;
  const poll = (): Ended | { kind: 'pending' } => {
    const now = readRoundPull(gh, repo, n);
    if (now.state !== 'open') return { kind: now.state };
    branch = now.branch;
    const read = readRound(gh, repo, n);
    const verdict = botVerdict({ reviews: read.reviews, comments: read.inline }, round, bot);
    const people = [
      ...read.reviews.filter((r) => typeof r.body === 'string' && r.body !== '').map((r) => [`review ${String(r.id)}`, r] as const),
      ...read.inline.map((r) => [`inline ${String(r.id)}`, r] as const),
      ...read.comments.map((r) => [`comment ${String(r.id)}`, r] as const),
    ].flatMap(([key, row]) => {
      const user = row.user as { login?: unknown; type?: unknown } | null;
      if (user === null || typeof user?.login !== 'string') return [];
      return whoOf({ login: user.login, bot: user.type === 'Bot', association: String(row.author_association) }, viewer) === 'person' ? [key] : [];
    });
    const before = (seen ??= new Set(people));
    const added = people.filter((key) => !before.has(key)).length;
    if (added > told) {
      told = added;
      say(`pr-wait: new comments from people: ${added}, which do not end this wait`);
    }
    return verdict;
  };

  const end = waitLoop<Ended | { kind: 'pending' }>({ poll, now: Date.now, sleep: sleepSync, everyMs: PR_WAIT_EVERY_MS, limitMs });
  if (end.kind === 'unreadable') {
    say(finalLine(end, n));
    return 2;
  }
  if (end.kind === 'limit') {
    say(`${finalLine(end, n)}: ${bot} did not answer`);
    return 0;
  }
  const v = end.verdict;
  if (v.kind === 'merged' || v.kind === 'closed') {
    say(finalLine({ kind: 'verdict', verdict: { kind: v.kind, number: n }, failed: end.failed }, n));
    return 0;
  }
  try {
    finish(ctx, id, repo, n, branch, round, v.review, v.used);
  } catch (err) {
    // the review is there whatever became of the record, so its word is still said
    say(`pr-wait: the round could not be written into the record (${shown(ghFirstLine(err))})`);
  }
  if (bot === 'copilot') say(levelLine(round.level, v.used));
  if (v.kind === 'failed') say(`pr-wait: bot-failed #${n} round ${k}: ${bot} says it could not review this pull request`);
  else if (v.kind === 'clean') say(`pr-wait: bot-clean #${n} round ${k}`);
  else say(`pr-wait: bot-review #${n} round ${k}: ${v.items.length} items`);
  return 0;
}
