// `accord pr loop <id> --pr <n>` says where the loop of a bot's reviews on a ticket's pull request stands and what it did: each round with the level asked and the level its review names, what was fixed, declined,
// left open, and the comments of people that wait. `--close` ends the loop, so that the next request starts a new one with its own yes. It reads GitHub and writes nothing to it. stdout holds links, states and
// accord's words, the reasons of declined items among them; a word a bot wrote goes into the `--out` file alone.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { awaiting, botName, botVerdict, countedLoop, feedbackFile, feedbackItems, itemKey, loopEnd, mayDrive, plainLine, postingOf, roundFeedback, threadAnswers, undismissed, withLoop } from '@accord-dev/accord-core';
import type { BotVerdict, LoopEnd, LoopRound, PrFeedback, PrLoop } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { ghFirstLine, ghRun } from '../load/gh.js';
import { runGitSync } from '../load/git-spawn.js';
import { readFeedback, readRound } from '../load/pr-feedback.js';
import { keepLoop, ledgerHeld, loopOn, mergeDrafts, readWork, remoteSession, updateWork } from '../load/pr-work.js';
import { checkAgentFile, DIFF_FOLDER, writeAgentFile } from '../load/report.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { configHere, originSlug, placedIn, ticketBranches } from './pr-thread.js';
import { ID } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;

export interface LoopOptions {
  pr: string;
  out?: string;
  close?: boolean;
}

const ledgerPath = (id: string): string => `accord/tickets/${id}/ledger.md`;

/** Whether the code at `head` differs from the code at `from`. The ledger records a reply and is no code; a commit this clone does not hold counts as a change, since nothing shows there is none. */
function movedSince(root: string, from: string, head: string, ledger: string): boolean {
  if (from === head) return false;
  try {
    return runGitSync(['diff', '--no-renames', '--name-only', '-z', from, head, '--'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').some((path) => path !== '' && path !== ledger);
  } catch {
    return true;
  }
}

/** What the review of each finished round gave, by the same rule `accord pr wait --bot` ends a round with; undefined for an open round. */
function verdicts(rows: ReturnType<typeof readRound>, loop: PrLoop): (BotVerdict | undefined)[] {
  return loop.rounds.map((round) => (round.review === undefined ? undefined : botVerdict({ reviews: rows.reviews, comments: rows.inline }, round, botName(loop.bot))));
}

const refsOf = (verdict: BotVerdict | undefined): string[] => (verdict?.kind === 'items' ? verdict.items.map((i) => (i.comment === undefined ? `pullrequestreview-${i.review}` : `discussion_r${i.comment}`)) : []);

const roundLine = (loop: PrLoop, round: LoopRound, k: number): string => {
  const at = `round ${k + 1}: head ${round.head.slice(0, 12)}`;
  // only Copilot's review has levels
  if (botName(loop.bot) !== 'copilot') return round.review === undefined ? `${at}, no review yet` : at;
  const asked = round.level === undefined ? 'asked without a level' : `asked at ${round.level}`;
  if (round.review === undefined) return `${at}, ${asked}, no review yet`;
  return `${at}, ${asked}, the review ${round.used === undefined ? 'names no level' : `ran at ${shown(round.used)}`}`;
};

/** The part of the read that the rounds of the loop are about. */
function ofRounds(feedback: PrFeedback, loop: PrLoop): PrFeedback {
  const parts = loop.rounds.map((round) => roundFeedback(feedback, round, loop.bot));
  const threads = new Set(parts.flatMap((p) => p.threads));
  const reviews = new Set(parts.flatMap((p) => p.reviews));
  return { ...feedback, threads: feedback.threads.filter((t) => threads.has(t)), reviews: feedback.reviews.filter((r) => reviews.has(r)), comments: [] };
}

/** The held replies of the pull request that no rejection covers, and the keys of every rejected item. */
function heldReplies(ctx: CommandContext, id: string, key: string, branch: string, n: number): { drafts: { keys: string[] }[]; dismissed: string[] } {
  const record = readWork(ctx.root).work.pulls[key];
  const ledger = ledgerHeld(ctx.root, id, [branch], n);
  const dismissed = [...(record?.dismissed ?? []), ...ledger.dismissed];
  return { drafts: undismissed(mergeDrafts(record?.ticket === id ? record.held : [], ledger.drafts), dismissed), dismissed };
}

/** Writes the loop as closed where it is counted from. Exit 1 when a ledger holds it open and cannot be written, since the open copy would go on being counted. */
function close(ctx: CommandContext, id: string, key: string, branch: string, n: number, loop: PrLoop, kept: PrLoop | undefined): number {
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const cloud = remoteSession(ctx.env);
  let wrote: 'committed' | 'uncommitted' | 'nothing' = 'nothing';
  if (cloud || kept !== undefined) {
    const done = keepLoop(ctx, id, branch, n, { ...loop, closed: true });
    if (!('why' in done)) wrote = done.wrote;
    else if (kept !== undefined) {
      say(`not closed: ${ledgerPath(id)} still holds the loop as open (${done.why})`);
      return 1;
    } else say(`note: ${ledgerPath(id)} does not hold the closed loop (${done.why})`);
  }
  const { aside } = updateWork(ctx.root, (work) => {
    const pull = work.pulls[key];
    const now = countedLoop(pull?.ticket === id ? pull.loop : undefined, loop) ?? loop;
    return withLoop(work, key, id, new Date().toISOString(), { ...now, closed: true });
  });
  if (aside !== undefined) say(`note: the record of this clone could not be read; it was moved to ${shown(aside)}`);
  const k = loop.rounds.length;
  say(`closed: the loop with ${loop.bot} on #${n} after round ${k}; the next request starts at round 1 and asks for its own yes`);
  const push = `accord worktree push ${id} --branch`;
  const before = cloud ? ' before this session ends' : '';
  if (wrote === 'uncommitted') say(`next: commit ${ledgerPath(id)} and push it${before}: ${push}`);
  else if (wrote === 'committed') say(cloud ? `next: push this commit${before}: ${push}` : `next: push this commit (${push})`);
  return 0;
}

/** Exit 0 with the report, and with `--close` once the loop is closed; exit 1 where it could not be closed; exit 2 for a usage error and for a read that failed (`unavailable`). */
export function prLoop(ctx: CommandContext, id: string, options: LoopOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireLaneTicket(ctx, id);
  if (!PR_NUMBER.test(options.pr)) throw new UsageError('--pr takes a pull request number of one to nine digits');
  if (options.out !== undefined) checkAgentFile(ctx.root, DIFF_FOLDER, options.out);
  const repo = originSlug(ctx.root);
  if (repo === undefined) throw new UsageError('origin is no github.com repository, so there is no loop to report');
  const n = Number(options.pr);
  const key = `${repo}#${n}`;
  const link = `https://github.com/${repo}/pull/${n}`;
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const { sliceOf } = ticketBranches(ctx, id);

  const read = readFeedback(ctx.root, ctx.env, repo, n);
  if ('failed' in read) {
    say(`unavailable: ${shown(read.failed)}`);
    return 2;
  }
  const { branch, from } = read.pull;
  const here = from.toLowerCase() === repo.toLowerCase();
  if (!here || sliceOf(branch) === undefined) throw new UsageError(`pull request #${n} is on ${shown(branch.slice(0, 80))}${here ? '' : ' of another repository'}, which is no branch of ${id}`);

  const { loop, kept } = loopOn(ctx.root, id, key, branch, n);
  if (loop === undefined || loop.rounds.length === 0) {
    say(`loop: #${n} not started, next: accord pr request ${id} --pr ${n} --bot <name>`);
    if (options.close === true) say(`no loop on #${n}, nothing to close`);
    return 0;
  }

  let given: (BotVerdict | undefined)[];
  try {
    given = verdicts(readRound((args) => ghRun(ctx.root, args, ctx.env), repo, n), loop);
  } catch (err) {
    say(`unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  }

  const items = [...new Set(given.flatMap(refsOf))];
  const ledger = join(ctx.root, 'accord', 'tickets', id, 'ledger.md');
  const answers = existsSync(ledger) ? threadAnswers(readFileSync(ledger, 'utf8')).answers : [];
  const fixes = new Map(answers.filter((a) => a.pr === n && placedIn(ctx, id, a.branch) === undefined).map((a) => [a.ref, a.sha]));
  const refOfKey = (k: string): string => itemKey(k)?.ref ?? k;
  const declined = (loop.declined ?? []).filter((d) => !fixes.has(refOfKey(d.key)));
  const silent = (loop.noPoint ?? []).map(refOfKey).filter((ref) => !fixes.has(ref));
  const answered = new Set([...fixes.keys(), ...declined.map((d) => refOfKey(d.key)), ...silent]);

  const held = heldReplies(ctx, id, key, branch, n);
  const waiting = awaiting(feedbackItems(read.feedback), held.dismissed);
  const people = waiting.filter((i) => i.who === 'person' || i.who === 'outsider');

  const k = loop.rounds.length;
  const last = loop.rounds[k - 1];
  const cap = postingOf(configHere(ctx)).botRounds;
  const end: LoopEnd | 'closed' =
    loop.closed === true
      ? 'closed'
      : loopEnd({ loop, verdict: given[k - 1]?.kind, items: refsOf(given[k - 1]), fixed: new Set(fixes.keys()), moved: movedSince(ctx.root, last.head, read.feedback.head, ledgerPath(id)), cap });

  const request = `accord pr request ${id} --pr ${n} --bot ${loop.bot}`;
  const heldRefs = new Set(held.drafts.flatMap((d) => d.keys.map(refOfKey)));
  // an item of the last round that has no reply, sent or held, is handled before the owner is asked or a new round is paid for
  const unhandled = refsOf(given[k - 1]).some((ref) => !silent.includes(ref) && !heldRefs.has(ref) && waiting.some((i) => i.ref === ref));
  const ask = 'ask the owner';
  const next: Record<typeof end, string | undefined> = {
    'not started': request,
    closed: request,
    waiting: `accord pr wait ${id} --bot ${loop.bot} --pr ${n}`,
    'goes on': unhandled ? `accord pr feedback ${n} --round --out <file>` : held.drafts.length > 0 ? ask : request,
    clean: held.drafts.length > 0 ? ask : undefined,
    declined: held.drafts.length > 0 ? ask : undefined,
    cap: ask,
    failed: ask,
  };

  const report = [
    `loop: #${n} ${end}, round ${k} of ${Math.max(cap, loop.until ?? 0)} with ${loop.bot}, ${next[end] === undefined ? 'the loop is over' : `next: ${next[end]}`}`,
    ...loop.rounds.map((round, i) => roundLine(loop, round, i)),
  ];
  const section = (title: string, lines: string[]): void => {
    if (lines.length > 0) report.push(title, ...lines);
  };
  const linked = (ref: string): string => `- ${link}#${ref}`;
  section('Fixed:', items.flatMap((ref) => (fixes.has(ref) ? [`${linked(ref)} in ${fixes.get(ref)!.slice(0, 12)}`] : [])));
  section('Declined:', declined.flatMap((d) => [linked(refOfKey(d.key)), ...d.reason.split('\n').map((line) => '  ' + plainLine(shown(line)))]));
  section('No point:', silent.map(linked));
  section('Open:', items.filter((ref) => !answered.has(ref)).map(linked));
  const count = held.drafts.length;
  if (count > 0) report.push(`Waiting for your yes: ${count} held ${count === 1 ? 'reply' : 'replies'}, accord pr reply ${id} --pr ${n} --held`);
  section(`Comments of people that wait: /accord-resolve-pr ${n}`, people.map((i) => linked(i.ref)));
  for (const line of report) say(line);

  if (options.out !== undefined) {
    // the named bot of the loop may drive it, as Copilot may anywhere; what anybody else wrote inside one of its threads stays out
    const bot = botName(loop.bot);
    const text = feedbackFile(ofRounds(read.feedback, loop), (who, login) => who === 'self' || mayDrive({ who, loopBot: botName(login) === bot, typed: false }), held.dismissed, loop.declined ?? []);
    say(`file: ${writeAgentFile(ctx.root, DIFF_FOLDER, options.out, text)}`);
  }
  if (options.close !== true) return 0;
  if (loop.closed === true) {
    say(`already closed: the loop with ${loop.bot} on #${n}`);
    return 0;
  }
  return close(ctx, id, key, branch, n, loop, kept);
}
