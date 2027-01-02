// The lines that name the pull requests waiting for the person: the repository from the origin of the folder and the declared ones from its config, the one read, the ticket of each head branch, the replies that wait
// for the owner's yes and the items whose draft the owner rejected, and core's rule and wording. It fails open: any trouble gives no line, so a pull request read never changes how a session goes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_BRANCH_TEMPLATE, firstMainSlice, inboxLines, loadConfig, loadSnapshot, progressOf, workOf } from '@accord-dev/accord-core';
import type { InboxPull, PullFacts, RepoSnapshot } from '@accord-dev/accord-core';
import { loadClaimView, sliceKnownIn, ticketOfBranch } from '../load/fs.js';
import { ghRepoOf, ghRepoOfDeclared } from '../load/gh.js';
import { gitDirsOf } from '../load/gitdir.js';
import { readInbox } from '../load/pr-inbox.js';
import type { InboxRepo } from '../load/pr-inbox.js';
import { heldOf } from '../load/pr-work.js';
import { originOf } from '../load/repos.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';

/** What the read needs of the caller: the environment for `gh`, and the repository it has loaded, when it has one; `claimRefs` says that it holds the claimed tickets as their branches do. */
export type PrContext = Pick<CommandContext, 'env'> & Partial<Pick<CommandContext, 'root' | 'snapshot' | 'claimRefs'>>;

/** The repositories declared in accord/config.yml that are on github.com, by name. A config that cannot be read or fails its schema declares none. */
function declaredRepos(root: string): InboxRepo[] {
  let config;
  try {
    config = loadConfig('accord/config.yml', readFileSync(join(root, 'accord', 'config.yml'), 'utf8')).config;
  } catch {
    return [];
  }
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
function factsOf(pull: InboxPull, snapshot: RepoSnapshot): PullFacts {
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
 * The lines for the repository at `root`, read within `limitMs`. No `gh` call is made when its origin is not a github.com repository. `failed` is why a read that was made gave nothing, for the one place that says so;
 * it is left out when `gh` is not installed, which is no trouble to report.
 */
export function prLines(ctx: PrContext, root: string, limitMs: number): { lines: string[]; failed?: string } {
  try {
    const origin = mayBeOnGitHub(root) ? originOf(root) : undefined;
    const repo = origin === undefined ? undefined : ghRepoOf(origin);
    if (repo === undefined) return { lines: [] };
    const declared = declaredRepos(root);
    const got = readInbox(root, ctx.env, { repos: [{ slug: repo }, ...declared], limitMs });
    if (got === undefined) return { lines: [] };
    if (!('read' in got)) return got.missing ? { lines: [] } : { lines: [], failed: got.failed };
    // a stage is read where the ticket is worked: a checkout's own files do not hold the records of a ticket worked on its branch elsewhere, so only a claim view is taken as it was loaded
    let snapshot: RepoSnapshot | undefined = root === ctx.root && ctx.claimRefs !== undefined ? ctx.snapshot : undefined;
    let held: ReturnType<typeof heldOf> | undefined;
    const facts = (pull: InboxPull): PullFacts => {
      const known = factsOf(pull, (snapshot ??= loadSnapshot(loadClaimView(root).view)));
      // what the record holds is kept by the pull request's repository, so two of them with one number stay apart
      const slug = pull.repo === undefined ? repo : declared.find((r) => r.name === pull.repo)?.slug;
      return { ...known, ...(held ??= heldOf(root)).get(`${slug}#${pull.number}`.toLowerCase()) };
    };
    return { lines: inboxLines(got.read, facts) };
  } catch {
    return { lines: [] };
  }
}
