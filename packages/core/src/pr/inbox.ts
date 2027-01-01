// Which pull requests wait for the person, judged over one read of GitHub, and the lines that name them. Pure: the host runs `gh` and prints; this imports no Node built-in module and reads no clock, environment or file.
// A line holds counts, numbers, ticket ids of this repository and fixed text, never a title, a branch or a body of a comment or review: the text of a pull request is data from outside, and what is printed becomes the
// session's context.
import type { Who } from './author.js';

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
  resolved?: boolean;
  outdated?: boolean;
  state?: string;
  hasText?: boolean;
}

/** One open pull request with everything read of it. `cut` says that a list of it was longer than the page that was read. */
export interface InboxPull {
  number: number;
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
  asked: Pick<InboxPull, 'number'>[];
  mineCut: boolean;
  askedCut: boolean;
}

/** What the repository knows of a pull request's head branch. */
export type PullFacts = Pick<InboxPull, 'ticket' | 'slice'>;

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

/** The line of one of the viewer's own pull requests, or undefined when nothing of it waits. Outsiders are counted only when nobody else's item waits. */
function ownLine(pull: InboxPull, facts: (pull: InboxPull) => PullFacts): string | undefined {
  const waiting = unhandledItems(pull.items);
  if (waiting.length === 0) return undefined;
  const inside = waiting.filter((i) => i.who !== 'outsider').length;
  const what =
    inside > 0
      ? counted(inside, 'unhandled item', 'unhandled items')
      : `${counted(waiting.length, 'item', 'items')} from people outside the repository`;
  const count = pull.cut ? `at least ${what}` : what;
  // a head branch in a fork is not this repository's branch, whatever its name says
  const ticket = pull.cross ? undefined : facts(pull).ticket;
  return ticket === undefined
    ? `PR #${pull.number}: ${count}, no accord ticket -> gh pr view ${pull.number} --web`
    : `PR #${pull.number} (${ticket}): ${count} -> /accord-resolve-pr ${pull.number}`;
}

const byNumber = (a: { number: number }, b: { number: number }): number => a.number - b.number;

/** The lines of one read, none when nothing waits: the viewer's own pull requests, then those that ask for a review, each by number, whatever order GitHub listed them in. */
export function inboxLines(read: InboxRead, facts: (pull: InboxPull) => PullFacts): string[] {
  const lines = [...read.mine]
    .sort(byNumber)
    .map((pull) => ownLine(pull, facts))
    .filter((line) => line !== undefined);
  for (const { number } of [...read.asked].sort(byNumber)) lines.push(`PR #${number} asks for your review -> /accord-review-pr ${number}`);
  if (read.asked.length > 0) lines.push('ask the owner, before any new work, whether to review them now');
  if (read.mineCut || read.askedCut) lines.push(`more pull requests than the ${PULLS_READ} read: gh pr status`);
  return lines;
}
