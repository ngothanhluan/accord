// `accord pr reply <id> --pr <n> ...` answers feedback on a ticket's pull request. It reads the items again, asks core's rule whether the reply may go out at the level the default branch sets, then posts it or keeps it
// in the work record until the owner's yes. The level is read here and decided by the rule, so it holds whatever a session remembers. `--held` lists what still waits, and with `--owner-yes` sends it. A reply into a thread
// is followed by the resolve step: core's resolveRule says whether the thread is closed, and one that stays open says why. It is a step of the reply and no command, since the posted reply is what earns it.
// Where GitHub refuses GraphQL no thread is resolved, and the login a reply was posted under is kept, since such a session can write under another account than the one `gh` names.
// In a loop of a bot's reviews the bot's own items follow the loop, which only a request can have opened: one yes covers its replies, each declined one is kept with its reason, and its threads are resolved.
// A cloud session keeps its drafts and that login in the ticket's ledger, committed alone, since its machine is thrown away. A draft out of a ledger goes out only after this clone listed it, and only from a checkout
// whose ledger holds it, so that sending also takes it out.
// `--holds-no-point` records that a summary of the loop's bot asks for nothing, as the session read it: no reply goes out for it.
// `--pr` is a number of origin, or the link of a pull request of a repository the default branch declares under `repos:`, and nothing else is ever written to. `--discard` takes out held replies the owner rejects.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { answeredBy, claimPinBefore, countedLoop, decidingComment, draftMark, heldFromLedger, heldSection, itemKey, itemMark, loopBotItem, loopYes, postingOf, pullRequestOf, renderSubject, REPLY_KINDS, REPLY_MAX, replyRule, resolveRule, sameRounds, THREAD_FIX_FROM, THREAD_REF, threadAnswers, undismissed, withDeclined, withDismissed, withHeld, withListed, withLoop, withNoPoint, withoutDeclined, withoutDismissed, withoutHeld, withSelf, withShown, workOf } from '@accord-dev/accord-core';
import type { Allowed, FeedbackNote, HeldChange, HeldReply, Posting, PrFeedback, PrItem, PrWork, PullWork, PrLoop, ReplyKind, ResolveFacts } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { doneOnDefaultBranch } from '../load/done-on-default.js';
import { currentBranch, UsageError } from '../load/fs.js';
import { ghFirstLine } from '../load/gh.js';
import { postIssueComment, postThreadReply, resolveThread } from '../load/gh-write.js';
import { ignoredBy } from '../load/ignored.js';
import { writeLedger } from '../load/ledger-commit.js';
import { readFeedback } from '../load/pr-feedback.js';
import { ledgerHeld, ledgerLoop, loopOn, mergeDrafts, ofPull, readWork, remoteSession, takeSendLock, updateWork } from '../load/pr-work.js';
import type { SendLock, WaitingDraft } from '../load/pr-work.js';
import { resolveRepo } from '../load/repos.js';
import { shown } from '../load/script-trust.js';
import { sliceBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { configHere, declaredAt, declaredSlice, fullSha, originSlug, placedIn, ticketBranches } from './pr-thread.js';
import type { Declared } from './pr-thread.js';
import { branchOf, ID } from './worktree.js';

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
  holdsNoPoint?: string;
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
  /** What is left to do with the ledger this run changed: push the commit, or commit the file first. */
  due?: 'committed' | 'uncommitted';
}

/** A comment on GitHub: its link, its id where GitHub named one, and, where it was asked for, the login it was just posted under. */
interface Sent {
  link: string;
  id: number | undefined;
  login?: string;
}

/** What one read of the pull request gave. */
type Read = Exclude<ReturnType<typeof readFeedback>, { failed: string }>;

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

/** A listed item with the comments it holds: a thread's every one, otherwise its own. A thread has its place in the diff too. */
interface Found {
  item: PrItem;
  notes: FeedbackNote[];
  path?: string;
  line?: number;
}

/** The listed item a ref names. */
function found(feedback: PrFeedback, ref: string): Found | undefined {
  const thread = feedback.threads.find((t) => t.item.ref === ref);
  if (thread !== undefined) return { item: thread.item, notes: thread.notes, path: thread.path, ...(thread.line === undefined ? {} : { line: thread.line }) };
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
function judge(place: Place, read: Read, posting: Posting, draft: Draft, ownerYes: boolean, loop: PrLoop | undefined): Verdict {
  const refs = refsOf(draft);
  const items = refs.map((ref) => found(read.feedback, ref));
  const missing = refs.find((_, i) => items[i] === undefined);
  if (missing !== undefined) return { refused: `no item ${missing} on #${place.n}: read the feedback again` };
  const all = items as Found[];
  const silent = refs.find((ref) => loop?.noPoint?.some((k) => itemKey(k)?.ref === ref) === true);
  if (silent !== undefined) return { refused: `${place.link}#${silent} is recorded as holding no point, so it gets no reply: leave its key out` };
  const already = twin(place, read.feedback, draft, all);
  if (already !== undefined) return { already };
  const moved = all.find((f, i) => f.item.last !== itemKey(draft.keys[i])?.last);
  if (moved !== undefined) return { refused: `${place.link}#${moved.item.ref} has a newer comment, read it again` };
  const edited = all.find((f, i) => itemMark(f.notes) !== itemKey(draft.keys[i])?.mark);
  if (edited !== undefined) return { refused: `${place.link}#${edited.item.ref} was changed since it was read, read it again` };

  const { viewer, author } = read.pull;
  const recordOf = draft.kind === 'fixed' ? fixRecords(place) : undefined;
  const rules: Allowed[] = all.map((f) => {
    // anything a person takes part in is judged by who decides it, loop or no loop
    const bot = loopBotItem(loop, f.notes);
    return replyRule({
      level: posting.post,
      attribution: posting.attribution,
      kind: draft.kind,
      who: bot ? f.notes[0].who : f.item.who,
      own: author !== '' && author.toLowerCase() === viewer.toLowerCase(),
      record: recordOf === undefined ? 'none' : recordOf(f.item.ref, draft.commit),
      ...(bot ? { loopBot: { replies: posting.botReplies, yes: loopYes(loop) } } : {}),
      ownerYes,
    });
  });
  const no = rules.find((a) => !a.ok && !a.hold) ?? rules.find((a) => !a.ok);
  if (no !== undefined && !no.ok) return no.hold ? { held: no.why } : { refused: no.why };
  const attributed = rules.some((a) => a.ok && a.attributed);
  // a text that ends with the line already gets no second one
  return { text: (attributed ? attributedText(draft.body) : draft.body) + '\n' };
}

/** Send `text` where the draft's items are answered; returns the new comment, linked to the pull request when GitHub printed no id. With `askLogin`, the login it went out under comes back with it. */
function post(place: Place, draft: Draft, text: string, askLogin: boolean): Sent {
  const { ctx, repo, n, link } = place;
  const [ref] = refsOf(draft);
  let login: string | undefined;
  const named = askLogin ? (name: string): void => void (login = name) : undefined;
  const sent = (id: number | undefined, fragment: string): Sent => ({ link: id === undefined ? link : `${link}#${fragment}${id}`, id, ...(login === undefined ? {} : { login }) });
  if (ref.startsWith(THREAD)) {
    const id = postThreadReply(ctx.root, ctx.env, repo, n, ref.slice(THREAD.length), text, named);
    return sent(id, THREAD);
  }
  const id = postIssueComment(ctx.root, ctx.env, repo, n, text, named);
  return sent(id, 'issuecomment-');
}

/** Says where a reply went, and keeps the login it went out under, so that a later read takes it for the owner's side. */
function posted(place: Place, sent: Sent, head: string): void {
  place.say(`posted: ${sent.link}`);
  const { login } = sent;
  if (login === undefined) return;
  if (remoteSession(place.ctx.env) && inLedger(place, ledgerBranch(place, head), { login: { pr: place.n, login } }) === undefined) return;
  write(place, (w) => withSelf(w, login));
}

/**
 * The resolve step of a reply into a thread; nothing for a reply on the conversation. `before` is the read the reply was judged on, and `sent` the reply on GitHub, absent when it was not posted. The rule is asked
 * first with what only a second read can tell taken as given, so GitHub is read again only for a thread that could be resolved: then right before the call. The comments up to the judged one must still bear the mark of
 * the item's key, so that an edit of one keeps the thread open, and the thread must hold nothing after them but the reply, told by its id.
 */
function closeThread(place: Place, before: Read, posting: Posting, draft: Draft, loop: PrLoop | undefined, sent?: Sent): void {
  const [ref] = refsOf(draft);
  const thread = ref.startsWith(THREAD) ? before.feedback.threads.find((t) => t.item.ref === ref) : undefined;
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
  const bot = loopBotItem(loop, thread.notes);
  const facts: ResolveFacts = {
    resolve: posting.resolve,
    kind: draft.kind,
    who: judged.length === 0 ? 'outsider' : bot ? judged[0].who : decidingComment(judged, judged[0], false).who,
    loopBot: bot,
    record: draft.kind === 'fixed' ? fixRecords(place)(ref, draft.commit) : 'none',
    cites: draft.commit !== undefined && citesCommit(draft.body, draft.commit),
    permitted: true,
    posted: sent !== undefined,
    newest: true,
    unchanged: true,
    graphql: before.noGraphql !== true,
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

const ledgerPath = (id: string): string => `accord/tickets/${id}/ledger.md`;
const quotedLines = (body: string): string[] => body.split('\n').map((line) => (line === '' ? '>' : '> ' + shown(line.replace(/\t/g, '    '))));

/** The branch whose ledger keeps what is held for the pull request with head `head`: that branch, and the ticket's claim branch for a pull request of another repository, which has no branch here. */
const ledgerBranch = (place: Place, head: string): string => (place.declared === undefined ? head : branchOf(place.ctx.snapshot, place.id));

/** Makes `change` in the ledger of the ticket on `branch` and commits it; returns why where it cannot. */
function inLedger(place: Place, branch: string, change: HeldChange): string | undefined {
  const { ctx, id } = place;
  if (currentBranch(ctx.root) !== branch) return `this checkout is not on ${shown(branch)}, ${place.declared === undefined ? 'the branch of the pull request' : "the ticket's branch, which keeps what is held for another repository"}`;
  if (ignoredBy(ctx.root, ledgerPath(id)) !== undefined) return 'git ignores accord/';
  if (doneOnDefaultBranch(ctx.root, id)) return `${id} is done on the default branch`;
  const { add } = change;
  try {
    const result = writeLedger(
      ctx.root,
      id,
      (text) => {
        const next = heldSection(text, change);
        // a fence another writer left open would swallow the entry
        if (next !== undefined && add !== undefined && !heldFromLedger(next).drafts.some((d) => ofPull(add.pr, add.repo)(d) && draftMark(d) === draftMark(add))) throw new Error('the entry would not read back');
        const loop = change.loop?.loop;
        if (next !== undefined && loop !== undefined && !sameRounds(heldFromLedger(next).loops?.find(ofPull(change.loop!.pr, change.loop!.repo))?.loop, loop)) throw new Error('the line would not read back');
        return next;
      },
      renderSubject(ctx.snapshot.config, 'slice_pr', id, 'held replies'),
    );
    if (result === 'committed') place.due ??= 'committed';
    if (result === 'written') place.due = 'uncommitted';
  } catch (err) {
    return shown(ghFirstLine(err));
  }
  return undefined;
}

/** Takes the drafts `gone` names out of this checkout's ledger, where it holds any for the pull request with head `head`. */
function takeFromLedger(place: Place, head: string, gone: (draft: HeldReply) => boolean): void {
  const { ctx, id, n, say } = place;
  const branch = ledgerBranch(place, head);
  const repo = place.declared?.repo;
  if (!ledgerHeld(ctx.root, id, [branch], n, repo).drafts.some((d) => d.here && gone(d))) return;
  const why = inLedger(place, branch, { gone: (d) => ofPull(n, repo)(d) && gone(d) });
  if (why !== undefined) say(`note: the entry stays in ${ledgerPath(id)} (${why})`);
}

/** The loop of the pull request; a pull request of another repository has none. */
const loopOf = (place: Place, branch: string): PrLoop | undefined => (place.declared === undefined ? loopOn(place.ctx.root, place.id, place.key, branch, place.n).loop : undefined);

/**
 * Makes `change` in the open loop of the pull request: in the record, and with `branch` in the ledger too where a ledger holds the loop, or where the session's machine is thrown away, since an open copy left there
 * would be counted. `more` goes into the same commit.
 */
function inLoop(place: Place, branch: string | undefined, change: (loop: PrLoop) => PrLoop, more: Omit<HeldChange, 'loop'> = {}): void {
  const { ctx, id, key, n, say } = place;
  if (place.declared !== undefined) return;
  const kept = branch === undefined ? undefined : ledgerLoop(ctx.root, id, branch, n).loop;
  let next: PrLoop | undefined;
  write(place, (w) => {
    const pull = w.pulls[key];
    const loop = countedLoop(pull?.ticket === id ? pull.loop : undefined, kept);
    if (loop === undefined || loop.closed === true) return w;
    next = change(loop);
    return withLoop(w, key, id, new Date().toISOString(), next);
  });
  if (next === undefined || branch === undefined || (!remoteSession(ctx.env) && kept === undefined)) return;
  const why = inLedger(place, branch, { ...more, loop: { pr: n, loop: next } });
  if (why !== undefined) say(`note: ${ledgerPath(id)} does not hold the loop as it stands now (${why})`);
}

/** The items the draft answers that are the loop bot's own, each with its key. */
function botItems(read: Read, draft: Draft, loop: PrLoop | undefined): (Found & { key: string })[] {
  return draft.keys.flatMap((key) => {
    const item = found(read.feedback, itemKey(key)?.ref ?? key);
    return item !== undefined && loopBotItem(loop, item.notes) ? [{ ...item, key }] : [];
  });
}

/** Keeps each declined reply to the loop's bot with its reason, which is the text of the reply, so that the bot raising it again is told from something new. */
function noteDeclined(place: Place, read: Read, draft: Draft, loop: PrLoop | undefined): void {
  const items = draft.kind === 'declined' ? botItems(read, draft, loop) : [];
  if (items.length === 0) return;
  const reason = said(draft.body);
  inLoop(place, read.pull.branch, (l) => withDeclined(l, items.map(({ key, path, line }) => ({ key, ...(path === undefined ? {} : { path }), ...(line === undefined ? {} : { line }), reason }))));
}

/** Notes the owner's yes as the yes of the loop, once a fixed or declined reply to its bot has gone out on it. A yes for anything else is none. */
function noteYes(place: Place, read: Read, posting: Posting, draft: Draft, loop: PrLoop | undefined): void {
  if (posting.botReplies !== 'ask' || (draft.kind !== 'fixed' && draft.kind !== 'declined') || loopYes(loop) || botItems(read, draft, loop).length === 0) return;
  inLoop(place, read.pull.branch, (l) => ({ ...l, yes: true }));
}

/** Keeps a draft: in a cloud session in the ticket's ledger, elsewhere in the record. Returns the lines that follow its `held:` line. */
function hold(place: Place, draft: Draft, closed: boolean, head: string): string[] {
  const reply = { ...draft, at: new Date().toISOString() };
  const keep = (): void => write(place, (w) => withHeld(w, place.key, place.id, reply, closed));
  if (!remoteSession(place.ctx.env)) {
    keep();
    return [];
  }
  const repo = place.declared?.repo;
  const why = inLedger(place, ledgerBranch(place, head), { add: { ...reply, pr: place.n, ...(repo === undefined ? {} : { repo }), ...(closed ? { closed: true as const } : {}) } });
  if (why === undefined) {
    // an item the owner rejected here earlier has a draft again
    if (readWork(place.ctx.root).work.pulls[place.key]?.dismissed !== undefined) write(place, (w) => withoutDismissed(w, place.key, reply));
    return [`note: the draft is in ${ledgerPath(place.id)}: after the push everyone who can read the repository can read it`];
  }
  // the session may still be asked for the yes, so the record of this machine keeps it too
  keep();
  return [`note: the draft is not kept in the ledger (${why}): put it in this session's report, since this session's machine is not kept`, ...quotedLines(draft.body)];
}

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
function readTicketPull(place: Place, sliceOf: (name: string) => number | undefined): Read | undefined {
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
  const loop = loopOf(place, read.pull.branch);
  const verdict = judge(place, read, posting, draft, ownerYes, loop);
  const close = (sent?: Sent): void => closeThread(place, read, posting, draft, loop, sent);
  const forget = (): void => {
    if (readWork(ctx.root).work.pulls[place.key]?.held.some(answeredBy(draft)) === true) write(place, (w) => withoutHeld(w, place.key, answeredBy(draft)));
    takeFromLedger(place, read.pull.branch, answeredBy(draft));
  };
  if ('refused' in verdict) {
    say(`refused: ${verdict.refused}`);
    return 1;
  }
  // declined is what was judged, whether the words are on GitHub already or wait
  noteDeclined(place, read, draft, loop);
  if ('already' in verdict) {
    say(`already posted: ${verdict.already.link}`);
    forget();
    close(verdict.already);
    return 0;
  }
  if ('held' in verdict || lock === undefined) {
    const notes = hold(place, draft, closed, read.pull.branch);
    say(`held: ${names(draft)} (${'held' in verdict ? verdict.held : `${BUSY} a reply on this pull request`})`);
    notes.forEach(say);
    close();
    return 0;
  }
  let sent: Sent;
  try {
    sent = post(place, draft, verdict.text, read.noGraphql === true);
  } catch (err) {
    // the send can fail after GitHub took it, so the text is kept and the next run looks for it on the pull request first
    say(`unavailable: ${shown(ghFirstLine(err))}`);
    const notes = hold(place, draft, closed, read.pull.branch);
    say(`held: ${names(draft)} (the reply was not confirmed, so it is kept)`);
    notes.forEach(say);
    close();
    return 2;
  }
  posted(place, sent, read.pull.branch);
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

const linksOf = (place: Place, draft: Draft): string => refsOf(draft).map((ref) => `${place.link}#${ref}`).join(' ');

/** What waits for the yes: the drafts of this machine's record and those the ledgers of the ticket's branches hold for the pull request. */
interface Waiting {
  pull: PullWork | undefined;
  /** The marks of the ledger drafts this clone last listed. */
  listed: readonly string[];
  drafts: WaitingDraft[];
  unread: number;
}

function waitingFor(place: Place): Waiting {
  const { ctx, id, key, n } = place;
  const pull = heldHere(place);
  const claim = branchOf(ctx.snapshot, id);
  const slices = place.declared === undefined ? (workOf(ctx.snapshot, id)?.plan?.slices ?? []).map((s) => sliceBranch(id, s.n)) : [];
  const ledger = ledgerHeld(ctx.root, id, [claim, ...slices], n, place.declared?.repo);
  const record = readWork(ctx.root).work.pulls[key];
  const drafts = undismissed(mergeDrafts(pull?.held ?? [], ledger.drafts), [...(record?.dismissed ?? []), ...ledger.dismissed]);
  return { pull, listed: record?.shown ?? [], drafts, unread: ledger.unread };
}

/**
 * The drafts that can still be offered. One the pull request has moved past is said and taken out, since its item is read and judged again. Where GitHub cannot be read every draft stays: sending checks
 * each one again. A later comment of this account on the conversation drops nothing, since accord's own reply to another item is such a comment.
 */
function offered(place: Place, waits: Waiting): WaitingDraft[] {
  const read = readFeedback(place.ctx.root, place.ctx.env, place.repo, place.n);
  if ('failed' in read) return waits.drafts;
  // a ledger of another branch of the ticket holds nothing for this pull request
  const here = waits.drafts.filter((d) => d.local || d.ledger.some((l) => l.branch === ledgerBranch(place, read.pull.branch)));
  const gone = here.flatMap((draft) => {
    const why = past(place, read.feedback, draft, waits.pull?.closed === true || draft.closed === true);
    return why === undefined ? [] : [{ draft, why }];
  });
  if (gone.length === 0) return here;
  for (const { draft, why } of gone) place.say(`dropped: ${refsOf(draft).map((ref) => `${place.link}#${ref}`).join(' ')} (${why})`);
  const marks = new Set(gone.map(({ draft }) => draftMark(draft)));
  if (gone.some(({ draft }) => draft.local)) write(place, (w) => withoutHeld(w, place.key, (h) => marks.has(draftMark(h))));
  takeFromLedger(place, read.pull.branch, (d) => marks.has(draftMark(d)));
  return here.filter((d) => !marks.has(draftMark(d)));
}

/** `--held` without the yes: each draft with its number, kind, link and text; what was shown is noted, so that the yes covers it and nothing held after it. */
function list(place: Place, drafts: WaitingDraft[]): number {
  const { id, key, say } = place;
  drafts.forEach((draft, i) => {
    say(`held: ${i + 1} ${draft.kind} ${refsOf(draft).map((ref) => `${place.link}#${ref}`).join(' ')}`);
    quotedLines(draft.body).forEach(say);
  });
  const local = drafts.filter((d) => d.local);
  if (local.length > 0) write(place, (w) => withListed(w, key, local.reduce((at, draft) => (draft.at > at ? draft.at : at), '')));
  const pushed = drafts.filter((d) => !d.local);
  if (pushed.length > 0) write(place, (w) => withShown(w, key, id, new Date().toISOString(), pushed.map(draftMark)));
  for (const branch of new Set(pushed.filter((d) => !d.ledger.some((l) => l.here)).flatMap((d) => d.ledger.map((l) => l.branch)))) {
    say(`note: a draft stands in the ledger on origin/${branch} and not in this checkout: before the yes, run git merge --ff-only origin/${branch} in the checkout of ${branch}`);
  }
  return 0;
}

/** Why a draft of the list is not sent without another look, or undefined. A time in a ledger is its writer's, so there only the text that was listed counts. */
function notShown(waits: Waiting, draft: WaitingDraft): string | undefined {
  if (draft.local) return waits.pull?.listed !== undefined && draft.at > waits.pull.listed ? 'held after the list was shown: run --held and show it first' : undefined;
  return waits.listed.includes(draftMark(draft)) ? undefined : 'not shown in this clone yet: run --held and show it first';
}

/** Sends the drafts in the order they were made; the caller holds the send lock. */
function send(place: Place, waits: Waiting, lock: SendLock): number {
  const { ctx, id, say } = place;
  const sliceOf = sliceAt(place);
  const posting = postingHere(ctx);
  let code = 0;
  for (const draft of waits.drafts) {
    // the yes covers what the owner was shown: a draft held since the list was printed is not part of it
    const unshown = notShown(waits, draft);
    if (unshown !== undefined) {
      say(`held: ${names(draft)} (${unshown})`);
      continue;
    }
    lock.renew();
    // read before each one, so that nothing goes to an item that changed in the meantime
    const read = readTicketPull(place, sliceOf);
    if (read === undefined) return 2;
    const branch = ledgerBranch(place, read.pull.branch);
    if (!draft.local) {
      if (!draft.ledger.some((l) => l.branch === branch)) continue;
      // sent from a checkout that does not hold the entry, it would stay and be offered again; a done ticket's ledger is written no more
      if (!draft.ledger.some((l) => l.here && l.branch === branch) && !doneOnDefaultBranch(ctx.root, id)) {
        say(`held: ${names(draft)} (its entry is on origin/${branch} and not in this checkout: run git merge --ff-only origin/${branch} in the checkout of ${branch}, then this again)`);
        continue;
      }
    }
    const loop = loopOf(place, read.pull.branch);
    const verdict = judge(place, read, posting, draft, true, loop);
    // the sent draft leaves both places, and with it each older one it took the place of
    const done = (): void => {
      const mark = draftMark(draft);
      const gone = (h: HeldReply): boolean => draftMark(h) === mark || (h.at <= draft.at && answeredBy(draft)(h));
      if (waits.pull?.held.some(gone) === true) write(place, (w) => withoutHeld(w, place.key, gone));
      takeFromLedger(place, read.pull.branch, gone);
    };
    const close = (sent: Sent): void => closeThread(place, read, posting, draft, loop, sent);
    /** What a reply that is on GitHub leaves in the loop. */
    const noted = (): void => {
      noteDeclined(place, read, draft, loop);
      noteYes(place, read, posting, draft, loop);
    };
    if ('already' in verdict) {
      say(`already posted: ${verdict.already.link}`);
      done();
      noted();
      close(verdict.already);
    } else if ('refused' in verdict) {
      say(`refused: ${verdict.refused}`);
      code = 1;
    } else if ('held' in verdict) {
      say(`held: ${names(draft)} (${verdict.held})`);
    } else {
      let sent: Sent;
      try {
        sent = post(place, draft, verdict.text, read.noGraphql === true);
      } catch (err) {
        say(`unavailable: ${shown(ghFirstLine(err))}`);
        return 2;
      }
      posted(place, sent, read.pull.branch);
      done();
      noted();
      close(sent);
    }
  }
  return code;
}

/** `--held`: lists the drafts of the pull request, or with the owner's yes sends them. */
function waiting(place: Place, ownerYes: boolean): number {
  const { say, n, id } = place;
  let waits = waitingFor(place);
  if (waits.unread > 0) say(`note: ${waits.unread} ${waits.unread === 1 ? 'entry' : 'entries'} under ## Held replies of ${ledgerPath(id)} cannot be read; the file keeps what stands there`);
  if (waits.drafts.length > 0 && !ownerYes) {
    const left = offered(place, waits);
    if (left.length > 0) return list(place, left);
  } else if (waits.drafts.length > 0) {
    const lock = takeSendLock(place.ctx.root, n);
    if (lock === undefined) {
      say(`unavailable: ${BUSY} replies on #${n}; this one sent nothing, so run it again when that one has ended`);
      return 2;
    }
    try {
      // read again under the lock: a run that just ended has taken out what it sent
      waits = waitingFor(place);
      if (waits.drafts.length > 0) return send(place, waits, lock);
    } finally {
      lock.release();
    }
  }
  say('held: none');
  return 0;
}

/** The line that says what is left to do with a ledger this run changed. It is the last one, so that it is done before the turn ends. */
function nextStep(place: Place): void {
  const { due, id, say, ctx } = place;
  if (due === undefined) return;
  const before = remoteSession(ctx.env) ? ' before this session ends' : '';
  const push = `accord worktree push ${id} --branch`;
  if (due === 'uncommitted') say(`next: commit ${ledgerPath(id)} and push it${before}: ${push}`);
  else say(before === '' ? `next: push this commit (${push})` : `next: push this commit${before}: ${push}`);
}

/** The ref a value of `--discard` names: the link `--held` prints, the item's key, or the ref itself. */
function discardRef(place: Place, value: string): string {
  const prefix = place.link.toLowerCase() + '#';
  const ref = value.toLowerCase().startsWith(prefix) ? value.slice(prefix.length) : (itemKey(value)?.ref ?? value);
  if (!THREAD_REF.test(ref)) throw new UsageError(`--discard takes the link of what a held reply answers (${place.link}#<ref>), its key or its ref, not ${shown(value.slice(0, 100))}`);
  return ref;
}

/** Why a draft that stands in a ledger cannot be taken out from this checkout, or undefined. The same checkout sends it. */
function notHere(draft: WaitingDraft, branch: string): string | undefined {
  if (draft.ledger.some((l) => l.here && l.branch === branch)) return undefined;
  return `its entry is on origin/${branch} and not in this checkout: run git merge --ff-only origin/${branch} in the checkout of ${branch}, then this again`;
}

/** What is to be discarded, and what that leaves to say. */
interface Rejected {
  gone: WaitingDraft[];
  notes: string[];
  /** A draft the owner named that stays. */
  kept: boolean;
}

/**
 * Takes the rejected drafts of `named` out of the ledger and notes their items there, so that no clone is offered them again. A draft the ledger holds goes only where it can be taken out, under the rules for sending
 * it; one of this machine alone goes in any case, and in a cloud session its items are noted in the ledger too, since the record is thrown away with the machine.
 */
function discardInLedger(place: Place, named: WaitingDraft[], branch: string): Rejected {
  const { ctx, id, n, say } = place;
  const done = doneOnDefaultBranch(ctx.root, id);
  const cloud = remoteSession(ctx.env);
  const result: Rejected = { gone: [], notes: [], kept: false };
  const stays = (draft: WaitingDraft, why: string): void => {
    say(`not discarded: ${linksOf(place, draft)} (${why})`);
    result.kept = true;
  };
  const inFile: WaitingDraft[] = [];
  for (const draft of named) {
    const why = draft.ledger.length === 0 || done ? undefined : notHere(draft, branch);
    if (why !== undefined) stays(draft, why);
    else {
      result.gone.push(draft);
      if (draft.ledger.length > 0 || cloud) inFile.push(draft);
    }
  }
  if (inFile.length === 0) return result;
  const repo = place.declared?.repo;
  const why = done
    ? `${id} is done on the default branch`
    : inLedger(place, branch, {
        gone: (d) => ofPull(n, repo)(d) && inFile.some((draft) => replacedBy(draft, d)),
        dismiss: { pr: n, ...(repo === undefined ? {} : { repo }), keys: inFile.flatMap((draft) => draft.keys) },
      });
  if (why === undefined) return result;
  // a done ticket's ledger is written no more, so what stands in it stays and this machine alone holds that it was rejected
  if (done) result.notes.push(`note: ${ledgerPath(id)} keeps what stands there (${why}); this machine names it no more`);
  else {
    for (const draft of inFile.filter((d) => d.ledger.length > 0)) {
      stays(draft, why);
      result.gone = result.gone.filter((d) => d !== draft);
    }
    if (result.gone.length > 0 && cloud) result.notes.push(`note: ${ledgerPath(id)} does not hold that it was discarded (${why}), and this session's machine is not kept, so a later session names its item again`);
  }
  return result;
}

/** Whether `held` is `draft`, or an older text it took the place of, which would come back without it. */
const replacedBy = (draft: HeldReply, held: HeldReply): boolean => draftMark(held) === draftMark(draft) || (held.at <= draft.at && answeredBy(draft)(held));

/**
 * `--discard`: takes out the held drafts that answer what is named, says each with its text, and keeps their items as rejected, so that no line names them until the other side writes again. Nothing is sent. A name
 * no draft answers discards nothing at all. GitHub is read only where a ledger is to be written, for the branch of the pull request.
 */
function discard(place: Place, values: readonly string[]): number {
  const { ctx, say, n } = place;
  const refs = values.map((value) => discardRef(place, value));
  const sliceOf = sliceAt(place);
  const lock = takeSendLock(ctx.root, n);
  if (lock === undefined) {
    say(`unavailable: ${BUSY} replies on #${n}; this one discarded nothing, so run it again when that one has ended`);
    return 2;
  }
  try {
    const waits = waitingFor(place);
    let { drafts } = waits;
    let branch: string | undefined;
    if (remoteSession(ctx.env) || drafts.some((d) => d.ledger.length > 0)) {
      const read = readTicketPull(place, sliceOf);
      if (read === undefined) return 2;
      const at = ledgerBranch(place, read.pull.branch);
      branch = at;
      // a ledger of another branch of the ticket holds nothing for this pull request
      drafts = drafts.filter((d) => d.local || d.ledger.some((l) => l.branch === at));
    }
    const unknown = refs.find((ref) => !drafts.some((draft) => refsOf(draft).includes(ref)));
    if (unknown !== undefined) {
      say(`refused: no held reply of #${n} answers ${place.link}#${unknown}: run --held to see what is held`);
      return 1;
    }
    const named = drafts.filter((draft) => refsOf(draft).some((ref) => refs.includes(ref)));
    // the owner can reject only what they were shown, as with the yes
    const unseen = named.filter((draft) => notShown(waits, draft) !== undefined);
    for (const draft of unseen) say(`not discarded: ${linksOf(place, draft)} (${notShown(waits, draft)})`);
    const seen = named.filter((draft) => !unseen.includes(draft));
    const { gone, notes, kept }: Rejected = branch === undefined ? { gone: seen, notes: [], kept: false } : discardInLedger(place, seen, branch);
    if (gone.length > 0) {
      const seed = { ticket: place.id, at: new Date().toISOString() };
      write(place, (w) => withDismissed(w, place.key, (h) => gone.some((draft) => replacedBy(draft, h)), gone.flatMap((draft) => draft.keys), seed));
      for (const draft of gone) {
        say(`discarded: ${draft.kind} ${linksOf(place, draft)}`);
        quotedLines(draft.body).forEach(say);
      }
      notes.forEach(say);
      say('note: no line names what a discarded reply answered until the other side writes again');
      // a reason the owner rejected is never given again as the recorded one
      const declined = gone.filter((d) => d.kind === 'declined').flatMap(refsOf);
      if (declined.length > 0) inLoop(place, branch, (l) => withoutDeclined(l, declined));
    }
    return unseen.length === 0 && !kept ? 0 : 1;
  } finally {
    lock.release();
  }
}

/**
 * `--holds-no-point <key>`: the session read a summary of the loop's bot and found nothing in it to answer. Whether that is so is the session's reading; this checks only that it is such a summary, as it was read.
 * Nothing is sent. The loop keeps the key, so that no reply goes out for it and `accord pr loop` reads past it; drafts for it alone are taken out, and it counts as rejected, so that no line names it.
 */
function noPoint(place: Place, value: string): number {
  const { ctx, id, key, n, say } = place;
  const named = itemKey(value);
  if (named === undefined) throw new UsageError('--holds-no-point takes the key: line of the summary as accord pr feedback writes it (<ref>:<id of its newest comment>:<mark of its text>)');
  const lock = takeSendLock(ctx.root, n);
  if (lock === undefined) {
    say(`unavailable: ${BUSY} replies on #${n}; this one recorded nothing, so run it again when that one has ended`);
    return 2;
  }
  try {
    const read = readTicketPull(place, sliceAt(place));
    if (read === undefined) return 2;
    const { branch } = read.pull;
    const loop = loopOf(place, branch);
    if (loop === undefined || loop.closed === true) {
      say(`refused: no loop of a bot's reviews is open on #${n}, so no summary can be recorded as holding no point`);
      return 1;
    }
    const link = `${place.link}#${named.ref}`;
    const review = read.feedback.reviews.find((r) => r.item.ref === named.ref && r.item.hasText === true);
    if (review === undefined || !loopBotItem(loop, [review.note])) {
      say(`refused: ${link} is no summary of a review by ${loop.bot}, and only that can be recorded as holding no point`);
      return 1;
    }
    if (review.note.id !== named.last || itemMark([review.note]) !== named.mark) {
      say(`refused: ${link} was changed since it was read, read it again`);
      return 1;
    }
    // a draft that answers it could never go out, so it goes, whatever else it answered
    const about = (d: HeldReply): boolean => refsOf(d).includes(named.ref);
    const drafts = [...(readWork(ctx.root).work.pulls[key]?.held ?? []), ...ledgerHeld(ctx.root, id, [branch], n).drafts].filter(about);
    write(place, (w) => withDismissed(w, key, about, [value], { ticket: id, at: new Date().toISOString() }));
    inLoop(place, branch, (l) => withoutDeclined(withNoPoint(l, value), [named.ref]), { gone: (d) => ofPull(n, undefined)(d) && about(d), dismiss: { pr: n, keys: [value] } });
    say(`holds no point: ${link}: no reply goes out for it`);
    if (drafts.some((d) => d.keys.length > 1)) say('note: a held reply that answered other items too was taken out: write the reply to those again');
    return 0;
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
  const { discard: rejected, holdsNoPoint } = options;
  if (holdsNoPoint !== undefined && (replying || rejected !== undefined || options.held === true || options.ownerYes === true)) {
    throw new UsageError('--holds-no-point takes no --held, --owner-yes, --discard, --item, --kind, --body or --commit: it records one summary and sends nothing');
  }
  if (rejected !== undefined && (replying || options.held === true || options.ownerYes === true)) {
    throw new UsageError('--discard takes no --held, --owner-yes, --item, --kind, --body or --commit: it takes out what is held');
  }
  if (options.held === true && replying) throw new UsageError('--held takes no --item, --kind, --body or --commit: it lists or sends what is held');
  const code = holdsNoPoint !== undefined ? noPoint(place, holdsNoPoint) : rejected !== undefined ? discard(place, rejected) : options.held === true ? waiting(place, options.ownerYes === true) : one(place, options, cwd);
  nextStep(place);
  return code;
}
