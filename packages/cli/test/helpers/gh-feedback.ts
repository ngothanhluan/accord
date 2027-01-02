// The answers of a fake `gh` for `accord pr feedback`: what each call of load/pr-feedback.ts prints once its `--jq` filter ran, one JSON object per line. The tests intercept `node:child_process` themselves (vi.mock is
// hoisted per file) and hand the interception the function `fakeFeedbackGh` returns. The accounts and the sandbox are those of gh-inbox.ts. A call that names a method is a write of `accord pr reply`: it is recorded with
// the text of the file it passed, which exists only while the call runs.
import { readFileSync } from 'node:fs';
import { ghFailed, REFUSAL } from './gh-inbox.js';
import type { Account } from './gh-inbox.js';

const AT = '2026-12-20T10:00:00Z';

/** One inline review comment; `replyTo` is the id of the comment that opened its thread. */
export interface InlineSpec {
  id: number;
  by: Account | null;
  body?: string;
  at?: string;
  replyTo?: number;
  path?: string;
  line?: number | null;
  originalLine?: number | null;
  /** The id of the review the comment was sent with. */
  review?: number;
}

export interface FeedbackReviewSpec {
  id: number;
  by: Account | null;
  body?: string;
  at?: string;
  state?: string;
  /** The commit the review is of. */
  commit?: string;
}

export interface ConversationSpec {
  id: number;
  by: Account | null;
  body?: string;
  at?: string;
}

/** What GraphQL says of one review thread; `first` is the id of its first comment. */
export interface ThreadStateSpec {
  first: number;
  resolved?: boolean;
  outdated?: boolean;
  canResolve?: boolean;
}

export interface FeedbackSpec {
  viewer?: string;
  pull?: { number?: number; state?: 'open' | 'closed'; merged?: boolean; head?: string; author?: string; branch?: string; from?: string };
  reviews?: FeedbackReviewSpec[];
  inline?: InlineSpec[];
  comments?: ConversationSpec[];
  /** Left out, every thread of `inline` is open. */
  threads?: ThreadStateSpec[];
}

/** The calls the command makes, by what they read. */
export type Endpoint = 'user' | 'pull' | 'reviews' | 'inline' | 'comments' | 'threads';

const author = (by: Account | null): { user: unknown; author_association: string } => ({
  user: by === null ? null : { login: by.login, type: by.type ?? 'User' },
  author_association: by?.association ?? 'NONE',
});

const lines = (rows: unknown[]): string => rows.map((r) => JSON.stringify(r) + '\n').join('');

export const HEAD = 'b'.repeat(40);

export function feedbackAnswers(spec: FeedbackSpec = {}): Record<Endpoint, string> {
  const inline = spec.inline ?? [];
  const states: ThreadStateSpec[] = spec.threads ?? inline.filter((c) => c.replyTo === undefined).map((c) => ({ first: c.id }));
  return {
    user: (spec.viewer ?? 'me') + '\n',
    pull: lines([{ number: spec.pull?.number ?? 12, state: spec.pull?.state ?? 'open', merged: spec.pull?.merged ?? false, head: spec.pull?.head ?? HEAD, author: spec.pull?.author ?? 'me', branch: spec.pull?.branch ?? 't/T-1', from: spec.pull?.from ?? 'acme/app' }]),
    reviews: lines((spec.reviews ?? []).map((r) => ({ id: r.id, state: r.state ?? 'COMMENTED', body: r.body ?? '', submitted_at: r.state === 'PENDING' ? null : (r.at ?? AT), ...(r.commit === undefined ? {} : { commit_id: r.commit }), ...author(r.by) }))),
    inline: lines(
      inline.map((c) => ({
        id: c.id,
        in_reply_to_id: c.replyTo ?? null,
        pull_request_review_id: c.review ?? null,
        body: c.body ?? 'a remark',
        path: c.path ?? 'src/a.ts',
        line: c.line === undefined ? 7 : c.line,
        original_line: c.originalLine === undefined ? (c.line ?? 7) : c.originalLine,
        created_at: c.at ?? AT,
        ...author(c.by),
      })),
    ),
    comments: lines((spec.comments ?? []).map((c) => ({ id: c.id, body: c.body ?? 'a remark', created_at: c.at ?? AT, ...author(c.by) }))),
    threads: lines(states.map((t) => ({ id: `PRRT_${t.first}`, isResolved: t.resolved ?? false, isOutdated: t.outdated ?? false, viewerCanResolve: t.canResolve ?? true, first: t.first }))),
  };
}

/** Which of the reads one argument array is, undefined for any other call. */
export function endpointOf(args: readonly string[]): Endpoint | undefined {
  const path = args[1] ?? '';
  if (args[0] !== 'api') return undefined;
  if (path === 'user') return 'user';
  if (path === 'graphql') return 'threads';
  if (/\/pulls\/\d+$/.test(path)) return 'pull';
  if (/\/pulls\/\d+\/reviews$/.test(path)) return 'reviews';
  if (/\/pulls\/\d+\/comments$/.test(path)) return 'inline';
  if (/\/issues\/\d+\/comments$/.test(path)) return 'comments';
  return undefined;
}

/** One write as the interception saw it: the endpoint, the method, the text of the body file it passed and the whole argument array. */
export interface GhWrite {
  path: string;
  method: string;
  body: string;
  args: string[];
}

/** What a write prints, by its number from 1: the id GitHub gave the new comment, or the failure of the call. */
export type WriteReply = (write: GhWrite, number: number) => string | Error;

/** The replies of a session GitHub refuses GraphQL: every REST read as it is, and the refusal in place of the thread states. */
export const withoutGraphql = (replies: Record<Endpoint, string | Error>): Record<Endpoint, string | Error> => ({ ...replies, threads: ghFailed(REFUSAL) });

/** The account a write is answered with where the caller asks who posted it: a session without GraphQL can post under another account than `gh api user` names. */
export const POSTER = 'claude[bot]';

/**
 * A fake `gh`: `answer` is what the test hands its interception, `calls` every argument array it saw and `writes` every write. A reply that is an `Error` is thrown by the interception, as a failed `gh` is. Without
 * `write`, the first comment gets the id 555 and each later one the next, and `POSTER` is named where the call asks for the login.
 */
export function fakeFeedbackGh(replies: Record<Endpoint, string | Error>, write?: WriteReply): { answer: (args: string[]) => string | Error; calls: string[][]; writes: GhWrite[] } {
  const calls: string[][] = [];
  const writes: GhWrite[] = [];
  return {
    calls,
    writes,
    answer: (args) => {
      calls.push(args);
      const method = args.indexOf('--method');
      if (args[0] === 'api' && method !== -1) {
        const field = args[args.indexOf('-F') + 1] ?? '';
        const made: GhWrite = { path: args[1], method: args[method + 1], body: field.startsWith('body=@') ? readFileSync(field.slice('body=@'.length), 'utf8') : field, args };
        writes.push(made);
        return write === undefined ? `${554 + writes.length}\n` + (args.includes('.id, .user.login') ? `${POSTER}\n` : '') : write(made, writes.length);
      }
      const endpoint = endpointOf(args);
      return endpoint === undefined ? new Error('unexpected gh call: ' + args.join(' ')) : replies[endpoint];
    },
  };
}
