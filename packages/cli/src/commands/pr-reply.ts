// `accord pr reply <id> --pr <n> ...` answers feedback on a ticket's pull request. It reads the items again, asks core's rule whether the reply may go out at the level the default branch sets, then posts it or keeps it
// in the work record until the owner's yes. The level is read here and decided by the rule, so it holds whatever a session remembers. `--held` lists what still waits, and with `--owner-yes` sends it. A reply into a thread
// is followed by the resolve step: core's resolveRule says whether the thread is closed, and one that stays open says why. It is a step of the reply and no command, since the posted reply is what earns it.
// `--pr` is a number of origin, or the link of a pull request of a repository the default branch declares under `repos:`, and nothing else is ever written to. `--discard` takes out held replies the owner rejects.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { answeredBy, claimPinBefore, decidingComment, itemKey, itemMark, postingOf, pullRequestOf, REPLY_KINDS, REPLY_MAX, replyRule, resolveRule, THREAD_FIX_FROM, THREAD_REF, threadAnswers, withDismissed, withHeld, withListed, withoutHeld } from '@accord-dev/accord-core';
import type { Allowed, FeedbackNote, HeldReply, Posting, PrFeedback, PrItem, PrWork, PullWork, ReplyKind, ResolveFacts } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { UsageError } from '../load/fs.js';
import { ghFirstLine } from '../load/gh.js';
import { postIssueComment, postThreadReply, resolveThread } from '../load/gh-write.js';
import { readFeedback } from '../load/pr-feedback.js';
import type { PullRead } from '../load/pr-feedback.js';
import { readWork, takeSendLock, updateWork } from '../load/pr-work.js';
import type { SendLock } from '../load/pr-work.js';
import { resolveRepo } from '../load/repos.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { configHere, declaredAt, declaredSlice, fullSha, originSlug, placedIn, ticketBranches } from './pr-thread.js';
import type { Declared } from './pr-thread.js';
import { ID } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
const ATTRIBUTION = 'Drafted by accord';
/** A run of hex digits that stands alone and is long enough to name a commit. */
const COMMIT_WORD = /(?<![0-9A-Za-z])[0-9A-Fa-f]{7,64}(?![0-9A-Za-z])/g;
const THREAD = 'discussion_r';

export interface ReplyOptions {
  pr: string;
  item?: string[];
  kind?: string;
  body?: string;
  commit?: string;
  held?: boolean;
  ownerYes?: boolean;
  discard?: string[];
}

/** One reply before it is judged. */
type Draft = Omit<HeldReply, 'at'>;

/** What one command works on. */
interface Place {
  ctx: CommandContext;
  id: string;
  repo: string;
  n: number;
  /** The declared repository the pull request is in, absent for origin's. */
  declared?: Declared;
  /** The record's key of the pull request, and its address. */
  key: string;
  link: string;
  say: (line: string) => void;
}

/** A comment on GitHub: its link, and its id where GitHub named one. */
interface Sent {
  link: string;
  id: number | undefined;
}

/** What is done with a draft: it is on GitHub already, it never goes out as it is, it waits, or `text` goes out. */
type Verdict = { already: Sent } | { refused: string } | { held: string } | { text: string };

/** A body as it is kept: one kind of line end, no blank lines around it. */
export const tidy = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
/** A body as two are compared: without the attribution line, which a held reply sent later does not carry. */
const said = (text: string): string => {
  const body = tidy(text);
  return body.endsWith('\n' + ATTRIBUTION) ? body.slice(0, -ATTRIBUTION.length).trimEnd() : body;
};

/** A body as it is posted without the owner having seen it: with the attribution line, once, at its end. */
export const attributedText = (body: string): string => said(body) + '\n\n' + ATTRIBUTION;

const refsOf = (draft: Draft): string[] => draft.keys.map((k) => itemKey(k)?.ref ?? k);
const names = (draft: Draft): string => draft.keys.join(' ');
const citesCommit = (body: string, commit: string): boolean => (body.match(COMMIT_WORD) ?? []).some((word) => commit.startsWith(word.toLowerCase()));
const time = (at: string): number => Date.parse(at) || 0;

const postingHere = (ctx: CommandContext): Posting => postingOf(configHere(ctx));

/** A listed item with the comments it holds: a thread's every one, otherwise its own. */
interface Found {
  item: PrItem;
  notes: FeedbackNote[];
}

/** The listed item a ref names. */
function found(feedback: PrFeedback, ref: string): Found | undefined {
  const thread = feedback.threads.find((t) => t.item.ref === ref);
  if (thread !== undefined) return { item: thread.item, notes: thread.notes };
  const summary = feedback.reviews.find((r) => r.item.ref === ref && r.item.hasText === true) ?? feedback.comments.find((c) => c.item.ref === ref);
  return summary === undefined ? undefined : { item: summary.item, notes: [summary.note] };
}

/** The comment by this account that already says what `draft` says: in the thread, from the judged comment on; otherwise on the conversation, not older than the items. */
function twin(place: Place, feedback: PrFeedback, draft: Draft, items: Found[]): Sent | undefined {
  const same = (note: FeedbackNote): boolean => note.who === 'self' && said(note.body) === said(draft.body);
  const [first] = items;
  if (first.item.ref.startsWith(THREAD)) {
    const from = first.notes.findIndex((n) => n.id === itemKey(draft.keys[0])?.last);
    const note = from < 0 ? undefined : first.notes.slice(from).find(same);
    return note === undefined ? undefined : { link: `${place.link}#${THREAD}${note.id}`, id: note.id };
  }
  const since = Math.max(...items.map((i) => time(i.item.at)));
  const comment = feedback.comments.find((c) => same(c.note) && time(c.note.at) >= since);
  return comment === undefined ? undefined : { link: `${place.link}#issuecomment-${comment.note.id}`, id: comment.note.id };
}

/** What a fixed reply rests on, read once: the ledger's thread answers, and whether the ticket is older than that record. */
function fixRecords(place: Place): (ref: string, commit: string | undefined) => 'recorded' | 'older' | 'none' {
  const { ctx, id, n } = place;
  const file = join(ctx.root, 'accord', 'tickets', id, 'ledger.md');
  const answers = existsSync(file) ? threadAnswers(readFileSync(file, 'utf8')).answers : [];
  const older = claimPinBefore(withClaimPins(ctx.root, ctx.snapshot, id), id, THREAD_FIX_FROM);
  return (ref, commit) => {
    if (commit === undefined) return 'none';
    // two repositories have pull requests with one number, and the branch of an answer tells which of them it is of
    if (answers.some((a) => a.pr === n && a.ref === ref && commit.startsWith(a.sha) && placedIn(ctx, id, a.branch) === place.declared?.name)) return 'recorded';
    return older ? 'older' : 'none';
  };
}

/** Judge one draft against the pull request as it was read just now. */
function judge(place: Place, read: { feedback: PrFeedback; pull: PullRead }, posting: Posting, draft: Draft, ownerYes: boolean): Verdict {
  const refs = refsOf(draft);
  const items = refs.map((ref) => found(read.feedback, ref));
  const missing = refs.find((_, i) => items[i] === undefined);
  if (missing !== undefined) return { refused: `no item ${missing} on #${place.n}: read the feedback again` };
  const all = items as Found[];
  const already = twin(place, read.feedback, draft, all);
  if (already !== undefined) return { already };
  const moved = all.find((f, i) => f.item.last !== itemKey(draft.keys[i])?.last);
  if (moved !== undefined) return { refused: `${place.link}#${moved.item.ref} has a newer comment, read it again` };
  const edited = all.find((f, i) => itemMark(f.notes) !== itemKey(draft.keys[i])?.mark);
  if (edited !== undefined) return { refused: `${place.link}#${edited.item.ref} was changed since it was read, read it again` };

  const { viewer, author } = read.pull;
  const recordOf = draft.kind === 'fixed' ? fixRecords(place) : undefined;
  const rules: Allowed[] = all.map((f) =>
    replyRule({
      level: posting.post,
      attribution: posting.attribution,
      kind: draft.kind,
      who: f.item.who,
      own: author !== '' && author.toLowerCase() === viewer.toLowerCase(),
      record: recordOf === undefined ? 'none' : recordOf(f.item.ref, draft.commit),
      ownerYes,
    }),
  );
  const no = rules.find((a) => !a.ok && !a.hold) ?? rules.find((a) => !a.ok);
  if (no !== undefined && !no.ok) return no.hold ? { held: no.why } : { refused: no.why };
  const attributed = rules.some((a) => a.ok && a.attributed);
  // a text that ends with the line already gets no second one
  return { text: (attributed ? attributedText(draft.body) : draft.body) + '\n' };
}

/** Send `text` where the draft's items are answered; returns the new comment, linked to the pull request when GitHub printed no id. */
function post(place: Place, draft: Draft, text: string): Sent {
  const { ctx, repo, n, link } = place;
  const [ref] = refsOf(draft);
  if (ref.startsWith(THREAD)) {
    const id = postThreadReply(ctx.root, ctx.env, repo, n, ref.slice(THREAD.length), text);
    return { link: id === undefined ? link : `${link}#${THREAD}${id}`, id };
  }
  const id = postIssueComment(ctx.root, ctx.env, repo, n, text);
  return { link: id === undefined ? link : `${link}#issuecomment-${id}`, id };
}

/**
 * The resolve step of a reply into a thread; nothing for a reply on the conversation. `before` is the read the reply was judged on, and `sent` the reply on GitHub, absent when it was not posted. The rule is asked
 * first with what only a second read can tell taken as given, so GitHub is read again only for a thread that could be resolved: then right before the call. The comments up to the judged one must still bear the mark of
 * the item's key, so that an edit of one keeps the thread open, and the thread must hold nothing after them but the reply, told by its id.
 */
function closeThread(place: Place, before: PrFeedback, posting: Posting, draft: Draft, sent?: Sent): void {
  const [ref] = refsOf(draft);
  const thread = ref.startsWith(THREAD) ? before.threads.find((t) => t.item.ref === ref) : undefined;
  if (thread === undefined) return;
  const { ctx, repo, n, say } = place;
  const link = `${place.link}#${ref}`;
  const left = (why: string): void => say(`left open: ${link}: ${why}`);
  const already = (): void => say(`resolved: ${link} (already)`);
  if (thread.isResolved) return already();

  // the comments up to the judged one: a reply this account posted since is not the thread's author
  const key = itemKey(draft.keys[0]);
  const upToJudged = (notes: readonly FeedbackNote[]): readonly FeedbackNote[] => notes.slice(0, notes.findIndex((note) => note.id === key?.last) + 1);
  const judged = upToJudged(thread.notes);
  const facts: ResolveFacts = {
    resolve: posting.resolve,
    kind: draft.kind,
    who: judged.length === 0 ? 'outsider' : decidingComment(judged, judged[0], false).who,
    loopBot: false,
    record: draft.kind === 'fixed' ? fixRecords(place)(ref, draft.commit) : 'none',
    cites: draft.commit !== undefined && citesCommit(draft.body, draft.commit),
    permitted: true,
    posted: sent !== undefined,
    newest: true,
    unchanged: true,
    graphql: true,
  };
  const early = resolveRule(facts);
  if (!early.ok) return left(early.why);
  if (sent?.id === undefined) return left('GitHub named no id for the reply, so it cannot be told whether it is the newest comment');

  const read = readFeedback(ctx.root, ctx.env, repo, n);
  if ('failed' in read) return left(`the thread states could not be read: ${shown(read.failed)}`);
  const now = read.feedback.threads.find((t) => t.item.ref === ref);
  if (now?.id === undefined) return left('no state was read for this thread');
  // asked before the permission: GitHub lets nobody resolve a thread that is resolved
  if (now.isResolved) return already();
  const known = new Set([...judged.map((note) => note.id), sent.id]);
  const newest = now.notes[now.notes.length - 1].id === sent.id && now.notes.every((note) => known.has(note.id));
  const rule = resolveRule({ ...facts, permitted: now.viewerCanResolve, newest, unchanged: itemMark(upToJudged(now.notes)) === key?.mark });
  if (!rule.ok) return left(rule.why);
  try {
    resolveThread(ctx.root, ctx.env, repo, now.id);
  } catch (err) {
    return left(shown(ghFirstLine(err)));
  }
  say(`resolved: ${link}`);
}

function write(place: Place, change: (work: PrWork) => PrWork): void {
  const { aside } = updateWork(place.ctx.root, change);
  if (aside !== undefined) place.say(`note: the record of held replies could not be read; it was moved to ${shown(aside)}`);
}

const hold = (place: Place, draft: Draft, closed: boolean): void => write(place, (w) => withHeld(w, place.key, place.id, { ...draft, at: new Date().toISOString() }, closed));

/** The items, kind, text and commit of one call, checked before anything is read; `refused` when the text of a fixed reply does not name its commit. */
function draftOf(place: Place, options: ReplyOptions, cwd: string | undefined): Draft | { refused: string } {
  const { ctx, declared } = place;
  const keys = options.item ?? [];
  if (keys.length === 0 || options.kind === undefined || options.body === undefined) throw new UsageError('pr reply takes --item <key>..., --kind <kind> and --body <file>, or --held');
  const refs = keys.map((k) => itemKey(k)?.ref);
  if (refs.includes(undefined)) throw new UsageError('--item takes the key: line of an item as accord pr feedback writes it (<ref>:<id of its newest comment>:<mark of its text>)');
  if (new Set(refs).size !== refs.length) throw new UsageError('--item names an item twice');
  if (refs.length > 1 && refs.some((r) => r!.startsWith(THREAD))) throw new UsageError('a thread is answered in the thread, so one call takes one thread and nothing else; items without a thread can be answered together');
  const kind = options.kind as ReplyKind;
  if (!REPLY_KINDS.includes(kind)) throw new UsageError(`--kind takes ${REPLY_KINDS.join(', ')}`);
  if ((kind === 'fixed') !== (options.commit !== undefined)) throw new UsageError('--commit goes with --kind fixed, which needs it');
  let text: string;
  try {
    text = readFileSync(resolve(cwd ?? ctx.root, options.body), 'utf8');
  } catch {
    throw new UsageError(`--body ${shown(options.body)} cannot be read`);
  }
  const body = tidy(text);
  if (body === '') throw new UsageError('--body holds no text');
  if (body.length > REPLY_MAX) throw new UsageError(`--body holds ${body.length} characters, and a reply takes at most ${REPLY_MAX}`);
  if (options.commit === undefined) return { keys, kind, body };
  // the fix of another repository's pull request is a commit of that repository's clone
  const clone = declared === undefined ? undefined : resolveRepo(ctx.root, declared.config, declared.name);
  if (clone !== undefined && 'refused' in clone) return { refused: shown(clone.refused) };
  const commit = clone === undefined ? fullSha(ctx.root, options.commit) : fullSha(clone.path, options.commit, `the clone of ${declared!.name}`);
  return citesCommit(body, commit) ? { keys, kind, body, commit } : { refused: `the text does not name the commit ${commit.slice(0, 12)}` };
}

/** The slice a head branch of the answered pull request holds. The command runs in the ticket's checkout whichever repository that pull request is in. */
function sliceAt(place: Place): (name: string) => number | undefined {
  const { ctx, id, declared } = place;
  const here = ticketBranches(ctx, id);
  return declared === undefined ? here.sliceOf : (name) => declaredSlice(ctx, id, declared.name, name);
}

/** The pull request read again, and checked to be the ticket's: its head is a branch of the ticket, in this repository. A failed read is printed and gives undefined. */
function readTicketPull(place: Place, sliceOf: (name: string) => number | undefined): { feedback: PrFeedback; pull: PullRead } | undefined {
  const { ctx, id, repo, n } = place;
  const read = readFeedback(ctx.root, ctx.env, repo, n);
  if ('failed' in read) {
    place.say(`unavailable: ${shown(read.failed)}`);
    return undefined;
  }
  if (read.pull.from.toLowerCase() !== repo.toLowerCase() || sliceOf(read.pull.branch) === undefined) {
    throw new UsageError(`pull request #${n} is on ${shown(read.pull.branch.slice(0, 80))}${read.pull.from.toLowerCase() === repo.toLowerCase() ? '' : ' of another repository'}, which is no branch of ${id}`);
  }
  return read;
}

const BUSY = 'another run is sending';

/** One reply from the command line. */
function one(place: Place, options: ReplyOptions, cwd: string | undefined): number {
  const { ctx, say } = place;
  const draft = draftOf(place, options, cwd);
  const sliceOf = sliceAt(place);
  if ('refused' in draft) {
    say(`refused: ${draft.refused}`);
    return 1;
  }
  // taken before the read, so that a reply another run has sent is seen; a run that cannot have it still judges and holds, since only sending is one at a time
  const lock = takeSendLock(ctx.root, place.n);
  try {
    return answer(place, draft, options.ownerYes === true, sliceOf, lock);
  } finally {
    lock?.release();
  }
}

/** Reads, judges and then posts or holds one reply; nothing is posted without the send lock. */
function answer(place: Place, draft: Draft, ownerYes: boolean, sliceOf: (name: string) => number | undefined, lock: SendLock | undefined): number {
  const { ctx, say } = place;
  const read = readTicketPull(place, sliceOf);
  if (read === undefined) return 2;
  const closed = read.feedback.state !== 'open';
  const posting = postingHere(ctx);
  const verdict = judge(place, read, posting, draft, ownerYes);
  const close = (sent?: Sent): void => closeThread(place, read.feedback, posting, draft, sent);
  const forget = (): void => {
    if (readWork(ctx.root).work.pulls[place.key]?.held.some(answeredBy(draft)) === true) write(place, (w) => withoutHeld(w, place.key, answeredBy(draft)));
  };
  if ('already' in verdict) {
    say(`already posted: ${verdict.already.link}`);
    forget();
    close(verdict.already);
    return 0;
  }
  if ('refused' in verdict) {
    say(`refused: ${verdict.refused}`);
    return 1;
  }
  if ('held' in verdict || lock === undefined) {
    hold(place, draft, closed);
    say(`held: ${names(draft)} (${'held' in verdict ? verdict.held : `${BUSY} a reply on this pull request`})`);
    close();
    return 0;
  }
  let sent: Sent;
  try {
    sent = post(place, draft, verdict.text);
  } catch (err) {
    // the send can fail after GitHub took it, so the text is kept and the next run looks for it on the pull request first
    say(`unavailable: ${shown(ghFirstLine(err))}`);
    hold(place, draft, closed);
    say(`held: ${names(draft)} (the reply was not confirmed, so it is kept)`);
    close();
    return 2;
  }
  say(`posted: ${sent.link}`);
  forget();
  close(sent);
  return 0;
}

/** The drafts the record holds for the pull request, undefined when it holds none; drafts of another ticket are a usage error. */
function heldHere(place: Place): PullWork | undefined {
  const record = readWork(place.ctx.root);
  if (!record.whole) write(place, (w) => w);
  const pull = record.work.pulls[place.key];
  if (pull === undefined || pull.held.length === 0) return undefined;
  if (pull.ticket !== place.id) throw new UsageError(`the replies held for #${place.n} are of ticket ${shown(pull.ticket)}, not ${place.id}`);
  return pull;
}

/** Why the pull request has moved past a held draft, or undefined while the draft can still be offered. */
function past(place: Place, feedback: PrFeedback, draft: HeldReply, heldWhenClosed: boolean): string | undefined {
  // a reply may be held for a pull request that was closed already, and that one is still offered
  if (feedback.state !== 'open' && !heldWhenClosed) return `the pull request was ${feedback.state} since the reply was held`;
  const items = refsOf(draft).map((ref) => found(feedback, ref));
  if (items.includes(undefined)) return 'what it answers is no longer on the pull request';
  const all = items as Found[];
  // its text stands there already: the draft stays, so that the yes finds the comment and takes the resolve step
  if (twin(place, feedback, draft, all) !== undefined) return undefined;
  return all.some((f, i) => f.item.last !== itemKey(draft.keys[i])?.last) ? 'a newer comment stands in the thread, so read it again' : undefined;
}

const sameDraft = (a: HeldReply, b: HeldReply): boolean => a.at === b.at && names(a) === names(b) && a.body === b.body;
const linksOf = (place: Place, draft: Draft): string => refsOf(draft).map((ref) => `${place.link}#${ref}`).join(' ');

/** A draft's text as the owner is shown it. */
function quoted(say: Place['say'], body: string): void {
  for (const line of body.split('\n')) say(line === '' ? '>' : '> ' + shown(line.replace(/\t/g, '    ')));
}

/**
 * The drafts that can still be offered. One the pull request has moved past is said and taken out of the record, since its item is read and judged again. Where GitHub cannot be read every draft stays: sending checks
 * each one again. A later comment of this account on the conversation drops nothing, since accord's own reply to another item is such a comment.
 */
function offered(place: Place, pull: PullWork): PullWork | undefined {
  const read = readFeedback(place.ctx.root, place.ctx.env, place.repo, place.n);
  if ('failed' in read) return pull;
  const gone = pull.held.flatMap((draft) => {
    const why = past(place, read.feedback, draft, pull.closed === true);
    return why === undefined ? [] : [{ draft, why }];
  });
  if (gone.length === 0) return pull;
  for (const { draft, why } of gone) place.say(`dropped: ${linksOf(place, draft)} (${why})`);
  write(place, (w) => withoutHeld(w, place.key, (h) => gone.some(({ draft }) => sameDraft(h, draft))));
  return heldHere(place);
}

/** `--held` without the yes: each draft with its number, kind, link and text, and the note of the newest one shown. */
function list(place: Place, pull: PullWork): number {
  const { say } = place;
  pull.held.forEach((draft, i) => {
    say(`held: ${i + 1} ${draft.kind} ${linksOf(place, draft)}`);
    quoted(say, draft.body);
  });
  const newest = pull.held.reduce((at, draft) => (draft.at > at ? draft.at : at), '');
  write(place, (w) => withListed(w, place.key, newest));
  return 0;
}

/** Sends the drafts in the order they were made; the caller holds the send lock. */
function send(place: Place, pull: PullWork, lock: SendLock): number {
  const { ctx, say } = place;
  const sliceOf = sliceAt(place);
  const posting = postingHere(ctx);
  let code = 0;
  for (const draft of pull.held) {
    // the yes covers what the owner was shown: a draft held since the list was printed is not part of it
    if (pull.listed !== undefined && draft.at > pull.listed) {
      say(`held: ${names(draft)} (held after the list was shown: run --held and show it first)`);
      continue;
    }
    lock.renew();
    // read before each one, so that nothing goes to an item that changed in the meantime
    const read = readTicketPull(place, sliceOf);
    if (read === undefined) return 2;
    const verdict = judge(place, read, posting, draft, true);
    const done = (): void => write(place, (w) => withoutHeld(w, place.key, (h) => sameDraft(h, draft)));
    const close = (sent: Sent): void => closeThread(place, read.feedback, posting, draft, sent);
    if ('already' in verdict) {
      say(`already posted: ${verdict.already.link}`);
      done();
      close(verdict.already);
    } else if ('refused' in verdict) {
      say(`refused: ${verdict.refused}`);
      code = 1;
    } else if ('held' in verdict) {
      say(`held: ${names(draft)} (${verdict.held})`);
    } else {
      let sent: Sent;
      try {
        sent = post(place, draft, verdict.text);
      } catch (err) {
        say(`unavailable: ${shown(ghFirstLine(err))}`);
        return 2;
      }
      say(`posted: ${sent.link}`);
      done();
      close(sent);
    }
  }
  return code;
}

/** `--held`: lists the drafts of the pull request, or with the owner's yes sends them. */
function waiting(place: Place, ownerYes: boolean): number {
  const { say, n } = place;
  let pull = heldHere(place);
  if (pull !== undefined && !ownerYes) {
    const left = offered(place, pull);
    if (left !== undefined) return list(place, left);
  } else if (pull !== undefined) {
    const lock = takeSendLock(place.ctx.root, n);
    if (lock === undefined) {
      say(`unavailable: ${BUSY} replies on #${n}; this one sent nothing, so run it again when that one has ended`);
      return 2;
    }
    try {
      // read again under the lock: a run that just ended has taken out what it sent
      pull = heldHere(place);
      if (pull !== undefined) return send(place, pull, lock);
    } finally {
      lock.release();
    }
  }
  say('held: none');
  return 0;
}

/** The ref a value of `--discard` names: the link `--held` prints, the item's key, or the ref itself. */
function discardRef(place: Place, value: string): string {
  const prefix = place.link.toLowerCase() + '#';
  const ref = value.toLowerCase().startsWith(prefix) ? value.slice(prefix.length) : (itemKey(value)?.ref ?? value);
  if (!THREAD_REF.test(ref)) throw new UsageError(`--discard takes the link of what a held reply answers (${place.link}#<ref>), its key or its ref, not ${shown(value.slice(0, 100))}`);
  return ref;
}

/**
 * `--discard`: takes out the held drafts that answer what is named, says each with its text, and keeps their items as rejected, so that no line names them until the other side writes again. Nothing is sent and GitHub
 * is not read. A name no draft answers discards nothing at all.
 */
function discard(place: Place, values: readonly string[]): number {
  const { say, n } = place;
  const refs = values.map((value) => discardRef(place, value));
  ticketBranches(place.ctx, place.id);
  const lock = takeSendLock(place.ctx.root, n);
  if (lock === undefined) {
    say(`unavailable: ${BUSY} replies on #${n}; this one discarded nothing, so run it again when that one has ended`);
    return 2;
  }
  try {
    const pull = heldHere(place);
    const held = pull?.held ?? [];
    const unknown = refs.find((ref) => !held.some((draft) => refsOf(draft).includes(ref)));
    if (unknown !== undefined) {
      say(`refused: no held reply of #${n} answers ${place.link}#${unknown}: run --held to see what is held`);
      return 1;
    }
    const named = held.filter((draft) => refsOf(draft).some((ref) => refs.includes(ref)));
    // the owner can reject only what they were shown, as with the yes
    const unseen = named.filter((draft) => pull?.listed !== undefined && draft.at > pull.listed);
    for (const draft of unseen) say(`not discarded: ${linksOf(place, draft)} (held after the list was shown: run --held and show it first)`);
    const gone = named.filter((draft) => !unseen.includes(draft));
    if (gone.length > 0) {
      write(place, (w) => withDismissed(w, place.key, (h) => gone.some((draft) => sameDraft(h, draft)), gone.flatMap((draft) => draft.keys)));
      for (const draft of gone) {
        say(`discarded: ${draft.kind} ${linksOf(place, draft)}`);
        quoted(say, draft.body);
      }
      say('note: no line names what a discarded reply answered until the other side writes again');
    }
    return unseen.length === 0 ? 0 : 1;
  } finally {
    lock.release();
  }
}

/** The pull request `--pr` names: a number of origin's repository, or the link of a pull request of origin's or of a repository the default branch declares; `refused` for the link of any other. */
function targetPull(ctx: CommandContext, pr: string): { repo: string; n: number; declared?: Declared } | { refused: string } {
  const link = PR_NUMBER.test(pr) ? undefined : pullRequestOf(pr);
  if (!PR_NUMBER.test(pr) && (link === undefined || !PR_NUMBER.test(String(link.n)))) {
    throw new UsageError('--pr takes a pull request number of one to nine digits, or the link of a pull request of a repository declared under repos:');
  }
  const here = originSlug(ctx.root);
  if (link !== undefined) {
    const slug = `${link.owner}/${link.repo}`;
    if (slug.toLowerCase() !== here?.toLowerCase()) {
      const declared = declaredAt(ctx, slug);
      if (declared === undefined) return { refused: `${slug} is not declared under repos: on the default branch, so accord writes nothing there` };
      return { repo: declared.repo, n: link.n, declared };
    }
  }
  if (here === undefined) throw new UsageError("origin is no github.com repository, so there is no pull request to reply to");
  return { repo: here, n: link?.n ?? Number(pr) };
}

/**
 * Exit 0 after `posted`, `held`, `already posted` or `discarded`; exit 1 with `refused` when nothing must be done as asked; exit 2 for a usage error and for a `gh` that cannot answer (`unavailable`), where what was to be
 * sent stays held.
 */
export function prReply(ctx: CommandContext, id: string, options: ReplyOptions, cwd?: string): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireLaneTicket(ctx, id);
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const target = targetPull(ctx, options.pr);
  if ('refused' in target) {
    say(`refused: ${target.refused}`);
    return 1;
  }
  const { repo, n } = target;
  const place: Place = { ctx, id, ...target, key: `${repo}#${n}`, link: `https://github.com/${repo}/pull/${n}`, say };
  const replying = options.item !== undefined || options.kind !== undefined || options.body !== undefined || options.commit !== undefined;
  if (options.discard !== undefined) {
    if (replying || options.held === true || options.ownerYes === true) throw new UsageError('--discard takes no --held, --owner-yes, --item, --kind, --body or --commit: it takes out what is held');
    return discard(place, options.discard);
  }
  if (options.held !== true) return one(place, options, cwd);
  if (replying) throw new UsageError('--held takes no --item, --kind, --body or --commit: it lists or sends what is held');
  return waiting(place, options.ownerYes === true);
}
