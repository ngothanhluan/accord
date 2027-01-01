// The answers of a fake `gh` for the one read that finds the pull requests waiting for the person: the JSON `gh api graphql` prints for the query of load/pr-inbox.ts once its `--jq` filter has turned every review body into
// a boolean. The tests intercept `node:child_process` themselves (vi.mock is hoisted per file) and hand the interception the function `fakeGh` returns.
// `restGh` answers the same spec as a session GitHub refuses GraphQL would: the REST lists, each row as the `--jq` filter of load/pr-inbox-rest.ts prints it, so one fixture drives both readers.
// `githubRepo` is the sandbox those answers are read in.
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitAll, gitRun, makeLaneRepo } from './repo.js';
import { verifyStage } from './worktree.js';

/** An account as a node names it. `type` is GraphQL's `__typename`; `association` is what GitHub says the account is to the repository. A `null` author is a deleted account. */
export interface Account {
  login: string;
  type?: 'User' | 'Bot';
  association?: string;
}

export const VIEWER: Account = { login: 'me', association: 'OWNER' };
export const COLLEAGUE: Account = { login: 'dana', association: 'COLLABORATOR' };
export const STRANGER: Account = { login: 'passer-by', association: 'NONE' };

const noted = (id: number, by: Account | null, at: string): Record<string, unknown> => ({
  databaseId: id,
  author: by === null ? null : { login: by.login, __typename: by.type ?? 'User' },
  authorAssociation: by?.association ?? 'NONE',
  createdAt: at,
});

export interface ThreadSpec {
  /** The id of the thread's first comment; `replies` follow it, oldest first. */
  id: number;
  by: Account | null;
  at?: string;
  replies?: CommentSpec[];
  /** How many comments GitHub counts, when the page of the newest ones does not hold them all: the nodes of the page are then the replies alone. */
  total?: number;
  resolved?: boolean;
  outdated?: boolean;
}

export interface ReviewSpec {
  id: number;
  by: Account | null;
  at?: string;
  state?: string;
  body?: boolean;
}

export interface CommentSpec {
  id: number;
  by: Account | null;
  at?: string;
}

export interface PullSpec {
  number: number;
  /** The `nameWithOwner` GitHub gives for its repository; the repository of `ORIGIN` when left out. */
  repo?: string;
  head?: string;
  draft?: boolean;
  cross?: boolean;
  threads?: ThreadSpec[];
  reviews?: ReviewSpec[];
  comments?: CommentSpec[];
  /** What GitHub counts, when a page was cut; the nodes listed are the page. */
  totals?: { threads?: number; reviews?: number; comments?: number };
  /** Extra fields of the node the query never asks for, such as a title: nothing of them may be printed. */
  extra?: Record<string, unknown>;
}

const AT = '2026-12-20T10:00:00Z';
const HERE = 'acme/app';

const list = (nodes: unknown[], total: number | undefined): Record<string, unknown> => ({ totalCount: total ?? nodes.length, nodes });

function node(p: PullSpec): Record<string, unknown> {
  const threads = (p.threads ?? []).map((t) => ({
    id: `PRRT_${t.id}`,
    isResolved: t.resolved ?? false,
    isOutdated: t.outdated ?? false,
    first: { nodes: [noted(t.id, t.by, t.at ?? AT)] },
    last: list(
      [...(t.total === undefined ? [t] : []), ...(t.replies ?? [])].map((c) => noted(c.id, c.by, c.at ?? AT)),
      t.total,
    ),
  }));
  const reviews = (p.reviews ?? []).map((r) => {
    const { createdAt, ...rest } = noted(r.id, r.by, r.at ?? AT);
    return { ...rest, submittedAt: createdAt, state: r.state ?? 'COMMENTED', body: r.body ?? true };
  });
  const comments = (p.comments ?? []).map((c) => noted(c.id, c.by, c.at ?? AT));
  return {
    number: p.number,
    repository: { nameWithOwner: p.repo ?? HERE },
    isDraft: p.draft ?? false,
    headRefName: p.head ?? `topic-${p.number}`,
    headRefOid: 'a'.repeat(40),
    isCrossRepository: p.cross ?? false,
    reviewThreads: list(threads, p.totals?.threads),
    reviews: list(reviews, p.totals?.reviews),
    comments: list(comments, p.totals?.comments),
    ...(p.extra ?? {}),
  };
}

export interface InboxSpec {
  viewer?: string;
  mine?: PullSpec[];
  /** The pull requests that ask for review: a number is one of the repository of `ORIGIN`. */
  asked?: (number | { number: number; repo: string })[];
  /** What the two searches count, when a page was cut. */
  mineCount?: number;
  askedCount?: number;
}

export function inboxAnswer(spec: InboxSpec = {}): string {
  const mine = (spec.mine ?? []).map(node);
  const asked = (spec.asked ?? []).map((a) => (typeof a === 'number' ? { number: a, repository: { nameWithOwner: HERE } } : { number: a.number, repository: { nameWithOwner: a.repo } }));
  return JSON.stringify({
    data: {
      viewer: { login: spec.viewer ?? VIEWER.login },
      mine: { issueCount: spec.mineCount ?? mine.length, nodes: mine },
      asked: { issueCount: spec.askedCount ?? asked.length, nodes: asked },
    },
  });
}

/** One call of `gh` as the interception saw it: the argument array and the time limit it was run under. */
export interface GhCall {
  args: string[];
  timeout: number | undefined;
}

/** A fake `gh`: `answer` is what the test hands its interception, `calls` every call it saw. An `Error` as the reply is thrown by the interception, as a failed `gh` is. */
export function fakeGh(reply: string | Error): { answer: (args: string[], timeout?: number) => string | Error; calls: GhCall[] } {
  const calls: GhCall[] = [];
  return {
    calls,
    answer: (args, timeout) => {
      calls.push({ args, timeout });
      return reply;
    },
  };
}

/** What `gh api graphql` says in a Claude Code cloud session, which refuses every GraphQL call. */
export const REFUSAL = 'gh: GitHub GraphQL is not available from Claude Code sessions (HTTP 403)\n';

// REST names a bot with `[bot]` behind the login GraphQL gives
const restNoted = (id: number, by: Account | null, at: string): Record<string, unknown> => ({
  id,
  author_association: by?.association ?? 'NONE',
  user: by === null ? null : { login: by.type === 'Bot' ? `${by.login}[bot]` : by.login, type: by.type ?? 'User' },
  created_at: at,
});

const rows = (list: unknown[]): string => list.map((row) => JSON.stringify(row) + '\n').join('');

/** What `restGh` answers where a test wants something else than the spec: `user` and `graphql` in place of the login and the refusal, and `fail` for any call it names. */
export interface RestScript {
  user?: string | Error;
  graphql?: string | Error;
  fail?: (path: string) => Error | undefined;
  /** Called before each answer. */
  seen?: () => void;
}

export function restGh(spec: InboxSpec, script: RestScript = {}): { answer: (args: string[], timeout?: number) => string | Error; calls: GhCall[] } {
  const calls: GhCall[] = [];
  const viewer = spec.viewer ?? VIEWER.login;
  const mine = spec.mine ?? [];
  const asked = (spec.asked ?? []).map((a) => (typeof a === 'number' ? { number: a, repo: HERE } : a));
  const pullsOf = (slug: string): string =>
    rows([
      ...mine
        .filter((p) => (p.repo ?? HERE) === slug)
        .map((p) => ({ number: p.number, draft: p.draft ?? false, head: p.head ?? `topic-${p.number}`, sha: 'a'.repeat(40), from: p.cross === true ? 'somebody/fork' : slug, author: viewer, asked: [], ...(p.extra ?? {}) })),
      ...asked.filter((a) => a.repo === slug).map((a) => ({ number: a.number, draft: false, head: `other-${a.number}`, sha: 'c'.repeat(40), from: slug, author: COLLEAGUE.login, asked: [viewer] })),
    ]);
  const listed = (p: PullSpec, list: string): string => {
    if (list === 'reviews') return rows((p.reviews ?? []).map((r) => {
      const { created_at, ...rest } = restNoted(r.id, r.by, r.at ?? AT);
      return { ...rest, submitted_at: created_at, state: r.state ?? 'COMMENTED', body: (r.body ?? true) ? 'a summary' : '' };
    }));
    if (list === 'inline') return rows((p.threads ?? []).flatMap((t) => [t, ...(t.replies ?? [])].map((c) => ({ ...restNoted(c.id, c.by, c.at ?? AT), in_reply_to_id: c.id === t.id ? null : t.id, body: 'a remark', path: 'src/a.ts', line: 7, original_line: 7 }))));
    return rows((p.comments ?? []).map((c) => ({ ...restNoted(c.id, c.by, c.at ?? AT), body: 'a remark' })));
  };
  const reply = (args: string[]): string | Error => {
    const path = args[1] ?? '';
    const failed = script.fail?.(path);
    if (failed !== undefined) return failed;
    if (path === 'graphql') return script.graphql ?? ghFailed(REFUSAL);
    if (path === 'user') return script.user ?? viewer + '\n';
    const pulls = /^repos\/([^/]+\/[^/]+)\/pulls\?/.exec(path);
    if (pulls !== null) return pullsOf(pulls[1]);
    const one = /^repos\/([^/]+\/[^/]+)\/(pulls|issues)\/(\d+)\/(reviews|comments)$/.exec(path);
    const pull = one === null ? undefined : mine.find((p) => (p.repo ?? HERE) === one[1] && p.number === Number(one[3]));
    if (one === null || pull === undefined) return new Error('unexpected gh call: ' + args.join(' '));
    return listed(pull, one[2] === 'issues' ? 'comments' : one[4] === 'reviews' ? 'reviews' : 'inline');
  };
  return {
    calls,
    answer: (args, timeout) => {
      calls.push({ args, timeout });
      script.seen?.();
      return reply(args);
    },
  };
}

/** What `execFileSync` throws for a `gh` that is not installed, that ran over its limit, or that exited non-zero with `stderr`. */
export const ghMissing = (): Error => Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' });
export const ghTimedOut = (): Error => Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' });
export const ghFailed = (stderr: string): Error => Object.assign(new Error('Command failed: gh api graphql'), { status: 1, stderr });

/** The URL a sandbox of `githubRepo` has for its origin, as its config holds it; git is sent to a local bare repository in its place. */
export const ORIGIN = 'https://github.com/acme/app.git';

/** A lane M ticket T-1 at verify on the default branch of a repository whose origin is ORIGIN. `dirs` takes the folders made, for the caller to remove. */
export function githubRepo(dirs: string[]): string {
  const repo = makeLaneRepo();
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-inbox-remote-')));
  dirs.push(repo, remote);
  commitAll(repo);
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'config', 'user.email', 'fixture@example.invalid');
  gitRun(repo, 'config', 'user.name', 'fixture');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  verifyStage(repo, 'T-1');
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  gitRun(repo, 'remote', 'add', 'origin', ORIGIN);
  gitRun(repo, 'config', `url.${remote.replace(/\\/g, '/')}.insteadOf`, ORIGIN);
  gitRun(repo, 'push', '-q', '-u', 'origin', 'main');
  gitRun(repo, 'remote', 'set-head', 'origin', 'main');
  return repo;
}

/** The local path that stands for ORIGIN in a sandbox of `githubRepo`: an origin set to it is on no GitHub, and everything else of the repository stays. */
export const localOriginOf = (repo: string): string => gitRun(repo, 'config', '--get-regexp', '^url\\..*\\.insteadof$').split('\n')[0].replace(/^url\./, '').replace(/\.insteadof .*$/, '');
