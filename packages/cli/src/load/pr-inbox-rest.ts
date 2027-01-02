// The waiting pull requests over REST, for a session GitHub refuses GraphQL, as a Claude Code cloud session is: the open pull requests of each repository, then every review and comment of each own one, into the
// structure of the GraphQL read. `pullOf` gives the head and base of one pull request either way. REST does not say whether a thread is resolved, so every thread's state is unknown. The calls share the time limit of the place that asks, and what was not read in it is named: half a
// list is never taken for a quiet one.
import { feedbackOf, PULLS_READ } from '@accord-dev/accord-core';
import type { InboxPull, InboxRead, PrItem } from '@accord-dev/accord-core';
import { forbidden, ghFirstLine, ghRun, graphqlRefused } from './gh.js';
import { loginOf, readLists, rows } from './pr-feedback.js';
import { selvesOf } from './pr-work.js';
import type { InboxRepo } from './pr-inbox.js';

/** The most own pull requests whose feedback is read: each takes three calls at least. */
const OWN_READ = 5;

const LIST_JQ = '.[] | {number, draft: (.draft // false), head: .head.ref, sha: .head.sha, from: (.head.repo.full_name // ""), author: (.user.login // ""), asked: [.requested_reviewers[]?.login]}';

/** Tells the own pull requests by their head branch where GitHub names no account; undefined when that cannot be told either. */
export type Claimed = () => ((pull: Pick<InboxPull, 'head' | 'repo'>) => boolean) | undefined;

/** What a read could not tell without an account: no pull request at all, or only which ones ask for a review. */
export type Untold = 'all' | 'reviews';

class Late extends Error {}
const late = (e: unknown): boolean => e instanceof Late || (e as { code?: unknown }).code === 'ETIMEDOUT';

function bad(): never {
  throw new Error('gh printed an unexpected answer');
}
const text = (v: unknown): string => (typeof v === 'string' ? v : bad());
const flag = (v: unknown): boolean => (typeof v === 'boolean' ? v : bad());
const whole = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : bad());
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text) : bad());

type Place = Pick<InboxPull, 'number' | 'repo' | 'link'>;
const placeOf = ({ number, repo, link }: Place): Place => ({ number, ...(repo === undefined ? {} : { repo, link }) });

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The items of one pull request as the rules read them. */
function itemsOf(gh: (args: string[]) => string, slug: string, pull: InboxPull, viewer: string, selves: readonly string[]): PrItem[] {
  const { threads, reviews, comments } = feedbackOf({ repo: slug, number: pull.number, head: pull.headOid, state: 'open', ...readLists(gh, slug, pull.number), threads: [] }, viewer, selves);
  return [...threads.map((t) => t.item), ...reviews.map((r) => r.item), ...comments.map((c) => c.item)];
}

/**
 * The read of `repos` (this repository first), over by `deadline`. Own pull requests are those the account `gh` acts as opened; where GitHub refuses to name it, those on a branch `claimed` tells. Review requests are
 * those that name the account; a request to a team is not seen.
 */
export function readInboxRest(
  root: string,
  env: NodeJS.ProcessEnv,
  opts: { repos: readonly InboxRepo[]; deadline: number; claimed?: Claimed },
): { read: InboxRead; untold?: Untold } | { failed: string; missing: boolean } {
  const gh = (args: string[]): string => {
    const left = opts.deadline - Date.now();
    // a limit of zero would be no limit at all
    if (left <= 0) throw new Late('the time for the read ran out');
    return ghRun(root, args, env, undefined, left);
  };
  try {
    let viewer = '';
    let claimed: ReturnType<Claimed>;
    try {
      viewer = loginOf(gh(['api', 'user', '--jq', '.login']));
    } catch (e) {
      if (!forbidden(e)) throw e;
      claimed = opts.claimed?.();
      if (claimed === undefined) return { read: { viewer, mine: [], asked: [], mineCut: false, askedCut: false }, untold: 'all' };
    }

    const own: { slug: string; pull: InboxPull }[] = [];
    const asked: Place[] = [];
    const unreadRepos: string[] = [];
    for (const [i, { slug, name }] of opts.repos.entries()) {
      let listed: ReturnType<typeof rows>;
      try {
        listed = rows(gh(['api', `repos/${slug}/pulls?state=open&sort=updated&direction=desc&per_page=100`, '--paginate', '--jq', LIST_JQ]));
      } catch (e) {
        // without this repository's list there is nothing to show; a declared one that is refused or slow costs its own lines alone
        if (i === 0) throw e;
        unreadRepos.push(name ?? slug);
        continue;
      }
      for (const row of listed) {
        const number = whole(row.number);
        const place: Place = name === undefined ? { number } : { number, repo: name, link: `https://github.com/${slug}/pull/${number}` };
        const cross = !same(text(row.from), slug);
        const pull: InboxPull = { ...place, head: text(row.head), headOid: text(row.sha), draft: flag(row.draft), cross, items: [], cut: false };
        const author = text(row.author);
        const requested = texts(row.asked);
        // a branch of a fork is somebody else's, whatever its name says
        if (viewer === '' ? !cross && claimed?.(pull) === true : same(author, viewer)) own.push({ slug, pull });
        else if (viewer !== '' && requested.some((login) => same(login, viewer))) asked.push(place);
      }
    }

    const mine: InboxPull[] = [];
    const unread: Place[] = [];
    let out = false;
    for (const [i, { slug, pull }] of own.entries()) {
      if (i >= OWN_READ || out) {
        unread.push(placeOf(pull));
        continue;
      }
      try {
        mine.push({ ...pull, items: itemsOf(gh, slug, pull, viewer, selvesOf(root, pull.head)) });
      } catch (e) {
        // a declared repository may refuse its feedback too, and only a read that ran out of time stops the ones after it
        if (late(e)) out = true;
        else if (pull.repo === undefined) throw e;
        unread.push(placeOf(pull));
      }
    }

    const read: InboxRead = { viewer, mine, asked: asked.slice(0, PULLS_READ), mineCut: false, askedCut: asked.length > PULLS_READ, ...(unread.length === 0 ? {} : { unread }), ...(unreadRepos.length === 0 ? {} : { unreadRepos }) };
    return { read, ...(viewer === '' ? { untold: 'reviews' as const } : {}) };
  } catch (e) {
    return { failed: ghFirstLine(e), missing: (e as { code?: unknown }).code === 'ENOENT' };
  }
}

/** The four refs of a pull request under the names `gh pr view` gives them. */
const REFS_JQ = '{headRefName: .head.ref, headRefOid: .head.sha, baseRefName: .base.ref, baseRefOid: .base.sha}';

/**
 * Head and base of pull request `n`: as `gh pr view` names them for this checkout, or, where GitHub refuses GraphQL, over REST from `repo()`, the `<owner>/<repo>` of the checkout's origin, asked only then. The
 * values are the caller's to check. Throws what `gh` throws, and for an answer that holds no JSON object.
 */
export function pullOf(root: string, env: NodeJS.ProcessEnv, repo: () => string | undefined, n: string): Record<string, unknown> {
  try {
    return JSON.parse(ghRun(root, ['pr', 'view', n, '--json', 'headRefName,headRefOid,baseRefName,baseRefOid'], env)) as Record<string, unknown>;
  } catch (e) {
    const slug = graphqlRefused(e) ? repo() : undefined;
    if (slug === undefined) throw e;
    return rows(ghRun(root, ['api', `repos/${slug}/pulls/${n}`, '--jq', REFS_JQ], env))[0] ?? bad();
  }
}
