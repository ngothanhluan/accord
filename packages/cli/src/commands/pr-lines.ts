// The lines that name the pull requests waiting for the person: the repository from the origin of the folder, the one read, the ticket of each head branch, and core's rule and wording. It fails open: any trouble gives no
// line, so a pull request read never changes how a session goes.
import { DEFAULT_BRANCH_TEMPLATE, inboxLines, loadSnapshot } from '@accord-dev/accord-core';
import type { InboxPull, PullFacts, RepoSnapshot } from '@accord-dev/accord-core';
import { loadFromFs, sliceKnownIn, ticketOfBranch } from '../load/fs.js';
import { ghRepoOf } from '../load/gh.js';
import { readInbox } from '../load/pr-inbox.js';
import { originOf } from '../load/repos.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';

/** The ticket, and the slice of it, that the head branch of a pull request works. A branch of a fork is not this repository's, whatever its name. */
function factsOf(pull: InboxPull, snapshot: RepoSnapshot): PullFacts {
  if (pull.cross) return {};
  const id = ticketOfBranch(pull.head, snapshot.branchTemplates ?? [DEFAULT_BRANCH_TEMPLATE], (i) => Object.hasOwn(snapshot.tickets, i), snapshot.config, sliceKnownIn(snapshot));
  // a branch may read as an id no ticket holds, which is text from outside: only a ticket of this repository is named
  if (id === undefined || !Object.hasOwn(snapshot.tickets, id)) return {};
  const slice = sliceOfBranch(pull.head);
  return slice?.id === id ? { ticket: id, slice: slice.n } : { ticket: id };
}

/** The lines for the repository at `root`, read within `limitMs`. No `gh` call is made when its origin is not a github.com repository. */
export function prLines(ctx: CommandContext, root: string, limitMs: number): string[] {
  try {
    const origin = originOf(root);
    const repo = origin === undefined ? undefined : ghRepoOf(origin);
    if (repo === undefined) return [];
    const got = readInbox(root, ctx.env, { repos: [repo], limitMs });
    if (got === undefined || !('read' in got)) return [];
    let snapshot: RepoSnapshot | undefined = root === ctx.root ? ctx.snapshot : undefined;
    return inboxLines(got.read, (pull) => factsOf(pull, (snapshot ??= loadSnapshot(loadFromFs(root)))));
  } catch {
    return [];
  }
}
