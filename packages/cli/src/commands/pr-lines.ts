// The lines that name the pull requests waiting for the person: the repository from the origin of the folder and the declared ones from its config, the one read, the ticket of each head branch, and core's rule and wording. It fails open: any trouble gives no
// line, so a pull request read never changes how a session goes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_BRANCH_TEMPLATE, inboxLines, loadConfig, loadSnapshot, workOf } from '@accord-dev/accord-core';
import type { InboxPull, PullFacts, RepoSnapshot } from '@accord-dev/accord-core';
import { loadFromFs, sliceKnownIn, ticketOfBranch } from '../load/fs.js';
import { ghRepoOf, ghRepoOfDeclared } from '../load/gh.js';
import { gitDirsOf } from '../load/gitdir.js';
import { readInbox } from '../load/pr-inbox.js';
import type { InboxRepo } from '../load/pr-inbox.js';
import { originOf } from '../load/repos.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';

/** What the read needs of the caller: the environment for `gh`, and the repository it has loaded, when it has one. */
export type PrContext = Pick<CommandContext, 'env'> & Partial<Pick<CommandContext, 'root' | 'snapshot'>>;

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

/** The ticket, and the slice of it, that the head branch of a pull request works. In a declared repository a slice branch counts only for a slice the plan places there. */
function factsOf(pull: InboxPull, snapshot: RepoSnapshot): PullFacts {
  const { repo } = pull;
  const known = repo === undefined ? sliceKnownIn(snapshot) : (i: string, n: number): boolean => workOf(snapshot, i)?.plan?.slices?.some((s) => s.n === n && s.repo === repo) === true;
  const id = ticketOfBranch(pull.head, snapshot.branchTemplates ?? [DEFAULT_BRANCH_TEMPLATE], (i) => Object.hasOwn(snapshot.tickets, i), snapshot.config, known);
  // a branch may read as an id no ticket holds, which is text from outside: only a ticket of this repository is named
  if (id === undefined || !Object.hasOwn(snapshot.tickets, id)) return {};
  const slice = sliceOfBranch(pull.head);
  return slice?.id === id ? { ticket: id, slice: slice.n } : { ticket: id };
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
    const got = readInbox(root, ctx.env, { repos: [{ slug: repo }, ...declaredRepos(root)], limitMs });
    if (got === undefined) return { lines: [] };
    if (!('read' in got)) return got.missing ? { lines: [] } : { lines: [], failed: got.failed };
    let snapshot: RepoSnapshot | undefined = root === ctx.root ? ctx.snapshot : undefined;
    return { lines: inboxLines(got.read, (pull) => factsOf(pull, (snapshot ??= loadSnapshot(loadFromFs(root))))) };
  } catch {
    return { lines: [] };
  }
}
