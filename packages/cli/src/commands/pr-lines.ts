// The lines that name the pull requests waiting for the person: the repository from the origin of the folder and the declared ones from its config, the one read, the ticket of each head branch, the replies that wait
// for the owner's yes (in the record of this machine and in the ticket's ledger) and the items whose draft the owner rejected, and core's rule and wording; in a Claude Code session also the one pull request the session handles. It fails open: any trouble gives no line, so a pull request read never changes how a session goes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_BRANCH_TEMPLATE, firstMainSlice, inboxLines, loadConfig, loadSnapshot, postingOf, progressOf, prStartOf as startOf, startLine, undismissed, workOf } from '@accord-dev/accord-core';
import type { AccordConfig, InboxPull, InboxRead, PullFacts, Posting, RepoSnapshot } from '@accord-dev/accord-core';
import { gitUserEmail, loadClaimView, sliceKnownIn, ticketOfBranch } from '../load/fs.js';
import { ghRepoOf, ghRepoOfDeclared } from '../load/gh.js';
import { autoStartOff, gitDirsOf, isOff } from '../load/gitdir.js';
import { readInbox } from '../load/pr-inbox.js';
import type { InboxRepo } from '../load/pr-inbox.js';
import type { Claimed } from '../load/pr-inbox-rest.js';
import { heldOf, ledgerHeld, mergeDrafts, remoteSession } from '../load/pr-work.js';
import { ciRun, claudeEnv, isLive, processTable, sameSession } from '../load/proc.js';
import { originOf } from '../load/repos.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';
import { branchOf, inClaude, readHoldsFile, worksTicket } from './worktree.js';

/** What the read needs of the caller: the environment for `gh`, and the repository it has loaded, when it has one; `claimRefs` says that it holds the claimed tickets as their branches do. */
export type PrContext = Pick<CommandContext, 'env'> & Partial<Pick<CommandContext, 'root' | 'snapshot' | 'claimRefs'>>;

/**
 * The one config file of the checkout, and the team's say on starting. A config that cannot be read or fails its schema declares no repository, and since nobody can tell what the team set in it, it starts nothing.
 */
function teamConfig(root: string): { config?: AccordConfig; team: Posting['autoStart'] } {
  try {
    const { config } = loadConfig('accord/config.yml', readFileSync(join(root, 'accord', 'config.yml'), 'utf8'));
    return config === undefined ? { team: 'notice' } : { config, team: postingOf(config).autoStart };
  } catch {
    return { team: 'notice' };
  }
}

/** The repositories declared in accord/config.yml that are on github.com, by name. */
function declaredRepos(config: AccordConfig | undefined): InboxRepo[] {
  return Object.keys(config?.repos ?? {})
    .sort()
    .flatMap((name) => {
      const slug = ghRepoOfDeclared(config, name);
      return slug === undefined ? [] : [{ name, slug }];
    });
}

/**
 * The slice a claim branch's pull request is, on a sliced ticket: the first slice of this repository, once each of its tasks is recorded done. Such a pull request opens after the slice's own verify, while the
 * ticket as a whole may still be at build; one opened earlier is no slice pull request yet.
 */
function builtFirstSlice(snapshot: RepoSnapshot, id: string): number | undefined {
  const work = workOf(snapshot, id);
  const slices = work?.plan?.slices ?? [];
  const n = firstMainSlice(slices);
  const tasks = slices.find((s) => s.n === n)?.tasks ?? [];
  return tasks.length > 0 && tasks.every((t) => Object.hasOwn(work?.ledger?.done ?? {}, String(t))) ? n : undefined;
}

/** The ticket, the slice of it, and its lane and stage, that the head branch of a pull request works. In a declared repository a slice branch counts only for a slice the plan places there. */
function factsOf(pull: Pick<InboxPull, 'head' | 'repo'>, snapshot: RepoSnapshot): PullFacts {
  const { repo } = pull;
  const known = repo === undefined ? sliceKnownIn(snapshot) : (i: string, n: number): boolean => workOf(snapshot, i)?.plan?.slices?.some((s) => s.n === n && s.repo === repo) === true;
  const id = ticketOfBranch(pull.head, snapshot.branchTemplates ?? [DEFAULT_BRANCH_TEMPLATE], (i) => Object.hasOwn(snapshot.tickets, i), snapshot.config, known);
  // a branch may read as an id no ticket holds, which is text from outside: only a ticket of this repository is named
  if (id === undefined || !Object.hasOwn(snapshot.tickets, id)) return {};
  const ticket = snapshot.tickets[id];
  const branch = sliceOfBranch(pull.head);
  // in a declared repository only a slice branch is a slice: the claim branch is this repository's
  const slice = branch?.id === id ? branch.n : repo === undefined && branch === undefined ? builtFirstSlice(snapshot, id) : undefined;
  const lane = ticket.frontmatter?.lane;
  const stage = progressOf(snapshot, ticket)?.stage;
  return { ticket: id, ...(slice === undefined ? {} : { slice }), ...(lane === undefined ? {} : { lane }), ...(stage === undefined ? {} : { stage }) };
}

/**
 * False when the clone's own config names github.com nowhere. `originOf` reads that one file, without the files it includes, so such a clone has no origin there and no git process is needed to say so: a dashboard
 * and a typed command on another host, or with no origin, start none. A file that cannot be read leaves the answer to git.
 */
function mayBeOnGitHub(root: string): boolean {
  try {
    const common = gitDirsOf(root)?.commonDir;
    return common === undefined || /github\.com/i.test(readFileSync(join(common, 'config'), 'utf8'));
  } catch {
    return true;
  }
}

/**
 * Whether a live session other than this one holds `ticket`. This session's own hold is told by its marker, or by the claude process that took it. The process table costs seconds on Windows, so it is read only
 * when another marker holds the ticket.
 */
function heldElsewhere(env: NodeJS.ProcessEnv, root: string, marker: string | undefined, ticket: string): boolean {
  const holds = readHoldsFile(root);
  const hold = Object.hasOwn(holds, ticket) ? holds[ticket] : undefined;
  if (hold === undefined || hold.marker === marker) return false;
  const table = processTable();
  if (!isLive(hold, table)) return false;
  const claude = claudeEnv(env);
  const own = claude === undefined ? undefined : table.find((row) => row.pid === claude.pid);
  return own === undefined || !sameSession(hold, { marker: marker ?? '', pid: own.pid, start: own.start });
}

/**
 * The line that says which pull request this session handles, for a Claude Code session alone: it tells an agent something, so a person at a terminal gets the plain lines. Any trouble leaves the line out and keeps
 * the others.
 */
function startLines(env: NodeJS.ProcessEnv, root: string, team: Posting['autoStart'], read: InboxRead, of: (pull: InboxPull) => PullFacts, snapshot: () => RepoSnapshot): string[] {
  const session = inClaude(env);
  if (session === undefined) return [];
  try {
    const { marker } = session;
    const working = (): string | undefined => {
      const works = worksTicket(root, marker, snapshot(), root);
      return works === undefined ? undefined : (works.id ?? '');
    };
    // the person's own switch turns a start into a notice; accord switched off starts nothing either, in a session that reads the lines because it was asked to, and nor does a CI run, where nobody is there to stop it;
    // a cloud session is a host the person set up to run alone, whatever CI says there
    const { start } = startOf(read, { of, working, heldElsewhere: (ticket) => heldElsewhere(env, root, marker, ticket), team, person: autoStartOff(root) || isOff(root) || (ciRun(env) && !remoteSession(env)) ? 'off' : 'start' });
    return start === undefined ? [] : [startLine(start.pull.number, start.ticket)];
  } catch {
    return [];
  }
}

/**
 * What stands for "own" where GitHub names no account: a head branch of a ticket that `git config user.email` claimed. Undefined when no ticket is claimed by it, since then no pull request can be told as the
 * person's.
 */
function claimedBy(root: string, claims: () => Readonly<Record<string, string>>, snapshot: () => RepoSnapshot): ReturnType<Claimed> {
  const email = gitUserEmail(root).toLowerCase();
  const mine = new Set(email === '' ? [] : Object.entries(claims()).flatMap(([id, by]) => (by.toLowerCase() === email ? [id] : [])));
  if (mine.size === 0) return undefined;
  return (pull) => {
    const { ticket } = factsOf(pull, snapshot());
    return ticket !== undefined && mine.has(ticket);
  };
}

const NO_ACCOUNT = 'GitHub names no account here';
const NO_OWN = `${NO_ACCOUNT} and no ticket is claimed by your git user.email`;

/**
 * The lines for the repository at `root`, read within `limitMs`, of which `gh` gets what the git reads before it leave. No `gh` call is made when the team set `review.auto_start` to off or its origin is not a github.com repository. `failed` is why a read that was made gave nothing, for the one place that says so;
 * it is left out when `gh` is not installed, which is no trouble to report.
 */
export function prLines(ctx: PrContext, root: string, limitMs: number): { lines: string[]; failed?: string } {
  try {
    const until = Date.now() + limitMs;
    const { config, team } = teamConfig(root);
    // off means that accord asks GitHub nothing by itself; a command somebody types reads as before
    if (team === 'off') return { lines: [] };
    const origin = mayBeOnGitHub(root) ? originOf(root) : undefined;
    const repo = origin === undefined ? undefined : ghRepoOf(origin);
    if (repo === undefined) return { lines: [] };
    let view: ReturnType<typeof loadClaimView>['view'] | undefined;
    const claimView = (): ReturnType<typeof loadClaimView>['view'] => (view ??= loadClaimView(root).view);
    // a stage is read where the ticket is worked: a checkout's own files do not hold the records of a ticket worked on its branch elsewhere, so only a claim view is taken as it was loaded
    let loaded: RepoSnapshot | undefined = root === ctx.root && ctx.claimRefs !== undefined ? ctx.snapshot : undefined;
    const snapshot = (): RepoSnapshot => (loaded ??= loadSnapshot(claimView()));
    const claimed = (): ReturnType<Claimed> => claimedBy(root, () => claimView().claims ?? {}, snapshot);
    const declared = declaredRepos(config);
    const left = until - Date.now();
    // the runner takes a limit of 0 for none, so nothing is asked once the time is gone
    if (left <= 0) return { lines: [], failed: 'no time was left to ask GitHub' };
    const got = readInbox(root, ctx.env, { repos: [{ slug: repo }, ...declared], limitMs: left, claimed });
    if (got === undefined) return { lines: [] };
    if (!('read' in got)) return got.missing ? { lines: [] } : { lines: [], failed: got.failed };
    // set by a cloud session: there it is a line of every read, elsewhere the dashboard alone says it
    const cloud = remoteSession(ctx.env);
    if (got.untold === 'all') return cloud ? { lines: [`pull requests: not read (${NO_OWN})`] } : { lines: [], failed: NO_OWN };
    const unasked = got.untold === 'reviews' && cloud ? [`review requests: not read (${NO_ACCOUNT})`] : [];
    let held: ReturnType<typeof heldOf> | undefined;
    const asked = new Map<InboxPull, PullFacts>();
    const facts = (pull: InboxPull): PullFacts => {
      const before = asked.get(pull);
      if (before !== undefined) return before;
      let known = factsOf(pull, snapshot());
      // what the record holds is kept by the pull request's repository, so two of them with one number stay apart
      const slug = pull.repo === undefined ? repo : declared.find((r) => r.name === pull.repo)?.slug;
      const local = (held ??= heldOf(root)).get(`${slug}#${pull.number}`.toLowerCase());
      // a ledger keeps a draft on the branch of its pull request, and one of another repository on the ticket's claim branch
      const pushed =
        known.ticket === undefined || slug === undefined
          ? undefined
          : ledgerHeld(root, known.ticket, [pull.repo === undefined ? pull.head : branchOf(snapshot(), known.ticket)], pull.number, pull.repo === undefined ? undefined : slug);
      const dismissed = [...(local?.dismissed ?? []), ...(pushed?.dismissed ?? [])];
      known = { ...known, held: undismissed(mergeDrafts(local?.held ?? [], pushed?.drafts ?? []), dismissed).map((draft) => draft.keys), dismissed };
      asked.set(pull, known);
      return known;
    };
    return { lines: [...inboxLines(got.read, facts), ...unasked, ...startLines(ctx.env, root, team, got.read, facts, snapshot)] };
  } catch {
    return { lines: [] };
  }
}
