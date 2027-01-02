// The one read that finds the pull requests waiting for the person: a single GraphQL query through `gh`, turned into the structure core judges. No rule reads the raw answer. Every field is checked, and an answer of any
// other shape is a failed read: half a list is never taken for a quiet one. Where GitHub refuses GraphQL the same structure is read over REST, in what is left of the same time limit.
import { decidingComment, PULLS_READ, shownLogin, whoOf } from '@accord-dev/accord-core';
import type { InboxPull, InboxRead, PrItem } from '@accord-dev/accord-core';
import { ghFirstLine, ghRun, graphqlRefused } from './gh.js';
import { readInboxRest } from './pr-inbox-rest.js';
import type { Claimed, Untold } from './pr-inbox-rest.js';

// Page sizes. A list that is longer than its page is marked as cut, so its count is never printed as complete. Threads, reviews and comments are read from the newest end, which is where what still waits stands.
const THREADS = 50;
const REVIEWS = 30;
const COMMENTS = 30;
// The newest comments of each thread: enough to look behind the bots that answer a thread. A longer page costs no extra request, only a longer answer for the threads that are that long.
const THREAD_COMMENTS = 20;

const WRITTEN = 'databaseId author{login __typename} authorAssociation createdAt';
const QUERY = `query($mine:String!,$asked:String!){
  viewer{login}
  mine:search(query:$mine,type:ISSUE,first:${PULLS_READ}){issueCount nodes{... on PullRequest{
    number repository{nameWithOwner} isDraft headRefName headRefOid isCrossRepository
    reviewThreads(last:${THREADS}){totalCount nodes{isResolved isOutdated first:comments(first:1){nodes{${WRITTEN}}} last:comments(last:${THREAD_COMMENTS}){totalCount nodes{${WRITTEN}}}}}
    reviews(last:${REVIEWS}){totalCount nodes{databaseId state body author{login __typename} authorAssociation submittedAt}}
    comments(last:${COMMENTS}){totalCount nodes{${WRITTEN}}}}}}
  asked:search(query:$asked,type:ISSUE,first:${PULLS_READ}){issueCount nodes{... on PullRequest{number repository{nameWithOwner}}}}
}`;

/** The text of a review leaves `gh` as one boolean, whether it holds any: no title and no comment text ever reaches accord. */
const JQ = '(.data.mine.nodes[]?.reviews?.nodes[]?.body) |= ((. // "") | test("\\\\S"))';

/** A repository the read asks for: its `<owner>/<repo>` from `ghRepoOf`, and the name it is declared under when it is not this one. */
export interface InboxRepo {
  slug: string;
  name?: string;
}

/** What a node says of where it is: nothing for this repository, the declared name and link for another one, and undefined for a repository the read did not ask for. */
type PlaceOf = (node: Json) => Pick<InboxPull, 'number' | 'repo' | 'link'> | undefined;

type Json = Record<string, unknown>;

function bad(): never {
  throw new Error('gh printed an unexpected answer');
}
const object = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : bad());
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : bad());
const text = (v: unknown): string => (typeof v === 'string' ? v : bad());
const flag = (v: unknown): boolean => (typeof v === 'boolean' ? v : bad());
const whole = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : bad());

/** A page of a connection or a search: its nodes, and whether GitHub counts more than it holds. */
function page(v: unknown, counted: 'totalCount' | 'issueCount'): { nodes: unknown[]; cut: boolean } {
  const o = object(v);
  const nodes = array(o.nodes);
  return { nodes, cut: whole(o[counted]) > nodes.length };
}

/** Who wrote a node and when. `author` is null for a deleted account, and `at` is empty for a review that has no date of submission. */
function written(node: Json, viewer: string, date: 'createdAt' | 'submittedAt'): { last: number; who: PrItem['who']; login: string; at: string } {
  const author = node.author === null ? null : object(node.author);
  const login = author === null ? '' : text(author.login);
  const who = whoOf(author === null ? null : { login, bot: text(author.__typename) === 'Bot', association: text(node.authorAssociation) }, viewer);
  return { last: whole(node.databaseId), who, login: shownLogin(login), at: node[date] === null ? '' : text(node[date]) };
}

/** A review thread as one item, or undefined for a thread that holds no comment. Its author and time come from the comment that decides it, `last` from its newest one. */
function threadOf(v: unknown, viewer: string): PrItem | undefined {
  const o = object(v);
  const [first] = array(object(o.first).nodes);
  const read = page(o.last, 'totalCount');
  const newest = read.nodes.map((n) => written(object(n), viewer, 'createdAt'));
  const latest = newest.at(-1);
  if (first === undefined || latest === undefined) return undefined;
  const opener = written(object(first), viewer, 'createdAt');
  return { kind: 'thread', ref: `discussion_r${opener.last}`, ...decidingComment(newest, opener, read.cut), last: latest.last, resolved: flag(o.isResolved), outdated: flag(o.isOutdated) };
}

function reviewOf(v: unknown, viewer: string): PrItem {
  const o = object(v);
  const by = written(o, viewer, 'submittedAt');
  return { kind: 'review', ref: `pullrequestreview-${by.last}`, ...by, state: text(o.state), hasText: flag(o.body) };
}

function commentOf(v: unknown, viewer: string): PrItem {
  const by = written(object(v), viewer, 'createdAt');
  return { kind: 'comment', ref: `issuecomment-${by.last}`, ...by };
}

/** The answer's name of a repository is only looked up among the repositories asked for, by lower case; the name and the link given on are the declared ones. */
function placeIn(repos: ReadonlyMap<string, InboxRepo>): PlaceOf {
  return (node) => {
    const number = whole(node.number);
    const found = repos.get(text(object(node.repository).nameWithOwner).toLowerCase());
    if (found === undefined) return undefined;
    return found.name === undefined ? { number } : { number, repo: found.name, link: `https://github.com/${found.slug}/pull/${number}` };
  };
}

function pullOf(v: unknown, viewer: string, placeOf: PlaceOf): InboxPull | undefined {
  const o = object(v);
  const place = placeOf(o);
  if (place === undefined) return undefined;
  const threads = page(o.reviewThreads, 'totalCount');
  const reviews = page(o.reviews, 'totalCount');
  const comments = page(o.comments, 'totalCount');
  return {
    ...place,
    head: text(o.headRefName),
    headOid: text(o.headRefOid),
    draft: flag(o.isDraft),
    cross: flag(o.isCrossRepository),
    items: [
      ...threads.nodes.map((n) => threadOf(n, viewer)).filter((i) => i !== undefined),
      ...reviews.nodes.map((n) => reviewOf(n, viewer)),
      ...comments.nodes.map((n) => commentOf(n, viewer)),
    ],
    cut: threads.cut || reviews.cut || comments.cut,
  };
}

/** The parser quotes what it could not read, and that is text from GitHub, so its message is replaced. */
function parsed(answer: string): unknown {
  try {
    return JSON.parse(answer);
  } catch {
    return bad();
  }
}

function readOf(answer: string, placeOf: PlaceOf): InboxRead {
  const top = object(parsed(answer));
  // GraphQL can answer with part of the data beside its errors
  if (top.errors !== undefined) bad();
  const data = object(top.data);
  const viewer = text(object(data.viewer).login);
  const mine = page(data.mine, 'issueCount');
  const asked = page(data.asked, 'issueCount');
  return {
    viewer,
    mine: mine.nodes.map((n) => pullOf(n, viewer, placeOf)).filter((p) => p !== undefined),
    asked: asked.nodes.map((n) => placeOf(object(n))).filter((p) => p !== undefined),
    mineCut: mine.cut,
    askedCut: asked.cut,
  };
}

/**
 * The pull requests of `repos` (this repository first; one named twice is asked for once, as the first) that the person wrote, with their feedback, and those that ask for their review: one `gh` call, not retried, bounded by `limitMs`. Undefined
 * with no call when `repos` is empty; `failed` holds the first line of why, and `missing` is true when `gh` is not installed. Only a refusal of GraphQL itself leads to REST reads; `claimed` stands for "own" there
 * when GitHub names no account, and `untold` says what could then not be told.
 */
export function readInbox(
  root: string,
  env: NodeJS.ProcessEnv,
  opts: { repos: readonly InboxRepo[]; limitMs: number; claimed?: Claimed },
): { read: InboxRead; untold?: Untold } | { failed: string; missing: boolean } | undefined {
  if (opts.repos.length === 0) return undefined;
  const repos = new Map<string, InboxRepo>();
  for (const r of opts.repos) if (!repos.has(r.slug.toLowerCase())) repos.set(r.slug.toLowerCase(), r);
  const where = [...repos.values()].map((r) => `repo:${r.slug}`).join(' ');
  // `-f` sends each value as it stands; `-F` would convert types and read `@file`
  const args = ['api', 'graphql', '-f', `mine=${where} is:pr is:open author:@me`, '-f', `asked=${where} is:pr is:open review-requested:@me`, '-f', `query=${QUERY}`, '--jq', JQ];
  const deadline = Date.now() + opts.limitMs;
  try {
    return { read: readOf(ghRun(root, args, env, undefined, opts.limitMs), placeIn(repos)) };
  } catch (e) {
    if (graphqlRefused(e)) return readInboxRest(root, env, { repos: [...repos.values()], deadline, claimed: opts.claimed });
    return { failed: ghFirstLine(e), missing: (e as { code?: unknown }).code === 'ENOENT' };
  }
}
