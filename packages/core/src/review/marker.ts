// Phase 10.1.1 D-10 (amended: the marker also carries `head=`), D-12, D-13: the hidden line every accord pull request
// review carries, and the round reading over GitHub's reviews JSON. The CLI decides the round from the markers and lists
// every counted review (login, commit, time) for the owner (CONTEXT Ruling: "whoever posted it"); the skill only fetches
// with `gh`. Pure: no node import. Review bodies come from any commenter, so the line grammar is exact and the count of
// marked reviews, not the round a marker claims, decides the next round (a forged `round=9` cannot skip D-13's question).

export const REVIEW_MARKER_PREFIX = '<!-- accord-review: ';

const ROUND = '[1-9][0-9]{0,8}';
const HEAD = '(?:[0-9a-f]{40}|[0-9a-f]{64})';
const MARKER_LINE = new RegExp(`^<!-- accord-review: round=(${ROUND})(?: head=(${HEAD}))? -->$`);
const COMMIT_ID = /^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;

/** D-10: the marker line for a review of round `round` made at commit `head`. Throws on a value `parseMarker` would not read back. */
export function formatMarker(round: number, head: string): string {
  const line = `${REVIEW_MARKER_PREFIX}round=${round} head=${head} -->`;
  if (!Number.isInteger(round) || !MARKER_LINE.test(line)) throw new Error(`not a review marker: round ${round}, head ${head}`);
  return line;
}

/** D-10: the first marker line of a review body, or undefined. A marker is a whole line, after trimming, in exactly the printed form. */
export function parseMarker(body: string): { round: number; head?: string } | undefined {
  for (const raw of body.split('\n')) {
    const m = MARKER_LINE.exec(raw.trim());
    if (m) return m[2] === undefined ? { round: Number(m[1]) } : { round: Number(m[1]), head: m[2] };
  }
  return undefined;
}

export interface CountedReview {
  login: string; // who posted it, shown to the owner (T-10.1.1-07)
  commitId: string; // GitHub's `commit_id`, lower-case
  submittedAt: string;
  round: number; // the round the marker claims; for display only
  head?: string; // the head the marker names, when it has one
  body: string; // the review's raw body, untrusted text: the CLI quotes it before any agent reads it
}
export interface ReviewRounds {
  counted: CountedReview[]; // every marked review that is not PENDING or DISMISSED, in input order
  next: number; // the count plus one
  last?: CountedReview; // the counted review with the latest submitted_at
  base?: string; // D-12: the closing round's diff base: last.head, else last.commitId
  skipped: string[]; // a marked or unreadable review that could not be counted, with its reason
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

/**
 * Review WR-03: the state of a review that is not counted, or undefined when it counts. A `PENDING` review was never submitted (it has no `submitted_at`) and a
 * `DISMISSED` one was withdrawn; every other state, or none, counts. The one rule for the count.
 */
export function uncountedState(review: Record<string, unknown>): string | undefined {
  const state = typeof review.state === 'string' ? review.state.toUpperCase() : undefined;
  return state === 'PENDING' || state === 'DISMISSED' ? state : undefined;
}

/**
 * Whether `head` is `commit`, or a commit in its history, as a caller that can ask git sees it: true, false, or undefined when git cannot say (a commit the clone does not hold,
 * an error). Both are full lower-case hashes.
 */
export type AncestorProbe = (head: string, commit: string) => boolean | undefined;

/**
 * Whether a marked review is left out of the count: its marker names a head that is not its own commit and the probe says that head lies outside that commit's history. A marker
 * naming a head outside its own commit's history cannot stand for that review. An unknown answer counts, as the owner chose, so a clone that is missing a commit never loses a
 * round; the CLI prints a note on such a review's line. `commitId` is the review's commit hash, in either case.
 */
export function staleMarkerHead(head: string | undefined, commitId: string, ancestor: AncestorProbe | undefined): boolean {
  if (head === undefined || ancestor === undefined) return false;
  const commit = commitId.toLowerCase();
  if (head === commit) return false;
  return ancestor(head, commit) === false;
}

function timeOf(at: string): number {
  const t = Date.parse(at);
  return Number.isNaN(t) ? -Infinity : t;
}

/** D-10, D-12, D-13: the rounds of a pull request over `gh api --paginate --slurp .../reviews` (an array of pages) or one flat array. Never throws. */
export function reviewRounds(value: unknown, opts?: { ancestor?: AncestorProbe }): ReviewRounds {
  if (!Array.isArray(value)) return { counted: [], next: 1, skipped: ['the reviews value is not an array'] };
  const items: unknown[] = value.flatMap((v) => (Array.isArray(v) ? (v as unknown[]) : [v]));
  const counted: CountedReview[] = [];
  const skipped: string[] = [];
  items.forEach((item, i) => {
    const n = i + 1;
    const review = asRecord(item);
    if (review === undefined) {
      skipped.push(`review ${n}: not an object`);
      return;
    }
    if (typeof review.body !== 'string') {
      skipped.push(`review ${n}: body is not a string`);
      return;
    }
    const marker = parseMarker(review.body);
    if (marker === undefined) return; // an older accord's review or a human's: counts as none (D-10)
    const state = uncountedState(review);
    if (state !== undefined) {
      skipped.push(`review ${n}: ${state}`);
      return;
    }
    const commit = review.commit_id;
    if (typeof commit !== 'string' || !COMMIT_ID.test(commit)) {
      skipped.push(`review ${n}: commit_id is missing or not a commit hash`);
      return;
    }
    const lower = commit.toLowerCase();
    if (staleMarkerHead(marker.head, lower, opts?.ancestor)) {
      skipped.push(`review ${n}: marker head ${marker.head!.slice(0, 7)} is not an ancestor of the reviewed commit ${lower.slice(0, 7)}`);
      return;
    }
    const login = asRecord(review.user)?.login;
    const at = review.submitted_at;
    const entry: CountedReview = {
      login: typeof login === 'string' && login !== '' ? login : '(unknown)',
      commitId: lower,
      submittedAt: typeof at === 'string' ? at : '',
      round: marker.round,
      body: review.body,
    };
    if (marker.head !== undefined) entry.head = marker.head;
    counted.push(entry);
  });
  const result: ReviewRounds = { counted, next: counted.length + 1, skipped };
  let last: CountedReview | undefined;
  for (const c of counted) if (last === undefined || timeOf(c.submittedAt) >= timeOf(last.submittedAt)) last = c;
  if (last !== undefined) {
    result.last = last;
    result.base = last.head ?? last.commitId;
  }
  return result;
}
