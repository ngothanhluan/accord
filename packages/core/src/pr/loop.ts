// The rules of a bot review loop: whether one more round may open, at which level it is asked, what is sent when GitHub refuses the level, and whose yes counts. Each request is a paid review, so the count, the
// yes and the levels sent stand in the record of the pull request (work.ts) and never in a session. A rule returns what to do, or the line a command prints. Pure: no Node built-in module, and no clock: a round
// is tied to its head commit and to the newest review id at its start.

import { FULL_SHA } from '../model/sha.js';
import { botName, shownLogin } from './author.js';
import type { Who } from './author.js';
import type { BotVerdict } from './bot.js';
import type { ConfigLevel, Posting } from './levels.js';

/** The levels GitHub names. `max` is the dearest, and `adaptive` lets Copilot pick a level up to max, so no key names either. */
export type ReviewLevel = 'adaptive' | 'lite' | 'balanced' | 'max';
export const REVIEW_LEVELS: readonly ReviewLevel[] = ['adaptive', 'lite', 'balanced', 'max'];

/**
 * One requested review. `after` is the newest review id the pull request had at its start (0: none), so that a later review is told from an earlier one. `level` is what the request named, absent when it named none;
 * `used` is what the review reports. `review` is the id of the bot's review that ended the round: without it the round is open.
 */
export interface LoopRound {
  head: string;
  after: number;
  level?: ReviewLevel;
  used?: string;
  review?: number;
}

/** An item the loop declined, with the reason, so that the bot raising it again is told from something new. */
export interface DeclinedItem {
  key: string;
  path?: string;
  line?: number;
  reason: string;
}

/**
 * The loop of one pull request with one bot, named as `botName` gives it. `until` is the last round the owner's yes opened beyond the cap, `yes` the owner's yes to the replies of this loop, and `closed` that it
 * is over: the next request starts a new one, which has none of the three. `noPoint` are the keys of the bot's summaries the session read and found no point in: nothing is said to one.
 */
export interface PrLoop {
  bot: string;
  rounds: LoopRound[];
  until?: number;
  yes?: true;
  declined?: DeclinedItem[];
  noPoint?: string[];
  closed?: true;
}

/** Round `round` of `of`, to be added to the rounds of `loop`; or why none opens, `ask` when the owner's yes would change that, and `pending` when the round for this head is open already. */
export type NextRound = { ok: true; round: number; of: number; loop: PrLoop } | { ok: false; ask: boolean; pending?: true; why: string };

export interface BotRoundFacts {
  /** The bot asked for, under any spelling. */
  bot: string;
  /** The head commit the review would be of, as a full id. */
  head: string;
  /** `review.bot_rounds`. */
  cap: number;
  /** The owner said yes to going on. */
  goOn: boolean;
}

const no = (why: string, ask = false): { ok: false; ask: boolean; why: string } => ({ ok: false, ask, why });

/** Whether one more round may open. Taking a round back, when GitHub refuses its request, is putting `loop` as it was before back into the record, so that a yes is not used up by a request that never went out. */
export function nextRound(loop: PrLoop | undefined, { bot, head, cap, goOn }: BotRoundFacts): NextRound {
  const open = loop?.closed === true ? undefined : loop;
  const name = botName(bot);
  // a name the record would not read back takes the loop, and with it the count, out of the next read
  if (name === '' || shownLogin(name) !== name) return no('refused: that is no account name of a bot');
  if (open !== undefined && botName(open.bot) !== name) return no(`refused: the loop with ${open.bot} is still open on this pull request`);
  if (!FULL_SHA.test(head)) return no('refused: the head commit of the pull request was not read');
  const rounds = open?.rounds ?? [];
  const last = rounds.length;
  if (last > 0 && rounds[last - 1].review === undefined && rounds[last - 1].head === head) return { ...no(`already requested: round ${last} waits for the review of ${head.slice(0, 12)}`), pending: true };
  let finished = last;
  while (finished > 0 && rounds[finished - 1].review === undefined) finished--;
  if (finished > 0 && rounds[finished - 1].head === head) return no(`refused: nothing changed since round ${finished}`);

  let of = Math.max(cap, open?.until ?? 0);
  const next: PrLoop = open ?? { bot: name, rounds: [] };
  if (last < of) return { ok: true, round: last + 1, of, loop: next };
  if (!goOn) return no(`ask the owner: ${last} of ${of} rounds used`, true);
  of = last + cap;
  return { ok: true, round: last + 1, of, loop: { ...next, until: of } };
}

const finishedRounds = (loop: PrLoop): number => loop.rounds.filter((r) => r.review !== undefined).length;

/** The loop to count by where two places hold one: the one that allows the least. An open loop goes before a closed one, then more rounds, then more finished ones; with equal counts the first. */
export function countedLoop(a: PrLoop | undefined, b: PrLoop | undefined): PrLoop | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  const more = Number(a.closed !== true) - Number(b.closed !== true) || a.rounds.length - b.rounds.length || finishedRounds(a) - finishedRounds(b);
  return more < 0 ? b : a;
}

/** Whether two loops hold the same rounds of the same bot, by what places and ends a round and the level it was asked at. */
export function sameRounds(a: PrLoop | undefined, b: PrLoop): boolean {
  return a !== undefined && a.bot === b.bot && a.rounds.length === b.rounds.length && a.rounds.every((r, i) => r.head === b.rounds[i].head && r.after === b.rounds[i].after && r.level === b.rounds[i].level && r.review === b.rounds[i].review);
}

/** Whether a round of the loop ran at max: as its review says, and without a review's word as it was asked. */
export const ranAtMax = (loop: PrLoop | undefined): boolean => loop?.rounds.some((r) => (r.used ?? r.level) === 'max') === true;

/** The levels the sentence of a refused request lists, none when it lists none that is known. */
export function levelsIn(message: string): ReviewLevel[] {
  const listed = /available review efforts:([^.]*)/i.exec(message)?.[1] ?? '';
  return listed.split(',').map((word) => word.trim().toLowerCase()).filter((word): word is ReviewLevel => REVIEW_LEVELS.includes(word as ReviewLevel));
}

/** The level round `round` is asked at: the one typed for this request, else the key's. A key never gives `max` or `adaptive`, whatever it holds. */
export function levelFor(round: number, keys: Pick<Posting, 'botEffortFirst' | 'botEffortLater'>, typed?: ReviewLevel): ReviewLevel {
  if (typed !== undefined) return typed;
  return (round === 1 ? keys.botEffortFirst : keys.botEffortLater) === 'balanced' ? 'balanced' : 'lite';
}

export interface RefusalFacts {
  /** GitHub's `failure_reason` of the refused request. */
  reason: string;
  /** The levels GitHub's answer lists, empty when they could not be read. */
  listed: readonly string[];
  /** A review of this pull request ran at max, so that a request without a level would run at max again. */
  earlierMax: boolean;
  /** The refused request was already the replacement. */
  replaced: boolean;
}

/** Send once more, without a level when `level` is absent; or send nothing and say why. */
export type Instead = { send: true; level?: ConfigLevel } | { send: false; ask: boolean; why: string };

/** Cheapest first. */
const BY_PRICE: readonly ConfigLevel[] = ['lite', 'balanced'];

/** What goes out when GitHub refuses the level. Only a refusal of the level is answered with another request, and once. */
export function levelInstead({ reason, listed, earlierMax, replaced }: RefusalFacts): Instead {
  const nothing = (why: string, ask = false): Instead => ({ send: false, ask, why });
  if (reason !== 'INVALID_REVIEW_EFFORT') return nothing('refused: GitHub did not refuse the level, so no other level is tried');
  if (replaced) return nothing('refused: GitHub refused the replaced level too, so nothing more is sent');
  if (!earlierMax) return { send: true };
  const level = BY_PRICE.find((l) => listed.includes(l));
  return level === undefined ? nothing('ask the owner: an earlier review of this pull request ran at max and GitHub lists no cheaper level, so nothing is sent', true) : { send: true, level };
}

/** Whether the owner's yes of the first round covers the replies of this loop. */
export const loopYes = (loop: PrLoop | undefined): boolean => loop !== undefined && loop.yes === true && loop.closed !== true;

/**
 * Whether an item, given by its comments oldest first, is the loop bot's own: the bot opened it, and nobody but it and this account wrote in it. A thread a person takes part in is a conversation with that person,
 * so nothing of the loop reaches it. A closed loop has no bot.
 */
export function loopBotItem(loop: PrLoop | undefined, notes: readonly { who: Who; login: string }[]): boolean {
  if (loop === undefined || loop.closed === true || notes.length === 0) return false;
  const name = botName(loop.bot);
  const its = ({ who, login }: { who: Who; login: string }): boolean => (who === 'copilot' || who === 'bot') && botName(login) === name;
  return its(notes[0]) && notes.every((note) => note.who === 'self' || its(note));
}

/** The ref of an item's key: what stands before its first colon. */
const refOf = (key: string): string => key.split(':', 1)[0];

/** The loop without the declined entries of `refs`. */
export function withoutDeclined(loop: PrLoop, refs: readonly string[]): PrLoop {
  const left = (loop.declined ?? []).filter((d) => !refs.includes(refOf(d.key)));
  const next: PrLoop = { ...loop, declined: left };
  if (left.length === 0) delete next.declined;
  return next;
}

/** The loop that also holds `key` as a summary with no point, once for each item. */
export const withNoPoint = (loop: PrLoop, key: string): PrLoop => ({ ...loop, noPoint: [...(loop.noPoint ?? []).filter((k) => refOf(k) !== refOf(key)), key] });

/** The loop with each of `items` as declined; one of an item declined before takes the place of that entry. */
export function withDeclined(loop: PrLoop, items: readonly DeclinedItem[]): PrLoop {
  const kept = withoutDeclined(loop, items.map((i) => refOf(i.key))).declined ?? [];
  return { ...loop, declined: [...kept, ...items] };
}

/** Where a loop stands: over as `clean` or `declined`, stopped for the owner as `cap` or `failed`, or on the way. */
export type LoopEnd = 'not started' | 'waiting' | 'clean' | 'declined' | 'goes on' | 'cap' | 'failed';

export interface LoopEndFacts {
  loop: PrLoop | undefined;
  /** What the review of the last round gave, absent when it was not found. */
  verdict?: BotVerdict['kind'];
  /** The refs of that review's items. */
  items: readonly string[];
  /** The refs a fix is recorded for. */
  fixed: ReadonlySet<string>;
  /** The head holds a change of code since the commit the last round reviewed. */
  moved: boolean;
  /** `review.bot_rounds`. */
  cap: number;
}

/** Where the loop stands after its last round. A summary with no point counts as no item, and a fix as a change whatever was said of the item before. */
export function loopEnd({ loop, verdict, items, fixed, moved, cap }: LoopEndFacts): LoopEnd {
  const last = loop?.rounds.at(-1);
  if (loop === undefined || last === undefined) return 'not started';
  if (last.review === undefined) return 'waiting';
  if (verdict === 'clean') return 'clean';
  if (verdict !== 'items') return 'failed';
  const silent = new Set((loop.noPoint ?? []).map(refOf));
  const declined = new Set((loop.declined ?? []).map((d) => refOf(d.key)));
  const left = items.filter((ref) => fixed.has(ref) || !silent.has(ref));
  if (left.length === 0) return 'clean';
  if (!moved && left.every((ref) => !fixed.has(ref) && declined.has(ref))) return 'declined';
  // an item with no answer yet is still to be handled, at the cap as before it
  if (left.every((ref) => fixed.has(ref) || declined.has(ref)) && loop.rounds.length >= Math.max(cap, loop.until ?? 0)) return 'cap';
  return 'goes on';
}
