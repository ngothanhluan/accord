// Which pull requests wait for the person, judged over one read of GitHub, and the lines that name them. Pure: the host runs `gh` and prints; this imports no Node built-in module and reads no clock, environment or file.
// A line holds counts, numbers, ticket ids of this repository and fixed text, never a title, a branch or a body of a comment or review: the text of a pull request is data from outside, and what is printed becomes the
// session's context.
import type { Lane } from '../model/snapshot.js';
import type { Stage } from '../status/stage.js';
import type { Who } from './author.js';
import { itemKey } from './work.js';

/** One piece of feedback: a review thread, the text of a review, or a comment on the conversation. */
export interface PrItem {
  kind: 'thread' | 'review' | 'comment';
  /** The fragment of the item's link, as `THREAD_REF` reads it; a thread takes the id of its first comment. */
  ref: string;
  /** The id of the newest comment of the item. */
  last: number;
  /** Who wrote the comment that decides the item, and their login as it may be printed. For a thread it is the one `decidingComment` gives; else the item's own. */
  who: Who;
  login: string;
  /** When that comment was written. */
  at: string;
  /** `unknown` where GitHub did not say, as in a session it refuses GraphQL: such a thread is judged by its newest comment alone. */
  resolved?: boolean | 'unknown';
  outdated?: boolean;
  state?: string;
  hasText?: boolean;
}

/** One open pull request with everything read of it. `cut` says that a list of it was longer than the page that was read. */
export interface InboxPull {
  number: number;
  /** The declared name of the other repository it is in, and its link, built from the declared owner and name and the number; both absent for this repository. */
  repo?: string;
  link?: string;
  head: string;
  headOid: string;
  draft: boolean;
  /** True for a pull request whose head is in a fork. */
  cross: boolean;
  items: PrItem[];
  cut: boolean;
  ticket?: string;
  slice?: number;
}

/** One read: the login `gh` acts as, its own open pull requests and those that ask for its review. The two `Cut` flags say that GitHub holds more of them than were read. */
export interface InboxRead {
  viewer: string;
  mine: InboxPull[];
  asked: Pick<InboxPull, 'number' | 'repo' | 'link'>[];
  mineCut: boolean;
  askedCut: boolean;
  /** The own pull requests whose feedback was not read, and the declared repositories that were not listed: a read that stops at its time limit names them, as does one a declared repository refuses. */
  unread?: Pick<InboxPull, 'number' | 'repo' | 'link'>[];
  unreadRepos?: string[];
}

/** What the repository knows of a pull request's head branch: its ticket, the slice of it, and the ticket's lane and stage. `held` are the keys of each reply that waits for the owner's yes on it, `dismissed` the keys of the items whose draft the owner rejected. */
export type PullFacts = Pick<InboxPull, 'ticket' | 'slice'> & { lane?: Lane; stage?: Stage; held?: readonly (readonly string[])[]; dismissed?: readonly string[] };

/**
 * Whether `/accord-resolve-pr` works on a pull request of a ticket in this lane at this stage: lane M, L and P from verify on, lane S from review, and the pull request of a slice whatever the stage of the whole ticket,
 * since it opens after its own verify. Lane R has no such stage, and what is not known is a no.
 */
export function resolvePrWorks({ lane, stage, slice }: Omit<PullFacts, 'ticket'>): boolean {
  if (lane === undefined || stage === undefined || lane === 'R') return false;
  if (slice !== undefined || stage === 'verify' || stage === 'done') return true;
  return lane === 'S' && stage === 'review';
}

/** How many pull requests each of the two searches reads; the line that says there are more names this number. */
export const PULLS_READ = 20;

const ANSWERED_STATES = new Set(['APPROVED', 'DISMISSED']);

/**
 * The items that wait for an answer, by the viewer and by nobody else. A thread waits while it is not resolved and its newest comment is another account's, outdated or not. A review with text that is no
 * approval and not dismissed, and a comment on the conversation, wait until the viewer writes a later comment there: GitHub stores every thread reply as a review by the replier, so a later review of the
 * viewer answers nothing. A time that does not parse leaves the item waiting, since hiding it loses it. Bots other than Copilot are left out.
 */
export function unhandledItems(items: readonly PrItem[]): PrItem[] {
  const answered = Math.max(...items.filter((i) => i.kind === 'comment' && i.who === 'self').map((i) => Date.parse(i.at)).filter((t) => !Number.isNaN(t)), Number.NEGATIVE_INFINITY);
  return items.filter((i) => {
    if (i.who === 'self' || i.who === 'bot') return false;
    if (i.kind === 'thread') return i.resolved !== true;
    if (i.kind === 'review' && (i.hasText !== true || ANSWERED_STATES.has(i.state ?? ''))) return false;
    const at = Date.parse(i.at);
    return Number.isNaN(at) || at >= answered;
  });
}

/**
 * The comment that decides a thread: whether it still waits, and whose it is. It is the newest one that no ignored bot wrote, so a bot that comments after a person answers nothing and takes nothing over. A thread
 * of ignored bots alone stays a bot's. `newest` are the last comments of the thread, oldest first and never empty, `opener` is its first one, and `unread` says that the thread holds more than `newest`. When those
 * newest are all ignored bots and some are unread, the thread is not dropped: it is the opener's, and where the opener is a bot or the viewer, whoever wrote in between is unknown and counts as an outsider, which
 * is named and starts nothing.
 */
export function decidingComment<T extends { who: Who; login: string }>(newest: readonly T[], opener: T, unread: boolean): T {
  const found = [...newest].reverse().find((c) => c.who !== 'bot');
  if (found !== undefined) return found;
  if (!unread) return newest[newest.length - 1];
  return opener.who === 'bot' || opener.who === 'self' ? { ...opener, who: 'outsider', login: '' } : opener;
}

const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

type Place = Pick<InboxPull, 'number' | 'repo' | 'link'>;

/** How a line names a pull request, and what its command is given: the number here, and for another repository its declared name and its link. */
const named = (pull: Place): string => `PR ${pull.repo ?? ''}#${pull.number}`;
const target = (pull: Place): string => pull.link ?? String(pull.number);

/**
 * The items that wait with no draft and no rejected one, and how many drafts answer one of the others. A draft answers an item only at the newest comment it was judged on, and a rejected one settles it only there, so
 * after a later comment the item waits again.
 */
export function apartFromHeld(waiting: readonly PrItem[], held: readonly (readonly string[])[], dismissed: readonly string[] = []): { open: PrItem[]; drafts: number } {
  const at = (ref: string, last: number): string => `${ref}:${last}`;
  const judgedAt = (keys: readonly string[]): Set<string> => new Set(keys.map((k) => itemKey(k)).flatMap((k) => (k === undefined ? [] : [at(k.ref, k.last)])));
  const judged = held.map(judgedAt);
  const rejected = judgedAt(dismissed);
  return {
    open: waiting.filter((i) => !rejected.has(at(i.ref, i.last)) && !judged.some((draft) => draft.has(at(i.ref, i.last)))),
    drafts: judged.filter((draft) => waiting.some((i) => draft.has(at(i.ref, i.last)))).length,
  };
}

/** The line of one of the viewer's own pull requests, or undefined when nothing of it waits. Outsiders are counted only when nobody else's item waits, and an item with a draft counts as that draft. */
function ownLine(pull: InboxPull, facts: (pull: InboxPull) => PullFacts): string | undefined {
  const waiting = unhandledItems(pull.items);
  if (waiting.length === 0) return undefined;
  // a head branch in a fork is not this repository's branch, whatever its name says
  const known = pull.cross ? {} : facts(pull);
  const { ticket } = known;
  const { open, drafts } = apartFromHeld(waiting, known.held ?? [], known.dismissed);
  if (open.length === 0 && drafts === 0) return undefined;
  const inside = open.filter((i) => i.who !== 'outsider').length;
  const items =
    open.length === 0
      ? undefined
      : inside > 0
        ? counted(inside, 'unhandled item', 'unhandled items')
        : `${counted(open.length, 'item', 'items')} from people outside the repository`;
  const yes = drafts === 0 ? undefined : counted(drafts, 'draft waits for your yes', 'drafts wait for your yes');
  // every read item has its draft where `items` is left out, and then the drafts are the count of the line
  const count = `${pull.cut ? 'at least ' : ''}${items ?? yes}`;
  const also = items === undefined || yes === undefined ? '' : `, ${yes}`;
  if (ticket === undefined) return `${named(pull)}: ${count}, no accord ticket -> gh pr view ${target(pull)} --web${also}`;
  // before its stage the feedback waits: going on with the ticket is what brings it there
  return `${named(pull)} (${ticket}): ${count} -> ${resolvePrWorks(known) ? `/accord-resolve-pr ${target(pull)}` : `/accord ${ticket}`}${also}`;
}

// this repository, which has no name, sorts before every declared one; code-point order, so every host prints the same
const byPlace = (a: Place, b: Place): number => {
  const [x, y] = [a.repo ?? '', b.repo ?? ''];
  return x === y ? a.number - b.number : x < y ? -1 : 1;
};

/** One line for what a read left out, undefined when it left out nothing. */
function unreadLine({ unread = [], unreadRepos = [] }: InboxRead): string | undefined {
  const names = [...[...unread].sort(byPlace).map(named), ...unreadRepos.map((name) => `repository ${name}`)];
  if (names.length === 0) return undefined;
  const more = names.length - PULLS_READ;
  return `not read: ${names.slice(0, PULLS_READ).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** The lines of one read, none when nothing waits: the viewer's own pull requests, then those that ask for a review, each this repository first, then the others by name, then by number, whatever order GitHub listed them in. */
export function inboxLines(read: InboxRead, facts: (pull: InboxPull) => PullFacts): string[] {
  const lines = [...read.mine]
    .sort(byPlace)
    .map((pull) => ownLine(pull, facts))
    .filter((line) => line !== undefined);
  for (const pull of [...read.asked].sort(byPlace)) lines.push(`${named(pull)} asks for your review -> /accord-review-pr ${target(pull)}`);
  if (read.asked.length > 0) lines.push('ask the owner, before any new work, whether to review them now');
  const left = unreadLine(read);
  if (left !== undefined) lines.push(left);
  if (read.mineCut || read.askedCut) lines.push(`more pull requests than the ${PULLS_READ} read: gh pr status`);
  return lines;
}
