// Which one own pull request a session handles although nobody typed a command, and why every other one is only named. The one place that decides it: the host supplies what it knows as facts, asks here and decides
// nothing itself. Pure: no Node built-in module, and no clock, environment or file.
import { apartFromHeld, resolvePrWorks, unhandledItems } from './inbox.js';
import type { InboxPull, InboxRead, PullFacts } from './inbox.js';
import { mayDrive } from './levels.js';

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
  /** The person's own switch for this clone, 'off' also where the host says that nothing may start here. */
  person: 'start' | 'off';
}

/** Why an own pull request is named and not started. */
export type NamedWhy = 'fork' | 'other-repository' | 'team' | 'person' | 'nothing-to-fix' | 'no-ticket' | 'stage' | 'drafts-held' | 'other-ticket' | 'held' | 'not-first';

export interface Start {
  start?: { pull: InboxPull; ticket: string };
  named: { pull: InboxPull; why: NamedWhy }[];
}

type Judged = { pull: InboxPull } & ({ why: NamedWhy } | { why?: undefined; ticket: string; slice?: number });

/**
 * The reasons only to name a pull request; one that has none of them may start, so what is added later is never started by itself. What is known without a read is asked first: a fork's branch name is somebody
 * else's and names no ticket here, and the repository is loaded only for a pull request whose feedback could start a run at all.
 */
function judge(pull: InboxPull, facts: StartFacts): Judged {
  const only = (why: NamedWhy): Judged => ({ pull, why });
  if (pull.cross) return only('fork');
  // a fix is made on a ticket's branch of this repository
  if (pull.repo !== undefined) return only('other-repository');
  if (facts.team !== 'start') return only('team');
  if (facts.person !== 'start') return only('person');
  const trusted = unhandledItems(pull.items).filter((i) => mayDrive({ who: i.who, loopBot: false, typed: false }));
  if (trusted.length === 0) return only('nothing-to-fix');
  const known = facts.of(pull);
  const { ticket, slice } = known;
  if (ticket === undefined) return only('no-ticket');
  if (!resolvePrWorks(known)) return only('stage');
  const { open, drafts } = apartFromHeld(trusted, known.held ?? [], known.dismissed);
  // a draft the owner rejected leaves nothing to fix
  if (open.length === 0) return only(drafts > 0 ? 'drafts-held' : 'nothing-to-fix');
  const working = facts.working();
  if (working !== undefined && working !== ticket) return only('other-ticket');
  if (facts.heldElsewhere(ticket)) return only('held');
  return { pull, ticket, ...(slice === undefined ? {} : { slice }) };
}

/**
 * At most one pull request to start, and for every other own one the reason it is only named. The ticket is that of the lowest number that may start, which is the session's own ticket where it works one; on a
 * sliced ticket the lowest slice goes first, since a fix moves upwards.
 */
export function startOf(read: InboxRead, facts: StartFacts): Start {
  const judged = [...read.mine].sort((a, b) => a.number - b.number).map((pull) => judge(pull, facts));
  const may = judged.flatMap((j) => (j.why === undefined ? [j] : []));
  const chosen = may.filter((j) => j.ticket === may[0].ticket).sort((a, b) => (a.slice ?? 0) - (b.slice ?? 0) || a.pull.number - b.pull.number)[0];
  return {
    ...(chosen === undefined ? {} : { start: { pull: chosen.pull, ticket: chosen.ticket } }),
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
