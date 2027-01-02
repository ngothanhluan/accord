// The work record of the pull requests of one clone: the replies that wait for the owner's yes, one entry for each comment that would be posted, and the items whose draft the owner rejected. Pure: the host reads and writes the file; this imports no Node built-in
// module and reads no clock. What the file holds goes out in the owner's name after a yes, so every field is checked on the way in.

import { FULL_SHA } from '../model/sha.js';
import { REPLY_KINDS } from './levels.js';
import type { ReplyKind } from './levels.js';
import { THREAD_REF } from './thread.js';

/** The most pull requests the record holds, and the most drafts of one of them. */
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
 * held after it was not on that list. `dismissed` are the keys of the items whose draft the owner rejected: no line names one until its newest comment is another.
 */
export interface PullWork {
  ticket: string;
  at: string;
  closed?: true;
  listed?: string;
  dismissed?: string[];
  held: HeldReply[];
}

/** `pulls` is keyed `<owner>/<repo>#<n>`. */
export interface PrWork {
  version: 1;
  pulls: Record<string, PullWork>;
}

/** An item as `accord pr feedback` names it: the comment's ref, the id of the newest comment that was read and the mark of what its comments said. */
const ITEM_KEY = /^([^:]+):([1-9][0-9]{0,19}):([0-9a-f]{16})$/;
const PULL_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/[A-Za-z0-9._-]{1,100}#[1-9][0-9]{0,8}$/;

/** The ref, the newest comment id and the mark of a key, or undefined when `key` is none. */
export function itemKey(key: string): { ref: string; last: number; mark: string } | undefined {
  const m = ITEM_KEY.exec(key);
  return m === null || !THREAD_REF.test(m[1]) ? undefined : { ref: m[1], last: Number(m[2]), mark: m[3] };
}

export const emptyWork = (): PrWork => ({ version: 1, pulls: {} });

type Json = Record<string, unknown>;

const object = (v: unknown): Json | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : undefined);
const filled = (v: unknown): v is string => typeof v === 'string' && v !== '';

function heldOf(value: unknown): HeldReply | undefined {
  const o = object(value);
  if (o === undefined) return undefined;
  const { keys, kind, body, commit, at } = o;
  if (!Array.isArray(keys) || keys.length === 0 || !keys.every((k) => typeof k === 'string' && itemKey(k) !== undefined)) return undefined;
  if (!REPLY_KINDS.includes(kind as ReplyKind) || !filled(body) || body.length > REPLY_MAX || !filled(at)) return undefined;
  if (commit !== undefined && (typeof commit !== 'string' || !FULL_SHA.test(commit))) return undefined;
  return { keys: keys as string[], kind: kind as ReplyKind, body, ...(commit === undefined ? {} : { commit }), at };
}

/**
 * The record a file holds. Nothing of it throws: what is not known is dropped, and `whole` is false when something that could have held a draft was dropped, so that the host keeps the file aside before it writes a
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
    const held = pull.held.map(heldOf).filter((h): h is HeldReply => h !== undefined);
    if (held.length !== pull.held.length) whole = false;
    const dismissed = Array.isArray(pull.dismissed) ? pull.dismissed.filter((k): k is string => typeof k === 'string' && itemKey(k) !== undefined).slice(-WORK_HELD_MAX) : [];
    work.pulls[key] = { ticket: pull.ticket, at: pull.at, ...(pull.closed === true ? { closed: true as const } : {}), ...(filled(pull.listed) ? { listed: pull.listed } : {}), ...(dismissed.length === 0 ? {} : { dismissed }), held };
  }
  return { work, whole };
}

export const formatWork = (work: PrWork): string => JSON.stringify(work, null, 2) + '\n';

const refsOf = (reply: Pick<HeldReply, 'keys'>): string[] => reply.keys.map((k) => itemKey(k)?.ref ?? k);

/** Whether every item `one` answers is an item `other` answers too. */
const covered = (one: Pick<HeldReply, 'keys'>, other: Pick<HeldReply, 'keys'>): boolean => {
  const refs = new Set(refsOf(other));
  return refsOf(one).every((ref) => refs.has(ref));
};

/** Drops the oldest pull requests over the limit, never `keep`, the one just written: those that hold no draft first, then merged and closed ones. */
function bounded(pulls: Record<string, PullWork>, keep: string): Record<string, PullWork> {
  const over = Object.keys(pulls).length - WORK_PULLS_MAX;
  if (over <= 0) return pulls;
  const first = Object.entries(pulls)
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
  // an item that has a draft again is no dismissed one
  const drafted = new Set(refsOf(reply));
  const dismissed = (before?.dismissed ?? []).filter((k) => !drafted.has(itemKey(k)?.ref ?? k));
  const next: PullWork = { ticket, at: reply.at, ...(closed ? { closed: true as const } : {}), ...(before?.listed === undefined ? {} : { listed: before.listed }), ...(dismissed.length === 0 ? {} : { dismissed }), held };
  return { version: 1, pulls: bounded({ ...work.pulls, [pull]: next }, pull) };
}

/** The record without the drafts of `pull` that `gone` names; a pull request with no draft and no dismissed item left is not listed any more. */
export function withoutHeld(work: PrWork, pull: string, gone: (held: HeldReply) => boolean): PrWork {
  const before = work.pulls[pull];
  if (before === undefined) return work;
  const held = before.held.filter((h) => !gone(h));
  const pulls = { ...work.pulls };
  if (held.length === 0 && before.dismissed === undefined) delete pulls[pull];
  else pulls[pull] = { ...before, held };
  return { version: 1, pulls };
}

/** The record without the drafts of `pull` that `gone` names, which the owner rejected, and with `keys`, the items they answer, noted as dismissed. */
export function withDismissed(work: PrWork, pull: string, gone: (held: HeldReply) => boolean, keys: readonly string[]): PrWork {
  const before = work.pulls[pull];
  if (before === undefined) return work;
  const dismissed = [...new Set([...(before.dismissed ?? []), ...keys])].slice(-WORK_HELD_MAX);
  return { ...work, pulls: { ...work.pulls, [pull]: { ...before, dismissed, held: before.held.filter((h) => !gone(h)) } } };
}

/** Whether a draft answers nothing but items of `posted`, so that a posted reply leaves nothing of it to say. */
export const answeredBy = (posted: Pick<HeldReply, 'keys'>) => (held: HeldReply): boolean => covered(held, posted);

/** The record that notes the newest draft of `pull` the owner was shown. */
export function withListed(work: PrWork, pull: string, listed: string): PrWork {
  const before = work.pulls[pull];
  return before === undefined ? work : { version: 1, pulls: { ...work.pulls, [pull]: { ...before, listed } } };
}
