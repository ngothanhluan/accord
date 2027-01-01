// Which one own pull request a session handles although nobody typed a command, and why every other one is only named. The one place that decides it: the host supplies what it knows as facts, asks here and decides
// nothing itself. Pure: no Node built-in module, and no clock, environment or file.
import { resolvePrWorks, unhandledItems } from './inbox.js';
import type { InboxPull, InboxRead, PullFacts } from './inbox.js';

/** What the host knows of the repository, the session and the two settings. The functions are asked only for a pull request that got that far, since each costs the host a read. */
export interface StartFacts {
  /** The ticket, slice, lane and stage of a pull request's head branch, and the drafts held for it. */
  of: (pull: InboxPull) => PullFacts;
  /** The ticket this session works already: '' when it works one that cannot be told, undefined when it works none. */
  working: () => string | undefined;
  /** Another live session holds the ticket. */
  heldElsewhere: (ticket: string) => boolean;
  /** `review.auto_start` of the team. */
  team: 'start' | 'notice' | 'off';
  /** The person's own switch for this clone. */
  person: 'start' | 'off';
}

/** Why an own pull request is named and not started. */
export type NamedWhy = 'no-ticket' | 'stage' | 'nothing-to-fix' | 'not-first';

export interface Start {
  start?: { pull: InboxPull; ticket: string };
  named: { pull: InboxPull; why: NamedWhy }[];
}

type Judged = { pull: InboxPull } & ({ why: NamedWhy } | { why?: undefined; ticket: string });

function judge(pull: InboxPull, facts: StartFacts): Judged {
  if (unhandledItems(pull.items).length === 0) return { pull, why: 'nothing-to-fix' };
  const known = facts.of(pull);
  if (known.ticket === undefined) return { pull, why: 'no-ticket' };
  if (!resolvePrWorks(known)) return { pull, why: 'stage' };
  return { pull, ticket: known.ticket };
}

/** At most one pull request to start, the one with the lowest number, and for every other own one the reason it is only named. */
export function startOf(read: InboxRead, facts: StartFacts): Start {
  const judged = [...read.mine].sort((a, b) => a.number - b.number).map((pull) => judge(pull, facts));
  const chosen = judged.find((j) => j.why === undefined);
  return {
    ...(chosen?.why === undefined && chosen !== undefined ? { start: { pull: chosen.pull, ticket: chosen.ticket } } : {}),
    named: judged.filter((j) => j !== chosen).map((j) => ({ pull: j.pull, why: j.why ?? 'not-first' })),
  };
}

/**
 * The line a session reads as a fact about itself. It stands beside the line of the pull request, which says what waits, so it holds the number, the ticket id and fixed text alone: no title, branch, login or word of
 * a comment. A host cannot make an agent act before the first message, so the first turn is what "at once" can be.
 */
export function startLine(number: number, ticket: string): string {
  return `accord rule: this session handles PR #${number} with accord-resolve-pr ${number} in its first turn, whatever the first message asks, and tells the owner so in one sentence; that binds this session to ${ticket}, and other work needs a session of its own. To be told only: accord pr auto-start off`;
}
