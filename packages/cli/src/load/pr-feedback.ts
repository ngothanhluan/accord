// Every review, inline comment, conversation comment and thread state of one pull request. The bodies come from REST, which also works where GraphQL is refused; only the thread states need GraphQL, and a refusal of
// GraphQL itself leaves each of them unknown. Every list is read to its last page, each line is checked, and any other call or line that fails makes the whole read fail: half a list is never taken for the whole one.
import { feedbackOf, FULL_SHA } from '@accord-dev/accord-core';
import type { Author, FeedbackReview, PrFeedback, RawFeedback, RawInline, RawNote, RawReview, RawThread } from '@accord-dev/accord-core';
import { forbidden, ghFirstLine, ghRun, graphqlRefused } from './gh.js';
import { selvesOf } from './pr-work.js';

// `--jq` prints one object per line, page after page; only the fields read are asked for
const WRITTEN = 'author_association, user: (if .user == null then null else {login: .user.login, type: .user.type} end)';
const PULL_JQ = '{number: .number, state: .state, merged: (.merged // false), head: .head.sha, author: (.user.login // ""), branch: .head.ref, from: (.head.repo.full_name // "")}';
const REVIEWS_JQ = `.[] | {id, state, body, submitted_at, ${WRITTEN}}`;
const INLINE_JQ = `.[] | {id, in_reply_to_id, body, path, line, original_line, created_at, ${WRITTEN}}`;
const COMMENTS_JQ = `.[] | {id, body, created_at, ${WRITTEN}}`;
const THREADS_JQ = '.data.repository.pullRequest.reviewThreads.nodes[] | {id, isResolved, isOutdated, viewerCanResolve, first: .comments.nodes[0].databaseId}';

/** `gh api graphql --paginate` follows `pageInfo` with `$endCursor`. The number is written into the query, since a typed variable would need `-F`, which reads `@file`; it is digits only. */
const threadsQuery = (n: number): string => `query($owner:String!,$name:String!,$endCursor:String){
  repository(owner:$owner,name:$name){pullRequest(number:${n}){
    reviewThreads(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{id isResolved isOutdated viewerCanResolve comments(first:1){nodes{databaseId}}}}
  }}
}`;

type Json = Record<string, unknown>;

function bad(): never {
  throw new Error('gh printed an unexpected answer');
}
const object = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : bad());
const text = (v: unknown): string => (typeof v === 'string' ? v : bad());
const flag = (v: unknown): boolean => (typeof v === 'boolean' ? v : bad());
const whole = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : bad());
/** A value GitHub leaves out or answers null for: a review or a comment with no text, a comment on a whole file, a review not yet submitted. */
const absent = <T>(v: unknown, read: (v: unknown) => T): T | undefined => (v === null || v === undefined ? undefined : read(v));

/** One object per line. The parser quotes what it could not read, and that is text from GitHub, so its message is replaced. */
export function rows(answer: string): Json[] {
  return answer
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        return bad();
      }
      return object(value);
    });
}

/** The login `gh` acts as: one line of a login's characters, anything else is a failed read. */
export function loginOf(answer: string): string {
  const login = answer.trim();
  return /^[A-Za-z0-9._[\]-]{1,100}$/.test(login) ? login : bad();
}

function authorOf(row: Json): Author | null {
  if (row.user === null) return null;
  const user = object(row.user);
  return { login: text(user.login), bot: text(user.type) === 'Bot', association: text(row.author_association) };
}

const noteOf = (row: Json, date: 'created_at' | 'submitted_at'): RawNote => ({ id: whole(row.id), author: authorOf(row), at: absent(row[date], text) ?? '', body: absent(row.body, text) ?? '' });

function inlineOf(row: Json): RawInline {
  const replyTo = absent(row.in_reply_to_id, whole);
  // an outdated comment has no line in today's diff and keeps the one it was written on
  const line = absent(row.line, whole) ?? absent(row.original_line, whole);
  return { ...noteOf(row, 'created_at'), ...(replyTo === undefined ? {} : { replyTo }), path: text(row.path), ...(line === undefined ? {} : { line }) };
}

const reviewOf = (row: Json): RawReview => ({ ...noteOf(row, 'submitted_at'), state: text(row.state) });

/** A thread that holds no comment answers null for its first one, and has nothing to be joined with. */
function threadStates(answer: string): RawThread[] {
  return rows(answer).flatMap((row) => {
    const id = text(row.id);
    return row.first === null ? [] : [{ id, first: whole(row.first), resolved: flag(row.isResolved), outdated: flag(row.isOutdated), canResolve: flag(row.viewerCanResolve) }];
  });
}

/** Every review, inline comment and conversation comment of one pull request over REST, each list to its last page. Throws what `gh` throws, and for a line of another shape. */
export function readLists(gh: (args: string[]) => string, repo: string, n: number): Pick<RawFeedback, 'reviews' | 'inline' | 'comments'> {
  const list = (path: string, jq: string): Json[] => rows(gh(['api', `repos/${repo}/${path}`, '--paginate', '--jq', jq]));
  const reviews = list(`pulls/${n}/reviews`, REVIEWS_JQ).map(reviewOf);
  const inline = list(`pulls/${n}/comments`, INLINE_JQ).map(inlineOf);
  const comments = list(`issues/${n}/comments`, COMMENTS_JQ).map((row) => noteOf(row, 'created_at'));
  return { reviews, inline, comments };
}

/** What the same read says about the pull request itself: who `gh` acts as, who opened it, and the branch and repository its head is on. `author` and `from` are empty for a deleted account or repository. */
export interface PullRead {
  viewer: string;
  author: string;
  branch: string;
  from: string;
}

/**
 * The feedback of pull request `n` of `repo` (`<owner>/<repo>` that passed the checks of a link or of `ghRepoOf`), or the first line of why it was not read. Reads only. `noGraphql` says that GitHub refused the
 * thread states; there a refusal to name the account is gone on without too, with `viewer` empty.
 */
export function readFeedback(root: string, env: NodeJS.ProcessEnv, repo: string, n: number): { feedback: PrFeedback; pull: PullRead; noGraphql?: true } | { failed: string } {
  const gh = (args: string[]): string => ghRun(root, args, env);
  try {
    let viewer = '';
    let unnamed: unknown;
    try {
      viewer = loginOf(gh(['api', 'user', '--jq', '.login']));
    } catch (e) {
      if (!forbidden(e)) throw e;
      unnamed = e;
    }
    const [pull, ...rest] = rows(gh(['api', `repos/${repo}/pulls/${n}`, '--jq', PULL_JQ]));
    if (pull === undefined || rest.length > 0 || whole(pull.number) !== n) bad();
    const head = text(pull.head);
    if (!FULL_SHA.test(head)) bad();
    const state: RawFeedback['state'] = flag(pull.merged) ? 'merged' : text(pull.state) === 'open' ? 'open' : 'closed';
    const { reviews, inline, comments } = readLists(gh, repo, n);
    // the states are read after the comments, so a thread opened in between has its state and no comment, and is left for the next read
    const [owner, name] = repo.split('/');
    let threads: RawThread[] = [];
    let noGraphql = false;
    try {
      threads = threadStates(gh(['api', 'graphql', '--paginate', '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `query=${threadsQuery(n)}`, '--jq', THREADS_JQ]));
    } catch (e) {
      if (!graphqlRefused(e)) throw e;
      noGraphql = true;
    }
    if (unnamed !== undefined && !noGraphql) throw unnamed;
    const about: PullRead = { viewer, author: text(pull.author), branch: text(pull.branch), from: text(pull.from) };
    const feedback = feedbackOf({ repo, number: n, head, state, reviews, inline, comments, threads }, viewer, noGraphql ? selvesOf(root, about.branch) : []);
    return { feedback, pull: about, ...(noGraphql ? { noGraphql: true as const } : {}) };
  } catch (e) {
    return { failed: ghFirstLine(e) };
  }
}

/** The reviews of pull request `n` alone, from REST: what can still be read where the whole feedback cannot. Reads only. */
export function readReviews(root: string, env: NodeJS.ProcessEnv, repo: string, n: number): { reviews: FeedbackReview[] } | { failed: string } {
  try {
    const viewer = loginOf(ghRun(root, ['api', 'user', '--jq', '.login'], env));
    const reviews = rows(ghRun(root, ['api', `repos/${repo}/pulls/${n}/reviews`, '--paginate', '--jq', REVIEWS_JQ], env)).map(reviewOf);
    // the head and the state stand for nothing here: only the reviews of the result are read
    return { reviews: feedbackOf({ repo, number: n, head: '', state: 'open', reviews, inline: [], comments: [], threads: [] }, viewer).reviews };
  } catch (e) {
    return { failed: ghFirstLine(e) };
  }
}
