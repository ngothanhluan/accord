// What accord may post, resolve and start without the owner's yes. The one place that decides it: a command reads the facts, asks here and decides nothing itself. Each rule is a list of
// reasons against, and permission is what is left when none applies, so a level, kind, author or value added later is never a permission by itself. Pure: no Node built-in module.

import type { AccordConfig } from '../model/snapshot.js';
import type { Who } from './author.js';

/** How far `review.post` lets accord post without a yes. */
export type PostLevel = 'draft' | 'post' | 'auto';

/** A level of Copilot's review that a key can name. `max` and `adaptive`, which lets Copilot pick a level up to max, are none: they run only when somebody types them. */
export type ConfigLevel = 'lite' | 'balanced';

/** What goes out in the owner's name, how a session begins when a pull request waits, and how a bot review loop asks. */
export interface Posting {
  post: PostLevel;
  resolve: 'on' | 'off';
  attribution: 'on' | 'off';
  autoStart: 'start' | 'notice' | 'off';
  botReplies: 'ask' | 'auto';
  botRounds: number;
  botEffortFirst: ConfigLevel;
  botEffortLater: ConfigLevel;
}

/** A level key: the default when it is not set, and the cheapest level for a value that is none. */
const levelKey = (value: string | undefined, unset: ConfigLevel): ConfigLevel => (value === undefined ? unset : value === 'balanced' ? 'balanced' : 'lite');

/** The values with their defaults, and the only reader of the keys. A value the schema would refuse reads as the careful side: draft, no resolving, the attribution line on, nothing started, and a loop that asks, stops after one round and asks for lite. */
export function postingOf(config: AccordConfig | undefined): Posting {
  const review = config?.review;
  return {
    post: review?.post === 'post' || review?.post === 'auto' ? review.post : 'draft',
    resolve: review?.resolve === 'on' ? 'on' : 'off',
    attribution: review?.attribution === 'off' ? 'off' : 'on',
    autoStart: review?.auto_start === undefined || review.auto_start === 'start' ? 'start' : review.auto_start === 'off' ? 'off' : 'notice',
    botReplies: review?.bot_replies === 'auto' ? 'auto' : 'ask',
    botRounds: review?.bot_rounds === undefined ? 5 : /^[1-9][0-9]?$/.test(review.bot_rounds) ? Number(review.bot_rounds) : 1,
    botEffortFirst: levelKey(review?.bot_effort_first, 'balanced'),
    botEffortLater: levelKey(review?.bot_effort_later, 'lite'),
  };
}

/** What a reply to feedback says. */
export type ReplyKind = 'fixed' | 'declined' | 'question' | 'answer';

/** The record of the fix a reply cites: `recorded` after its check, `older` for a ticket from before accord kept one, `none` otherwise. */
export type FixRecord = 'recorded' | 'older' | 'none';

/** `ok`: it goes out, with the attribution line when `attributed`. Otherwise it waits for the owner's yes (`hold`) or is refused for good, and `why` is the sentence a command prints. */
export type Allowed = { ok: true; attributed: boolean } | { ok: false; hold: boolean; why: string };

export const REPLY_KINDS: readonly ReplyKind[] = ['fixed', 'declined', 'question', 'answer'];
const KINDS: ReadonlySet<string> = new Set(REPLY_KINDS);
const LEVELS: ReadonlySet<string> = new Set<PostLevel>(['draft', 'post', 'auto']);

const refused = (why: string): Allowed => ({ ok: false, hold: false, why });

/** The first reason holds it; with none it goes out. */
const heldBy = (reasons: string[], attributed: boolean): Allowed => (reasons.length === 0 ? { ok: true, attributed } : { ok: false, hold: true, why: reasons[0] });

/** A bot's account is the only one a loop can name, so a person is never answered as the loop's bot. */
const isBot = (who: Who): boolean => who === 'copilot' || who === 'bot';

/** The facts of one reply. */
export interface ReplyFacts {
  level: PostLevel;
  attribution: 'on' | 'off';
  kind: ReplyKind;
  /** The author of the item that is answered. */
  who: Who;
  /** The pull request is the owner's own. */
  own: boolean;
  record: FixRecord;
  /** Set when the author is the named bot of an open loop: `review.bot_replies`, and whether the owner gave the loop's yes in its first round. */
  loopBot?: { replies: 'ask' | 'auto'; yes: boolean };
  /** The owner saw this text and said yes. */
  ownerYes: boolean;
}

/** Whether a reply goes out. Inside a loop the named bot's fixed and declined replies follow the loop and not `review.post`; everybody else gets the same answer as outside one. */
export function replyRule(f: ReplyFacts): Allowed {
  if (!KINDS.has(f.kind)) return refused('accord does not know this kind of reply, so it is not sent');
  if (f.kind === 'fixed' && f.record !== 'recorded' && f.record !== 'older') return refused('a fixed reply needs the record of its fix, and there is none');
  if (f.ownerYes) return { ok: true, attributed: false };
  const reasons: string[] = [];
  if (f.kind === 'fixed' && f.record === 'older') reasons.push("this ticket is from before accord kept the record of a fix, so the reply waits for the owner's yes");
  if (!LEVELS.has(f.level)) reasons.push("review.post holds no level accord knows, so the reply waits for the owner's yes");
  if (f.loopBot !== undefined && isBot(f.who)) {
    if (f.kind !== 'fixed' && f.kind !== 'declined') reasons.push("a question and an answer wait for the owner's yes, in a loop too");
    if (f.loopBot.replies !== 'auto' && !(f.loopBot.replies === 'ask' && f.loopBot.yes)) reasons.push("the replies of this loop wait for the owner's yes");
  } else {
    if (f.kind !== 'fixed') reasons.push("a decline, a question and an answer wait for the owner's yes at every level");
    if (f.level !== 'auto') reasons.push(`review.post is ${f.level}, so a reply waits for the owner's yes`);
    if (!f.own) reasons.push("the pull request is not the owner's own, so the reply waits for the owner's yes");
    if (f.who !== 'person' && f.who !== 'copilot') reasons.push("only a reply to a person or Copilot goes out without the owner's yes");
  }
  return heldBy(reasons, f.attribution !== 'off');
}

/** One finding of a review body with what was read about it. */
export interface ReviewFinding {
  number: number;
  /** The judge's verdict: `holds`, `does not hold` or `unclear`; absent when it was not judged. */
  verdict?: string;
  /** Marked needs a manual check. */
  manual: boolean;
  /** The judge's answer to whether the pull request holds it already, its first words: `new` or any other. Absent only when the pull request holds no feedback; a caller that could not read the feedback says so here. */
  dup?: string;
  /** The body labels it `reviewed at <judged head>`. */
  labelled: boolean;
}

/** The facts of one review. */
export interface ReviewFacts {
  level: PostLevel;
  attribution: 'on' | 'off';
  /** `this` repository, a `declared` one of the ticket setup, or any `other`. */
  repository: 'this' | 'declared' | 'other';
  findings: readonly ReviewFinding[];
  /** This round is one that asks the owner. */
  asks: boolean;
  /** The first line of the body that no judge was given: it stands outside every finding and belongs to no closing round's list. 0 when there is none. */
  stray: number;
  judgedHead: string;
  head: string;
  /** The owner saw this body and said yes. */
  ownerYes: boolean;
  /** The finding numbers the owner named with the yes. */
  named: readonly number[];
}

const numbered = (numbers: number[]): string => `${numbers.length === 1 ? 'finding' : 'findings'} ${numbers.join(', ')}`;

/** Whether a review goes out. A finding the judge refuted refuses it whatever was said; without a yes only confirmed and new findings of a known repository, on the head that was judged, go out, and no text a judge never saw. */
export function reviewRule(f: ReviewFacts): Allowed {
  const refuted = f.findings.filter((x) => x.verdict === 'does not hold').map((x) => x.number);
  if (refuted.length > 0) return refused(`the judge says ${numbered(refuted)} ${refuted.length === 1 ? 'does' : 'do'} not hold, so the review is never posted with it`);

  const reasons: string[] = [];
  if (f.judgedHead === '' || f.head === '') reasons.push('the head of the pull request was not read, so the review is not posted');
  else if (f.head !== f.judgedHead && !(f.ownerYes && f.findings.length > 0 && f.findings.every((x) => x.labelled))) reasons.push(`the pull request moved to ${f.head}, reviewed at ${f.judgedHead}`);

  const doubtful = f.findings.filter((x) => (x.verdict !== 'holds' || x.manual || (x.dup !== undefined && x.dup !== 'new')) && !(f.ownerYes && f.named.includes(x.number))).map((x) => x.number);
  if (doubtful.length > 0) {
    const what = 'not confirmed by the judge, or not new on the pull request';
    reasons.push(f.ownerYes ? `${what}: name ${numbered(doubtful)} to post it` : `${numbered(doubtful)} ${doubtful.length === 1 ? 'is' : 'are'} ${what}, so the review waits for the owner's yes`);
  }

  if (!f.ownerYes) {
    if (f.findings.length === 0) reasons.push("the review names no finding, so it waits for the owner's yes");
    if (f.repository !== 'this' && f.repository !== 'declared') reasons.push("the pull request is in another repository, so the review waits for the owner's yes");
    if (f.asks) reasons.push("from the third round on the owner decides, so the review waits for the owner's yes");
    if (f.level !== 'post' && f.level !== 'auto') reasons.push(`review.post is ${f.level}, so a review waits for the owner's yes`);
    if (f.stray !== 0) reasons.push(`line ${f.stray} of the body stands outside every ### Finding section and is no line of a closing round's list, so no judge saw it and the review waits for the owner's yes`);
  }
  return heldBy(reasons, !f.ownerYes && f.attribution !== 'off');
}

/** The facts of one thread after a reply. */
export interface ResolveFacts {
  resolve: 'on' | 'off';
  kind: ReplyKind;
  /** The author of the thread. */
  who: Who;
  /** The author is the named bot of an open loop. */
  loopBot: boolean;
  record: FixRecord;
  /** The posted reply names the fix commit. */
  cites: boolean;
  /** GitHub says this account may resolve the thread. */
  permitted: boolean;
  /** The reply was posted, and is still the thread's newest comment. */
  posted: boolean;
  newest: boolean;
  /** The comments up to the judged one still say what was judged: none was edited or taken away. */
  unchanged: boolean;
  /** The session can reach GraphQL, which alone resolves a thread. */
  graphql: boolean;
}

/** Whether a thread is resolved. Nothing waits for a yes here: a thread that is not resolved stays open. The loop's bot is closed after any posted reply, a person only after a proven fix and with `review.resolve` on. */
export function resolveRule(f: ResolveFacts): Allowed {
  const reasons: string[] = [];
  // said first: in such a session no thread is ever resolved, whatever else is so
  if (!f.graphql) reasons.push('threads cannot be resolved without GraphQL');
  if (!f.posted) reasons.push('the reply was not posted');
  if (!KINDS.has(f.kind)) reasons.push('accord does not know this kind of reply');
  if (!(f.loopBot && isBot(f.who))) {
    if (f.who !== 'person') reasons.push("outside a loop only a person's thread is resolved");
    if (f.resolve !== 'on') reasons.push('review.resolve is off');
    if (f.kind !== 'fixed') reasons.push('only a thread with a fixed reply is resolved');
    if (f.record !== 'recorded') reasons.push('accord has no record of the fix');
    if (!f.cites) reasons.push('the reply does not name the fix commit');
  }
  if (!f.unchanged) reasons.push('a comment of the thread was changed since it was read');
  if (!f.newest) reasons.push('the thread has a newer comment than the reply');
  if (!f.permitted) reasons.push('GitHub says this account may not resolve it');
  return reasons.length === 0 ? { ok: true, attributed: false } : refused(reasons[0]);
}

/** Whether an item may lead to a fix. Without a command a person typed, only a person's, Copilot's or the loop bot's does. */
export function mayDrive({ who, loopBot, typed }: { who: Who; loopBot: boolean; typed: boolean }): boolean {
  return typed || who === 'person' || who === 'copilot' || (loopBot && who === 'bot');
}
