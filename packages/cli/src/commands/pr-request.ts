// `accord pr request <id> --pr <n> --bot <name>` opens one round of a bot review loop on a ticket's pull request. Each request for Copilot's review is paid, so this is the one place that sends it: core's rules say
// whether a round may open, at which level, and what is sent when GitHub refuses the level, and the round is written into the work record before the request goes out, so that a run that dies in between counts one
// round too many and never one too few. For any other bot the push is the request, and the round is only written. A cloud session keeps the loop in the ticket's ledger too, since its machine is thrown away.
import { botName, countedLoop, FULL_SHA, levelFor, levelInstead, levelsIn, nextBotRound, postingOf, ranAtMax, REVIEW_LEVELS, sameRounds, shownLogin, withLoop } from '@accord-dev/accord-core';
import type { LoopRound, PrLoop, ReviewLevel } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { forbidden, ghFirstLine, ghRun } from '../load/gh.js';
import { requestBotReview } from '../load/gh-write.js';
import { loginOf, rows } from '../load/pr-feedback.js';
import { keepLoop, ledgerLoop, remoteSession, updateWork } from '../load/pr-work.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { configHere, originSlug, ticketBranches } from './pr-thread.js';
import { ID } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
const SHA = /^[0-9a-f]{7,64}$/;
const COPILOT = 'copilot';
const LOST = 'ask the owner: the record of rounds was damaged, so how many reviews this pull request was asked for is not known';

export interface RequestOptions {
  pr: string;
  bot: string;
  effort?: string;
  goOn?: boolean;
  head?: string;
}

const USER = 'user: (if .user == null then null else {login: .user.login, type: .user.type} end)';
const PULL_JQ = '{state: .state, merged: (.merged // false), head: .head.sha, author: (.user.login // ""), authorType: (.user.type // ""), branch: .head.ref, from: (.head.repo.full_name // ""), asked: [.requested_reviewers[]? | {login, type}]}';
const REVIEWS_JQ = `.[] | {id, effort: .copilot_code_review_effort, ${USER}}`;
const COMMENTS_JQ = `.[] | {${USER}}`;

/** An account the pull request shows, and whether GitHub calls it a bot. */
interface Account {
  login: string;
  bot: boolean;
}

/** What the rules and the checks need of the pull request. */
interface Pull {
  /** Empty in a cloud session that GitHub tells no account. */
  viewer: string;
  state: 'open' | 'closed' | 'merged';
  head: string;
  author: string;
  branch: string;
  from: string;
  /** The newest review id it has, 0 with none. */
  newest: number;
  /** One of its reviews says it ran at max. */
  maxReview: boolean;
  /** The bot asked for has reviewed it, or has a request pending. */
  botReviewed: boolean;
  accounts: Account[];
}

const text = (v: unknown): string => {
  if (typeof v !== 'string') throw new Error('gh printed an unexpected answer');
  return v;
};

function accountOf(v: unknown): Account[] {
  const user = typeof v === 'object' && v !== null ? (v as { login?: unknown; type?: unknown }) : {};
  return typeof user.login === 'string' && user.login !== '' ? [{ login: user.login, bot: user.type === 'Bot' }] : [];
}

/** Reads only. The comments are read for another bot than Copilot alone, whose name has to be told from a person's. */
function readPull(ctx: CommandContext, repo: string, n: number, name: string): Pull {
  const gh = (args: string[]): string => ghRun(ctx.root, args, ctx.env);
  const list = (path: string, jq: string): Record<string, unknown>[] => rows(gh(['api', `repos/${repo}/${path}`, '--paginate', '--jq', jq]));
  let viewer = '';
  try {
    viewer = loginOf(gh(['api', 'user', '--jq', '.login']));
  } catch (err) {
    // a cloud session may be told no account; anywhere else that is a failed read
    if (!forbidden(err) || !remoteSession(ctx.env)) throw err;
  }
  const [pull] = rows(gh(['api', `repos/${repo}/pulls/${n}`, '--jq', PULL_JQ]));
  if (pull === undefined) throw new Error('gh printed an unexpected answer');
  const head = text(pull.head);
  if (!FULL_SHA.test(head)) throw new Error('gh printed no head commit');
  const reviews = list(`pulls/${n}/reviews`, REVIEWS_JQ);
  const reviewers = reviews.flatMap((r) => accountOf(r.user));
  const asked = (Array.isArray(pull.asked) ? pull.asked : []).flatMap(accountOf);
  const comments = name === COPILOT ? [] : [...list(`pulls/${n}/comments`, COMMENTS_JQ), ...list(`issues/${n}/comments`, COMMENTS_JQ)].flatMap((c) => accountOf(c.user));
  const author = text(pull.author);
  return {
    viewer,
    state: pull.merged === true ? 'merged' : text(pull.state) === 'open' ? 'open' : 'closed',
    head,
    author,
    branch: text(pull.branch),
    from: text(pull.from),
    newest: reviews.reduce((most, r) => (typeof r.id === 'number' && r.id > most ? r.id : most), 0),
    maxReview: reviews.some((r) => typeof r.effort === 'string' && r.effort.toLowerCase() === 'max'),
    botReviewed: [...reviewers, ...asked].some((a) => a.bot && botName(a.login) === name),
    accounts: [...reviewers, ...asked, ...comments, ...accountOf({ login: author, type: pull.authorType }), ...accountOf({ login: viewer })],
  };
}

/** Why no round opens on this pull request whatever the record holds, or undefined. */
function against(pull: Pull, repo: string, n: number, id: string, name: string, sliceOf: (branch: string) => number | undefined, meant: string | undefined): string | undefined {
  if (pull.state !== 'open') return `pull request #${n} is ${pull.state}`;
  const here = pull.from.toLowerCase() === repo.toLowerCase();
  if (!here || sliceOf(pull.branch) === undefined) return `pull request #${n} is on ${shown(pull.branch.slice(0, 80))}${here ? '' : ' of another repository'}, which is no branch of ${id}`;
  // with no account named, the ticket's branch in this repository is what says the pull request is this session's
  if (pull.author === '' || (pull.viewer !== '' && pull.author.toLowerCase() !== pull.viewer.toLowerCase())) return `pull request #${n} is not yours: ${shownLogin(pull.author) || 'a deleted account'} opened it`;
  if (meant !== undefined && !pull.head.startsWith(meant)) return `${meant.slice(0, 12)} is not the head of #${n}, which GitHub holds at ${pull.head.slice(0, 12)}: push the commit first`;
  const named = pull.accounts.filter((a) => botName(a.login) === name);
  if (name !== COPILOT && named.length > 0 && !named.some((a) => a.bot)) return `${shownLogin(name)} is a person's account on this pull request, and a loop names a bot's`;
  return undefined;
}

/** What became of one request. `unknown` is everything that does not say GitHub took no request. */
type Answer = { kind: 'sent' } | { kind: 'pending' } | { kind: 'refused'; line: string; reason: string; listed: ReviewLevel[] } | { kind: 'unknown'; line: string };

function send(ctx: CommandContext, repo: string, n: number, level: ReviewLevel | undefined): Answer {
  try {
    requestBotReview(ctx.root, ctx.env, repo, n, level);
    return { kind: 'sent' };
  } catch (err) {
    const { stderr, stdout } = err as { stderr?: unknown; stdout?: unknown };
    // `gh api` prints the body of a refusal on stdout and its status on stderr
    let body: { message?: unknown; status?: unknown; failure_reason?: unknown } = {};
    try {
      const read: unknown = JSON.parse(String(stdout ?? ''));
      if (typeof read === 'object' && read !== null) body = read;
    } catch {
      // no body to read
    }
    const status = Number(/\(HTTP (\d{3})\)/.exec(String(stderr ?? ''))?.[1] ?? body.status);
    if (status === 409) return { kind: 'pending' };
    const line = shown(ghFirstLine(err));
    if (!((status >= 400 && status < 500) || status === 503)) return { kind: 'unknown', line };
    const reason = status === 422 && typeof body.failure_reason === 'string' ? body.failure_reason : '';
    return { kind: 'refused', line, reason, listed: levelsIn(typeof body.message === 'string' ? body.message : '') };
  }
}

/** The loop with its last round asked at `level`, or at none. */
function askedAt(loop: PrLoop, level: ReviewLevel | undefined): PrLoop {
  const last: LoopRound = { ...loop.rounds[loop.rounds.length - 1] };
  delete last.level;
  return { ...loop, rounds: [...loop.rounds.slice(0, -1), { ...last, ...(level === undefined ? {} : { level }) }] };
}

/** A round that was written, with what the sending needs. `before` is the loop it was added to, which takes its place again when the round is taken back. */
interface Opened {
  round: number;
  of: number;
  before: PrLoop | undefined;
  loop: PrLoop;
  earlierMax: boolean;
}

/** Exit 0 once a round stands, 1 when none may open or GitHub refuses the request, 2 for a usage error, for a pull request that cannot be read and for a request whose fate is not known. */
export function prRequest(ctx: CommandContext, id: string, options: RequestOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireLaneTicket(ctx, id);
  if (!PR_NUMBER.test(options.pr)) throw new UsageError('--pr takes a pull request number of one to nine digits');
  const name = botName(options.bot);
  const typed = options.effort as ReviewLevel | undefined;
  if (typed !== undefined && name !== COPILOT) throw new UsageError("--effort is a level of Copilot's review; another bot takes none");
  if (typed !== undefined && !REVIEW_LEVELS.includes(typed)) throw new UsageError('--effort takes lite, balanced or max');
  const meant = options.head?.toLowerCase();
  if (meant !== undefined && !SHA.test(meant)) throw new UsageError('--head takes a commit sha of 7 to 64 hex digits');
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const repo = originSlug(ctx.root);
  if (repo === undefined) throw new UsageError('origin is no github.com repository, so there is no pull request to ask a review of');
  const n = Number(options.pr);
  const key = `${repo}#${n}`;
  const ledger = `accord/tickets/${id}/ledger.md`;
  const { sliceOf } = ticketBranches(ctx, id);
  const cloud = remoteSession(ctx.env);

  let pull: Pull;
  try {
    pull = readPull(ctx, repo, n, name);
  } catch (err) {
    say(`unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  }
  const no = against(pull, repo, n, id, name, sliceOf, meant);
  if (no !== undefined) {
    say(`refused: ${no}`);
    return 1;
  }
  if (pull.viewer === '') say(`note: GitHub names no account here, so #${n} is taken as yours by its branch ${shown(pull.branch)}`);
  const posting = postingOf(configHere(ctx));

  // a loop the ledger holds is counted wherever the command runs, and kept up to date there
  const kept = ledgerLoop(ctx.root, id, pull.branch, n);
  const inLedger = cloud || kept.loop !== undefined;

  // read, decided and written under one lock, so that of two runs only one opens the round
  let opened: Opened | undefined;
  let refusal: { why: string; pending: boolean } = { why: LOST, pending: false };
  const { aside } = updateWork(ctx.root, (work) => {
    const here = work.pulls[key]?.loop;
    const before = countedLoop(here, kept.loop);
    // after damage a loop the ledger still holds may be an older one, so its count is not taken for the whole
    const uncounted = (work.lost === true && here === undefined) || (kept.broken && before === undefined);
    if (uncounted && pull.botReviewed && options.goOn !== true) return work;
    const next = nextBotRound(before, { bot: name, head: pull.head, cap: posting.botRounds, goOn: options.goOn === true });
    if (!next.ok) {
      refusal = { why: next.why, pending: next.pending === true };
      return work;
    }
    const round: LoopRound = { head: pull.head, after: pull.newest, ...(name === COPILOT ? { level: levelFor(next.round, posting, typed) } : {}) };
    const loop = { ...next.loop, rounds: [...next.loop.rounds, round] };
    opened = { round: next.round, of: next.of, before, loop, earlierMax: pull.maxReview || ranAtMax(here) || ranAtMax(kept.loop) };
    return withLoop(work, key, id, new Date().toISOString(), loop);
  });
  if (aside !== undefined) say(`note: the record of this clone could not be read; it was moved to ${shown(aside)}`);
  if (opened === undefined) {
    say(refusal.why);
    return refusal.pending ? 0 : 1;
  }
  const { round, of, before, earlierMax } = opened;
  let mine: PrLoop = opened.loop;

  let due: 'committed' | 'uncommitted' | undefined;
  /** Why the ledger does not hold `loop`, or undefined once it does. */
  const keep = (loop: PrLoop | undefined): string | undefined => {
    if (!inLedger) return undefined;
    const done = keepLoop(ctx, id, pull.branch, n, loop);
    if ('why' in done) return done.why;
    if (done.wrote === 'uncommitted') due = 'uncommitted';
    else if (done.wrote === 'committed') due ??= 'committed';
    return undefined;
  };
  /** Puts `to` in the place of the round this run wrote. False, and nothing changed, when another command has written the loop since: its rounds stand, which counts one too many at worst. */
  const record = (to: PrLoop | undefined): boolean => {
    let ours = false;
    updateWork(ctx.root, (work) => {
      ours = sameRounds(work.pulls[key]?.loop, mine);
      return ours ? withLoop(work, key, id, new Date().toISOString(), to) : work;
    });
    return ours;
  };
  const change = (to: PrLoop | undefined): void => {
    if (!record(to)) return;
    if (to !== undefined) mine = to;
    const why = keep(to);
    if (why !== undefined) say(`note: ${ledger} does not hold this change (${why})`);
  };
  const end = (code: number): number => {
    if (due !== undefined) {
      const until = cloud ? ' before this session ends' : '';
      const push = `accord worktree push ${id} --branch`;
      if (due === 'uncommitted') say(`next: commit ${ledger} and push it${until}: ${push}`);
      else say(cloud ? `next: push this commit${until}: ${push}` : `next: push this commit (${push})`);
    }
    return code;
  };

  const unkept = keep(mine);
  if (unkept !== undefined) {
    if (cloud) {
      record(before);
      say(`refused: the round cannot be kept in ${ledger} (${unkept}), so a later session would not count it; nothing was sent`);
      return 1;
    }
    say(`note: ${ledger} does not hold this round (${unkept})`);
  }

  const short = pull.head.slice(0, 12);
  if (name !== COPILOT) {
    say(`round ${round} of ${of}: waiting for ${name} after the push of ${short}`);
    if (!pull.accounts.some((a) => a.bot && botName(a.login) === name)) say(`note: ${name} has not been seen on this pull request, so it is not yet known to be a bot account`);
    return end(0);
  }

  let level = mine.rounds[mine.rounds.length - 1].level;
  let answer = send(ctx, repo, n, level);
  let replaced: string | undefined;
  if (answer.kind === 'refused') {
    // only a refusal of the level leads to a second request, and there is no third
    const instead = levelInstead({ reason: answer.reason, listed: answer.listed, earlierMax, replaced: false });
    if (instead.send) {
      replaced = `level: ${level} is not allowed here${instead.level === undefined ? ', asked without a level; the review says which one it used' : ` and an earlier review of this pull request ran at max, so asked at level ${instead.level}`}`;
      level = instead.level;
      change(askedAt(mine, level));
      answer = send(ctx, repo, n, level);
    } else if (instead.ask) {
      change(before);
      say(instead.why);
      return end(1);
    }
  }

  if (answer.kind === 'refused') {
    change(before);
    say(`refused: ${answer.line}`);
    return end(1);
  }
  if (answer.kind === 'pending') {
    // a round that was open already stands for the pending request; otherwise this one does, at a level nobody here knows
    const earlier = before !== undefined && before.closed !== true && before.rounds.length > 0 && before.rounds[before.rounds.length - 1].review === undefined;
    change(earlier ? before : askedAt(mine, undefined));
    say(`already requested: ${name} has a request pending on #${n}, and round ${earlier ? before.rounds.length : round} of ${of} stands`);
    return end(0);
  }
  if (answer.kind === 'unknown') {
    say(`unavailable: ${answer.line}`);
    say(`note: GitHub may have taken the request, so round ${round} of ${of} stays counted`);
    if (replaced !== undefined) say(replaced);
    return end(2);
  }
  say(`round ${round} of ${of}: asked ${name} for a review of ${short} ${level === undefined ? 'without a level' : `at level ${level}`}`);
  if (replaced !== undefined) say(replaced);
  return end(0);
}
