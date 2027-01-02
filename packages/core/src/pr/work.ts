// The work record of the pull requests of one clone: the replies that wait for the owner's yes, one entry for each comment that would be posted, the items whose draft the owner rejected, the loop of a bot's reviews (loop.ts), and the accounts a reply was posted under. Pure: the host reads and writes the file; this imports no Node built-in
// module and reads no clock. What the file holds goes out in the owner's name after a yes, so every field is checked on the way in.
// A cloud session keeps its drafts in the ticket's ledger (work-ledger.ts); the record then holds only which of those the owner was shown here.

import { fnv1a64 } from '../gate/hash.js';
import { FULL_SHA } from '../model/sha.js';
import { REPLY_KINDS } from './levels.js';
import type { ReplyKind } from './levels.js';
import { REVIEW_LEVELS } from './loop.js';
import type { DeclinedItem, LoopRound, PrLoop, ReviewLevel } from './loop.js';
import { THREAD_REF } from './thread.js';

/** The most pull requests the record holds besides those with an open loop, and the most drafts of one of them. */
export const WORK_PULLS_MAX = 50;
export const WORK_HELD_MAX = 200;
/** The longest text a reply may have, in characters: under GitHub's limit, with room for the attribution line. */
export const REPLY_MAX = 60_000;

/** A reply that waits for the owner's yes. `keys` name every item the one comment answers; `commit` is the fix a `fixed` reply cites, as a full id; `at` is when it was held. */
export interface HeldReply {
  keys: string[];
  kind: ReplyKind;
  body: string;
  commit?: string;
  at: string;
}

/**
 * What the record holds of one pull request. `at` is its last change, `closed` that it was merged or closed when last read, and `listed` the time of the newest draft the owner was last shown a list of: a draft
 * held after it was not on that list. `shown` are the marks of the drafts out of the ticket's ledger that list held: their time is written by whoever pushed them, so only what they say tells them apart. `dismissed` are the keys of the items whose draft the owner rejected: no line names one until its newest comment is another. `loop` counts the reviews asked of a bot.
 */
export interface PullWork {
  ticket: string;
  at: string;
  closed?: true;
  listed?: string;
  shown?: string[];
  dismissed?: string[];
  loop?: PrLoop;
  held: HeldReply[];
}

/**
 * `pulls` is keyed `<owner>/<repo>#<n>`. `selves` are the logins GitHub answered a posted reply with where a session cannot be sure under which account it writes: their comments are the owner's side. `lost` says
 * that a record before this one could not be read whole, so a pull request with no loop here may have had rounds that are counted nowhere.
 */
export interface PrWork {
  version: 1;
  lost?: true;
  pulls: Record<string, PullWork>;
  selves?: string[];
}

/** An item as `accord pr feedback` names it: the comment's ref, the id of the newest comment that was read and the mark of what its comments said. */
const ITEM_KEY = /^([^:]+):([1-9][0-9]{0,19}):([0-9a-f]{16})$/;
const PULL_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/[A-Za-z0-9._-]{1,100}#[1-9][0-9]{0,8}$/;

/** The ref, the newest comment id and the mark of a key, or undefined when `key` is none. */
export function itemKey(key: string): { ref: string; last: number; mark: string } | undefined {
  const m = ITEM_KEY.exec(key);
  return m === null || !THREAD_REF.test(m[1]) ? undefined : { ref: m[1], last: Number(m[2]), mark: m[3] };
}

/** The most logins the record keeps, and what one is made of. */
const SELVES_MAX = 5;
const LOGIN = /^[A-Za-z0-9._[\]-]{1,100}$/;

export const isLogin = (text: string): boolean => LOGIN.test(text);

/** What a draft says and answers, without the time it was held at. */
export const draftMark = ({ keys, kind, body, commit }: Omit<HeldReply, 'at'>): string => fnv1a64(JSON.stringify([keys, kind, commit ?? '', body])).slice('fnv1a64:'.length);
const MARK = /^[0-9a-f]{16}$/;

export const emptyWork = (): PrWork => ({ version: 1, pulls: {} });

type Json = Record<string, unknown>;

const object = (v: unknown): Json | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : undefined);
const filled = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** `value` as a held reply with only its known fields, or undefined when a field is none that may go out. */
export function heldReply(value: unknown): HeldReply | undefined {
  const o = object(value);
  if (o === undefined) return undefined;
  const { keys, kind, body, commit, at } = o;
  if (!Array.isArray(keys) || keys.length === 0 || !keys.every((k) => typeof k === 'string' && itemKey(k) !== undefined)) return undefined;
  if (!REPLY_KINDS.includes(kind as ReplyKind) || !filled(body) || body.length > REPLY_MAX || !filled(at)) return undefined;
  if (commit !== undefined && (typeof commit !== 'string' || !FULL_SHA.test(commit))) return undefined;
  return { keys: keys as string[], kind: kind as ReplyKind, body, ...(commit === undefined ? {} : { commit }), at };
}

/** The most of a declined item's reason and path that is read. */
const REASON_MAX = 2000;
const PATH_MAX = 1000;
const LEVEL_WORD = /^[a-z]{1,20}$/;

const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** A round with its known fields, or undefined without the two that place it. A level or review id that does not read is left out: without its review id a round stays open, which asks for nothing. */
function loopRound(value: unknown): LoopRound | undefined {
  const o = object(value);
  if (o === undefined) return undefined;
  const { head, after, level, used, review } = o;
  if (typeof head !== 'string' || !FULL_SHA.test(head) || !count(after)) return undefined;
  return {
    head,
    after,
    ...(REVIEW_LEVELS.includes(level as ReviewLevel) ? { level: level as ReviewLevel } : {}),
    ...(typeof used === 'string' && LEVEL_WORD.test(used) ? { used } : {}),
    ...(count(review) && review > 0 ? { review } : {}),
  };
}

function declinedItem(value: unknown): DeclinedItem[] {
  const o = object(value);
  if (o === undefined) return [];
  const { key, path, line, reason } = o;
  if (typeof key !== 'string' || itemKey(key) === undefined || !filled(reason)) return [];
  // a path is printed on a line of its own, so one with a control character is left out
  const plainPath = filled(path) && path.length <= PATH_MAX && !/[\p{Cc}\u2028\u2029]/u.test(path);
  return [{ key, ...(plainPath ? { path } : {}), ...(count(line) && line > 0 ? { line } : {}), reason: reason.slice(0, REASON_MAX) }];
}

/** The loop of an entry, or undefined when its count cannot be trusted: one round that does not read takes the loop with it, never the round alone. A yes, or rounds opened by one, count only as they are written. */
export function prLoop(value: unknown): PrLoop | undefined {
  const o = object(value);
  if (o === undefined || typeof o.bot !== 'string' || !LOGIN.test(o.bot) || !Array.isArray(o.rounds)) return undefined;
  const rounds = o.rounds.map(loopRound);
  if (!rounds.every((r): r is LoopRound => r !== undefined)) return undefined;
  const declined = Array.isArray(o.declined) ? o.declined.flatMap(declinedItem).slice(-WORK_HELD_MAX) : [];
  // only a review's summary is ever said to hold no point, so a key of anything else silences nothing
  const noPoint = Array.isArray(o.noPoint) ? o.noPoint.filter((k): k is string => typeof k === 'string' && itemKey(k)?.ref.startsWith('pullrequestreview-') === true).slice(-WORK_HELD_MAX) : [];
  return { bot: o.bot, rounds, ...(count(o.until) ? { until: o.until } : {}), ...(o.yes === true ? { yes: true as const } : {}), ...(declined.length === 0 ? {} : { declined }), ...(noPoint.length === 0 ? {} : { noPoint }), ...(o.closed === true ? { closed: true as const } : {}) };
}

/**
 * The record a file holds. Nothing of it throws: what is not known is dropped, and `whole` is false when a draft, something that could have held one, or a loop was dropped, so that the host keeps the file aside before it writes a
 * new one. A missing file is an empty, whole record.
 */
export function parseWork(text: string | undefined): { work: PrWork; whole: boolean } {
  const work = emptyWork();
  if (text === undefined) return { work, whole: true };
  let read: Json | undefined;
  try {
    read = object(JSON.parse(text));
  } catch {
    return { work, whole: false };
  }
  const pulls = read === undefined || read.version !== 1 ? undefined : object(read.pulls);
  if (pulls === undefined) return { work, whole: false };
  let whole = true;
  for (const [key, value] of Object.entries(pulls)) {
    const pull = object(value);
    if (!PULL_KEY.test(key) || pull === undefined || !filled(pull.ticket) || !filled(pull.at) || !Array.isArray(pull.held)) {
      whole = false;
      continue;
    }
    const held = pull.held.map(heldReply).filter((h): h is HeldReply => h !== undefined);
    if (held.length !== pull.held.length) whole = false;
    const loop = pull.loop === undefined ? undefined : prLoop(pull.loop);
    if (pull.loop !== undefined && loop === undefined) whole = false;
    const shown = Array.isArray(pull.shown) ? pull.shown.filter((m): m is string => typeof m === 'string' && MARK.test(m)).slice(-WORK_HELD_MAX) : [];
    const dismissed = Array.isArray(pull.dismissed) ? pull.dismissed.filter((k): k is string => typeof k === 'string' && itemKey(k) !== undefined).slice(-WORK_HELD_MAX) : [];
    work.pulls[key] = { ticket: pull.ticket, at: pull.at, ...(pull.closed === true ? { closed: true as const } : {}), ...(filled(pull.listed) ? { listed: pull.listed } : {}), ...(shown.length === 0 ? {} : { shown }), ...(dismissed.length === 0 ? {} : { dismissed }), ...(loop === undefined ? {} : { loop }), held };
  }
  // no draft stands in it, so a login that is none is left out and the file stays whole
  const selves = Array.isArray(read?.selves) ? read.selves.filter((s): s is string => typeof s === 'string' && LOGIN.test(s)).slice(-SELVES_MAX) : [];
  if (selves.length > 0) work.selves = selves;
  if (read?.lost === true) work.lost = true;
  return { work, whole };
}

export const formatWork = (work: PrWork): string => JSON.stringify(work, null, 2) + '\n';

const refsOf = (reply: Pick<HeldReply, 'keys'>): string[] => reply.keys.map((k) => itemKey(k)?.ref ?? k);

/** Whether every item `one` answers is an item `other` answers too. */
const covered = (one: Pick<HeldReply, 'keys'>, other: Pick<HeldReply, 'keys'>): boolean => {
  const refs = new Set(refsOf(other));
  return refsOf(one).every((ref) => refs.has(ref));
};

/** An item that has a draft again is no dismissed one: the keys of `dismissed` that `reply` does not answer. */
const stillDismissed = (dismissed: readonly string[], reply: Pick<HeldReply, 'keys'>): string[] => {
  const drafted = new Set(refsOf(reply));
  return dismissed.filter((k) => !drafted.has(itemKey(k)?.ref ?? k));
};

/** An item at the comment it was judged on: an edit of that comment does not bring a rejected item back. */
const judgedAt = (key: string): string => {
  const k = itemKey(key);
  return k === undefined ? key : `${k.ref}:${k.last}`;
};

/** The drafts that answer something the owner has not rejected: one whose every item is a rejected one is one the owner rejected, wherever it still stands. */
export function undismissed<T extends Pick<HeldReply, 'keys'>>(drafts: readonly T[], dismissed: readonly string[]): T[] {
  const rejected = new Set(dismissed.map(judgedAt));
  return drafts.filter((draft) => !draft.keys.every((k) => rejected.has(judgedAt(k))));
}

/** The record that no longer holds the rejection of an item `reply` answers; the same record when there is none to lift. */
export function withoutDismissed(work: PrWork, pull: string, reply: Pick<HeldReply, 'keys'>): PrWork {
  const before = work.pulls[pull];
  const left = stillDismissed(before?.dismissed ?? [], reply);
  if (before?.dismissed === undefined || left.length === before.dismissed.length) return work;
  const next: PullWork = { ...before, dismissed: left };
  if (left.length === 0) delete next.dismissed;
  return { ...work, pulls: { ...work.pulls, [pull]: next } };
}

/** A lost count would let a request go past the cap, so an entry whose loop is open is never dropped, not even one of a closed pull request, which may be opened again. */
const looping = ({ loop }: PullWork): boolean => loop !== undefined && loop.closed !== true;

/** Drops the oldest pull requests over the limit, never `keep`, the one just written, nor one with an open loop, which does not count for the limit: those that hold no draft go first, then merged and closed ones. */
function bounded(pulls: Record<string, PullWork>, keep: string): Record<string, PullWork> {
  const counted = Object.entries(pulls).filter(([, pull]) => !looping(pull));
  const over = counted.length - WORK_PULLS_MAX;
  if (over <= 0) return pulls;
  const first = counted
    .filter(([key]) => key !== keep)
    .sort(([, a], [, b]) => Number(a.held.length > 0) - Number(b.held.length > 0) || Number(b.closed === true) - Number(a.closed === true) || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .slice(0, over)
    .map(([key]) => key);
  return Object.fromEntries(Object.entries(pulls).filter(([key]) => !first.includes(key)));
}

/**
 * The record with `reply` held for pull request `pull`, after the drafts held before. An earlier draft that answers nothing the new one leaves out is replaced by it; one that answers another item too stays, since
 * no answer may be lost.
 */
export function withHeld(work: PrWork, pull: string, ticket: string, reply: HeldReply, closed: boolean): PrWork {
  const before = work.pulls[pull];
  const held = [...(before?.held ?? []).filter((h) => !covered(h, reply)), reply].slice(-WORK_HELD_MAX);
  const dismissed = stillDismissed(before?.dismissed ?? [], reply);
  const next: PullWork = { ticket, at: reply.at, ...(closed ? { closed: true as const } : {}), ...(before?.listed === undefined ? {} : { listed: before.listed }), ...(before?.shown === undefined ? {} : { shown: before.shown }), ...(dismissed.length === 0 ? {} : { dismissed }), ...(before?.loop === undefined ? {} : { loop: before.loop }), held };
  return { ...work, pulls: bounded({ ...work.pulls, [pull]: next }, pull) };
}

/** The record without the drafts of `pull` that `gone` names; a pull request with no draft, no dismissed item and no loop left is not listed any more. */
export function withoutHeld(work: PrWork, pull: string, gone: (held: HeldReply) => boolean): PrWork {
  const before = work.pulls[pull];
  if (before === undefined) return work;
  const held = before.held.filter((h) => !gone(h));
  const pulls = { ...work.pulls };
  if (held.length === 0 && before.dismissed === undefined && before.loop === undefined) delete pulls[pull];
  else pulls[pull] = { ...before, held };
  return { ...work, pulls };
}

/**
 * The record without the drafts of `pull` that `gone` names, which the owner rejected, and with `keys`, the items they answer, noted as dismissed. `seed` makes the entry of a pull request the record does not hold,
 * as for a draft that stands in a ledger only.
 */
export function withDismissed(work: PrWork, pull: string, gone: (held: HeldReply) => boolean, keys: readonly string[], seed?: Pick<PullWork, 'ticket' | 'at'>): PrWork {
  const before = work.pulls[pull] ?? (seed === undefined ? undefined : { ...seed, held: [] });
  if (before === undefined) return work;
  const dismissed = [...new Set([...(before.dismissed ?? []), ...keys])].slice(-WORK_HELD_MAX);
  return { ...work, pulls: { ...work.pulls, [pull]: { ...before, dismissed, held: before.held.filter((h) => !gone(h)) } } };
}

/** Whether a draft answers nothing but items of `posted`, so that a posted reply leaves nothing of it to say. */
export const answeredBy = (posted: Pick<HeldReply, 'keys'>) => (held: HeldReply): boolean => covered(held, posted);

/** The record that notes the newest draft of `pull` the owner was shown. */
export function withListed(work: PrWork, pull: string, listed: string): PrWork {
  const before = work.pulls[pull];
  return before === undefined ? work : { ...work, pulls: { ...work.pulls, [pull]: { ...before, listed } } };
}

/** The record that notes which drafts of the ledger the owner was last shown for `pull`; a pull request with no draft of this machine gets an entry for them. */
export function withShown(work: PrWork, pull: string, ticket: string, at: string, shown: string[]): PrWork {
  const before = work.pulls[pull] ?? { ticket, at, held: [] };
  return { ...work, pulls: bounded({ ...work.pulls, [pull]: { ...before, shown: shown.slice(-WORK_HELD_MAX) } }, pull) };
}

/**
 * The record with `loop` as the loop of `pull`, or with none, as when the only round of a new loop is taken back. An open loop is written for an open pull request only, so it clears the mark of a closed one.
 */
export function withLoop(work: PrWork, pull: string, ticket: string, at: string, loop: PrLoop | undefined): PrWork {
  const next: PullWork = { ...(work.pulls[pull] ?? { held: [] }), ticket, at };
  delete next.loop;
  if (loop !== undefined) next.loop = loop;
  if (looping(next)) delete next.closed;
  if (loop === undefined && next.held.length === 0 && next.dismissed === undefined && next.shown === undefined) {
    const pulls = { ...work.pulls };
    delete pulls[pull];
    return { ...work, pulls };
  }
  return { ...work, pulls: bounded({ ...work.pulls, [pull]: next }, pull) };
}

/** The record that also knows `login` as an account the owner's replies go out under; anything that is no login changes nothing. */
export function withSelf(work: PrWork, login: string): PrWork {
  if (!LOGIN.test(login) || work.selves?.includes(login) === true) return work;
  return { ...work, selves: [...(work.selves ?? []), login].slice(-SELVES_MAX) };
}
