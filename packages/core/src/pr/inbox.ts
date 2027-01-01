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
  /** Who wrote that newest comment, and their login as it may be printed. */
  who: Who;
  login: string;
  /** When that newest comment was written. */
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

/** The items that wait for an answer: a thread that is not resolved and whose last comment is not the viewer's. */
export function unhandledItems(items: readonly PrItem[]): PrItem[] {
  return items.filter((i) => i.kind === 'thread' && i.resolved !== true && i.who !== 'self');
}

/** The lines of one read, none when nothing waits. */
export function inboxLines(read: InboxRead, facts: (pull: InboxPull) => PullFacts): string[] {
  const lines: string[] = [];
  for (const pull of read.mine) {
    const count = unhandledItems(pull.items).length;
    const { ticket } = facts(pull);
    if (count > 0 && ticket !== undefined) lines.push(`PR #${pull.number} (${ticket}): ${count} unhandled item -> /accord-resolve-pr ${pull.number}`);
  }
  return lines;
}
