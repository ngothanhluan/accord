// `accord pr request <id> --pr <n> --bot <name>` opens one round of a bot review loop on a ticket's pull request. Each request for Copilot's review is paid, so this is the one place that sends it: core's rules say
// whether a round may open and at which level, and the round is written into the work record before the request goes out, so that a run that dies in between counts one round too many and never one too few.
import { botName, levelFor, nextBotRound, postingOf, withLoop } from '@accord-dev/accord-core';
import type { LoopRound, PrLoop } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { ghFirstLine, ghRun } from '../load/gh.js';
import { requestBotReview } from '../load/gh-write.js';
import { loginOf, rows } from '../load/pr-feedback.js';
import { updateWork } from '../load/pr-work.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { configHere, originSlug, ticketBranches } from './pr-thread.js';
import { ID } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;

export interface RequestOptions {
  pr: string;
  bot: string;
}

const PULL_JQ = '{state: .state, merged: (.merged // false), head: .head.sha, author: (.user.login // ""), branch: .head.ref, from: (.head.repo.full_name // "")}';
const REVIEWS_JQ = '.[] | {id}';

/** What the rules and the checks need of the pull request. */
interface Pull {
  viewer: string;
  state: 'open' | 'closed' | 'merged';
  head: string;
  author: string;
  branch: string;
  from: string;
  /** The newest review id it has, 0 with none. */
  newest: number;
}

const text = (v: unknown): string => {
  if (typeof v !== 'string') throw new Error('gh printed an unexpected answer');
  return v;
};

function readPull(ctx: CommandContext, repo: string, n: number): Pull {
  const gh = (args: string[]): string => ghRun(ctx.root, args, ctx.env);
  const viewer = loginOf(gh(['api', 'user', '--jq', '.login']));
  const [pull] = rows(gh(['api', `repos/${repo}/pulls/${n}`, '--jq', PULL_JQ]));
  const reviews = rows(gh(['api', `repos/${repo}/pulls/${n}/reviews`, '--paginate', '--jq', REVIEWS_JQ]));
  return {
    viewer,
    state: pull.merged === true ? 'merged' : text(pull.state) === 'open' ? 'open' : 'closed',
    head: text(pull.head),
    author: text(pull.author),
    branch: text(pull.branch),
    from: text(pull.from),
    newest: reviews.reduce((most, r) => (typeof r.id === 'number' && r.id > most ? r.id : most), 0),
  };
}

/** Exit 0 once the round stands, 1 when none may open or GitHub refuses the request, 2 for a usage error and for a pull request that cannot be read. */
export function prRequest(ctx: CommandContext, id: string, options: RequestOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireLaneTicket(ctx, id);
  if (!PR_NUMBER.test(options.pr)) throw new UsageError('--pr takes a pull request number of one to nine digits');
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const repo = originSlug(ctx.root);
  if (repo === undefined) throw new UsageError('origin is no github.com repository, so there is no pull request to ask a review of');
  const n = Number(options.pr);
  const key = `${repo}#${n}`;
  const name = botName(options.bot);
  const { sliceOf } = ticketBranches(ctx, id);

  let pull: Pull;
  try {
    pull = readPull(ctx, repo, n);
  } catch (err) {
    say(`unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  }
  const posting = postingOf(configHere(ctx));

  let opened: { round: number; of: number; before: PrLoop | undefined; head: LoopRound } | undefined;
  let why = '';
  updateWork(ctx.root, (work) => {
    const before = work.pulls[key]?.loop;
    const next = nextBotRound(before, { bot: name, head: pull.head, cap: posting.botRounds, goOn: false });
    if (!next.ok) {
      why = next.why;
      return work;
    }
    const round: LoopRound = { head: pull.head, after: pull.newest, level: levelFor(next.round, posting) };
    opened = { round: next.round, of: next.of, before, head: round };
    return withLoop(work, key, id, new Date().toISOString(), { ...next.loop, rounds: [...next.loop.rounds, round] });
  });
  if (opened === undefined) {
    say(why);
    return 1;
  }
  const { before, head: round } = opened;

  try {
    requestBotReview(ctx.root, ctx.env, repo, n, round.level);
  } catch (err) {
    updateWork(ctx.root, (work) => withLoop(work, key, id, new Date().toISOString(), before));
    say(`refused: ${shown(ghFirstLine(err))}`);
    return 1;
  }
  say(`round ${opened.round} of ${opened.of}: asked ${name} for a review of ${round.head.slice(0, 12)} at level ${round.level}`);
  return 0;
}
