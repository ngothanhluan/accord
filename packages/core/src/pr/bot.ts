// What a bot's reviews say about one round of a review loop: not there yet, findings, nothing, or a refusal that looks like nothing. A review counts for the round by its id (newer than the newest at the round's
// start), its commit (the round's head) and its account (a bot of the name asked for). The lists are read as the REST API sends them, and anything of another shape throws: a half-read answer is never taken for a
// clean review. Pure: no Node built-in module.

import { botName } from './author.js';

/** The words of a review that could not be done. It is a `COMMENTED` review with no comment, as a clean one is, so only its text tells. */
export const UNABLE = /unable to review this pull request/i;

/** What places a round: its head commit and the newest review id the pull request had when it opened. */
export interface BotRound {
  head: string;
  after: number;
}

/** One item of a round: a comment of a review with its place, or without `comment` the summary text of that review. */
export interface BotItem {
  review: number;
  comment?: number;
  path?: string;
  line?: number;
}

/** `review` is the id of the newest review that counts, and `used` the level it reports. */
export type BotVerdict =
  | { kind: 'pending' }
  | { kind: 'items'; review: number; used?: string; items: BotItem[] }
  | { kind: 'clean'; review: number; used?: string }
  | { kind: 'failed'; review: number; used?: string };

/** Whether a review counts for the round. The verdict and the file of the round's items both ask here, so they name the same reviews. */
export function countsForRound(review: { id: number; commit: unknown; login: unknown; bot: boolean }, round: BotRound, bot: string): boolean {
  return review.bot && typeof review.login === 'string' && botName(review.login) === botName(bot) && review.id > round.after && review.commit === round.head;
}

type Json = Record<string, unknown>;

function bad(): never {
  throw new Error('gh printed an unexpected answer');
}
const object = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : bad());
const listOf = (v: unknown): Json[] => (Array.isArray(v) ? v.map(object) : bad());
const whole = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : bad());
const LEVEL_WORD = /^[a-z]{1,20}$/;

interface Comment {
  id: number;
  review: number | null;
  reply: boolean;
  path: string;
  line?: number;
}

/** The review a comment belongs to has to be there, as a number or as null: a comment that lost it would fall out of its review and leave that one looking clean. */
function commentOf(row: Json): Comment {
  const review = row.pull_request_review_id === null ? null : whole(row.pull_request_review_id);
  const line = row.line ?? row.original_line;
  if (typeof row.path !== 'string') bad();
  // a comment that opens a thread has no `in_reply_to_id` at all
  return { id: whole(row.id), review, reply: row.in_reply_to_id !== undefined && row.in_reply_to_id !== null, path: row.path, ...(typeof line === 'number' ? { line } : {}) };
}

interface Review {
  id: number;
  body: string;
  used?: string;
  roots: Comment[];
}

/** The reviews that count, oldest first. One that holds only replies to older threads and no text is a bot's talk about them and no review of the head. */
function counted(reviews: unknown, comments: Comment[], round: BotRound, bot: string): Review[] {
  return listOf(reviews)
    .flatMap((row): Review[] => {
      const id = whole(row.id);
      const user = row.user === null || row.user === undefined ? undefined : object(row.user);
      if (user === undefined || !countsForRound({ id, commit: row.commit_id, login: user.login, bot: user.type === 'Bot' }, round, bot)) return [];
      const body = typeof row.body === 'string' ? row.body : bad();
      const own = comments.filter((c) => c.review === id);
      const roots = own.filter((c) => !c.reply);
      if (body.trim() === '' && roots.length === 0 && own.length > 0) return [];
      const said = row.copilot_code_review_effort;
      const used = typeof said === 'string' ? said.toLowerCase() : '';
      return [{ id, body, ...(LEVEL_WORD.test(used) ? { used } : {}), roots }];
    })
    .sort((a, b) => a.id - b.id);
}

/** A review that has comments did review, whatever its summary quotes. */
const refused = (review: Review): boolean => review.roots.length === 0 && UNABLE.test(review.body);

/** By path and line; a summary has no path and stands first. */
const byPlace = (a: BotItem, b: BotItem): number => {
  const [p, q] = [a.path ?? '', b.path ?? ''];
  if (p !== q) return p < q ? -1 : 1;
  return (a.line ?? 0) - (b.line ?? 0) || a.review - b.review || (a.comment ?? 0) - (b.comment ?? 0);
};

/**
 * The verdict of `bot`'s reviews on `round`. The newest review that counts decides between a refusal and a review; the items are those of every review that counts, since a newer one that says nothing takes no
 * finding of an older one back. A summary text is one item and nothing is decided from its wording. Throws for an answer of another shape.
 */
export function botVerdict(answer: { reviews: unknown; comments: unknown }, round: BotRound, bot: string): BotVerdict {
  const reviews = counted(answer.reviews, listOf(answer.comments).map(commentOf), round, bot);
  const newest = reviews.at(-1);
  if (newest === undefined) return { kind: 'pending' };
  const said = { review: newest.id, ...(newest.used === undefined ? {} : { used: newest.used }) };
  if (refused(newest)) return { kind: 'failed', ...said };
  const items = reviews
    .flatMap((r): BotItem[] => [
      ...(r.body.trim() === '' || refused(r) ? [] : [{ review: r.id }]),
      ...r.roots.map((c) => ({ review: r.id, comment: c.id, path: c.path, ...(c.line === undefined ? {} : { line: c.line }) })),
    ])
    .sort(byPlace);
  return items.length === 0 ? { kind: 'clean', ...said } : { kind: 'items', ...said, items };
}
