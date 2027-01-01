// The answers of a fake `gh` for `accord pr feedback`: what each call of load/pr-feedback.ts prints once its `--jq` filter ran, one JSON object per line. The tests intercept `node:child_process` themselves (vi.mock is
// hoisted per file) and hand the interception the function `fakeFeedbackGh` returns. The accounts and the sandbox are those of gh-inbox.ts.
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
}

export interface FeedbackReviewSpec {
  id: number;
  by: Account | null;
  body?: string;
  at?: string;
  state?: string;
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
  pull?: { number?: number; state?: 'open' | 'closed'; merged?: boolean; head?: string };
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
    pull: lines([{ number: spec.pull?.number ?? 12, state: spec.pull?.state ?? 'open', merged: spec.pull?.merged ?? false, head: spec.pull?.head ?? HEAD }]),
    reviews: lines((spec.reviews ?? []).map((r) => ({ id: r.id, state: r.state ?? 'COMMENTED', body: r.body ?? '', submitted_at: r.state === 'PENDING' ? null : (r.at ?? AT), ...author(r.by) }))),
    inline: lines(
      inline.map((c) => ({
        id: c.id,
        in_reply_to_id: c.replyTo ?? null,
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

/** A fake `gh`: `answer` is what the test hands its interception, `calls` every argument array it saw. A reply that is an `Error` is thrown by the interception, as a failed `gh` is. */
export function fakeFeedbackGh(replies: Record<Endpoint, string | Error>): { answer: (args: string[]) => string | Error; calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    answer: (args) => {
      calls.push(args);
      const endpoint = endpointOf(args);
      return endpoint === undefined ? new Error('unexpected gh call: ' + args.join(' ')) : replies[endpoint];
    },
  };
}
