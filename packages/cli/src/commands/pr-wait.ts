// Phase 15 D-22, D-21: `accord pr wait <id>` follows a ticket's pull request with `gh` and runs no model. It asks on a rhythm and ends on the first of: merged, closed,
// new feedback from a collaborator, a failed check, or the time limit. It reads the pull request, moves the base of the next slice's pull request onto the default branch, and may send the last
// slice's body back once (the closing check below), and makes accord's marked block of the body current when it sees a newer head (keepBlock); no ticket, record or ref is written, and nothing outlives the command.
// The sentence at the top of pr.ts, "it never calls gh" (Phase 8.1 D-03), binds `accord pr build`, the body builder (its `--update` is the one option that calls `gh`); this is a separate command and is the one place that asks `gh`.
// Every line it prints is a row of the output grammar in 15-06-PLAN.md (P1 to P2 progress, F1 to F5 final with exit 0, U1 and U2 with exit 2): the last stdout line of a run is one final line.
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FULL_SHA, baseMovable, blockHead, GH_COMMIT_CAP, headCommitDate, loadSnapshot, newestCommitDate, newestPr, prOf, prWaitVerdict, SAFE_BRANCH, trackerLine, workOf } from '@accord-dev/accord-core';
import type { InlineComment, PrRef, PrView, WaitVerdict } from '@accord-dev/accord-core';
import pkg from '../../package.json' with { type: 'json' };
import { gitDefaultRef, loadFromFs, UsageError } from '../load/fs.js';
import { ghFirstLine, ghRepoOfDeclared, ghRun } from '../load/gh.js';
import { pinMessage, versionOnDisk } from '../pin.js';
import { resolveRepo } from '../load/repos.js';
import { shown } from '../load/script-trust.js';
import { prHoldsSlice } from '../load/slice-pr.js';
import { sliceHomeOf } from '../load/slice-size.js';
import type { CommandContext } from '../run.js';
import { syncBody } from './pr-body-sync.js';
import { blockedBody, blockLane, checkedAt, sessionClaims } from './pr.js';
import { branchOf, git, ID } from './worktree.js';

/** `gh` is asked this often: 120 minutes is 160 calls, far under the hourly limit of the API (Phase 15 research 3.3). */
export const PR_WAIT_EVERY_MS = 45_000;
export const PR_WAIT_DEFAULT_MINUTES = 120;
/**
 * A-Info: Claude Code stops a background command after 120 minutes at most, and the skill gives the run a timeout of the limit plus one minute, capped there. A limit of 120 minutes would end at the
 * very moment the host stops the run, and the final `limit` line could be lost; the command therefore ends 2 minutes before that stop at the latest (an in-flight poll of a slow `gh` included).
 */
export const PR_WAIT_HOST_STOP_MINUTES = 120;
export const PR_WAIT_MARGIN_MINUTES = 2;
/** A-WR-03: this many polls in a row that fail end the wait as unavailable (about four minutes), where `gh` was logged out or its token revoked mid-wait; the run does not sit out the limit. */
export const PR_WAIT_FAIL_STREAK = 5;
/** How many times gh is asked to move the base of a slice's pull request before the refusal is said and the base left as it is. */
const BASE_MOVE_TRIES = 2;
/** A verdict that ends the wait. */
export type FinalVerdict = Exclude<WaitVerdict, { kind: 'pending' }>;

/**
 * How a wait ended: by a verdict, by the limit, or by `unreadable` (a run of failed polls, with the first line of the last failure); `failed` counts the polls whose `gh` call failed or whose
 * answer did not parse.
 */
export type WaitEnd<V = FinalVerdict> =
  | { kind: 'verdict'; verdict: V; failed: number }
  | { kind: 'limit'; failed: number; waitedMs: number }
  | { kind: 'unreadable'; failed: number; streak: number; last: string };

export interface WaitDeps<V extends { kind: string } = WaitVerdict> {
  /** One poll; a throw is a failed poll, counted and retried, and never read as merged or closed (T-15-14). */
  poll: () => V;
  now: () => number;
  sleep: (ms: number) => void;
  everyMs: number;
  limitMs: number;
  /** Polls in a row that may fail before the wait ends as `unreadable`; absent means PR_WAIT_FAIL_STREAK. */
  failStreak?: number;
}

/** Poll, sleep, poll again, until a verdict ends the wait, the limit passed or too many polls in a row failed. The first poll runs at once; a sleep never passes the limit. */
export function waitLoop<V extends { kind: string } = WaitVerdict>(deps: WaitDeps<V>): WaitEnd<Exclude<V, { kind: 'pending' }>> {
  const start = deps.now();
  const maxStreak = deps.failStreak ?? PR_WAIT_FAIL_STREAK;
  let failed = 0;
  let streak = 0;
  for (;;) {
    try {
      const verdict = deps.poll();
      streak = 0; // a poll that answered, quiet or not, ends a run of failures
      if (verdict.kind !== 'pending') return { kind: 'verdict', verdict: verdict as Exclude<V, { kind: 'pending' }>, failed };
    } catch (err) {
      failed += 1;
      streak += 1;
      if (streak >= maxStreak) return { kind: 'unreadable', failed, streak, last: ghFirstLine(err) };
    }
    const waitedMs = deps.now() - start;
    if (waitedMs >= deps.limitMs) return { kind: 'limit', failed, waitedMs };
    deps.sleep(Math.min(deps.everyMs, deps.limitMs - waitedMs));
  }
}

/**
 * The final line of a run, row F1 to F5 of the grammar; `n` is the number of the pull request watched. Everything printed here is a count, a number, a login or a sanitised check name.
 * `other` is the declared name of another repository when the pull request that ended the wait is that repository's (Phase 08.9.3 W-1): its feedback and failed checks are printed as counts only, since a login
 * and a check name there are text that this repository's people and workflows do not control. The number is that repository's too, so the merged, closed and limit lines end with `(repository <name>)` as well.
 */
export function finalLine(end: WaitEnd, n: number, other?: string): string {
  const where = other === undefined ? '' : ` (repository ${other})`;
  if (end.kind === 'limit') return `pr-wait: limit #${n} after ${Math.round(end.waitedMs / 60_000)} minutes (${end.failed} polls failed)${where}`;
  // row U1 reached after the wait had started: `gh` stopped answering (logged out, token revoked, offline); the skill reads it as unavailable, and nothing watches the pull request any more
  if (end.kind === 'unreadable') return `pr-wait: unavailable: ${end.streak} polls in a row failed (last: ${end.last}); check gh auth status and gh --version`;
  const v = end.verdict;
  switch (v.kind) {
    case 'merged':
      return `pr-wait: merged #${n}${where}`;
    case 'closed':
      return `pr-wait: closed #${n}${where}`;
    case 'feedback':
      if (other !== undefined) return `pr-wait: feedback #${n}: ${v.comments} comments, ${v.reviews} reviews, ${v.inline} inline (repository ${other}, logins not printed)`;
      return `pr-wait: feedback #${n}: ${v.comments} comments, ${v.reviews} reviews, ${v.inline} inline from ${v.logins.length === 0 ? 'reviewers' : v.logins.join(', ')}`;
    case 'ci-failed':
      if (other !== undefined) return `pr-wait: ci-failed #${n}: ${v.names.length} checks (repository ${other}, names not printed)`;
      return `pr-wait: ci-failed #${n}: ${v.names.join(', ')}`;
  }
}

/**
 * Run `gh` by name with an argument array and no shell (`ghRun` of load/gh.ts, Phase 08.9.3 R17): from this checkout, prompt-free, and aimed at another repository only with `repo` (its `<owner>/<repo>`, set as
 * `GH_REPO` from the declared remote); without it `gh` reads this repository, as it always did.
 */
function gh(ctx: CommandContext, args: string[], repo?: string): string {
  return ghRun(ctx.root, args, ctx.env, repo);
}

const VIEW_FIELDS = 'state,isDraft,mergedAt,closedAt,reviewDecision,comments,reviews,statusCheckRollup,commits,number,url,headRefName,baseRefName,headRefOid,body';
/** The inline review comments of a pull request, cut at the source to the fields the verdict reads: the text of a comment is never fetched. `{owner}` and `{repo}` are filled by `gh` from the repository it runs in. */
const INLINE_JQ = '.[] | {user: {login: .user.login}, author_association: .author_association, created_at: .created_at}';

/** The login `gh api user --jq .login` printed: one line of letters, digits and -._[] only; anything else is a failed read. */
function loginOnly(text: string): string {
  const login = text.trim();
  if (!/^[A-Za-z0-9._[\]-]{1,50}$/.test(login)) throw new Error('gh printed no login');
  return login;
}

/** A synchronous sleep: the commands of the CLI are synchronous and nothing here needs a signal handler. */
export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The limit in milliseconds: `pr.wait_minutes` (schema: '1' to '120'), else 120 minutes, and never more than the host's stop less the margin (A-Info), so the last line is printed before the host stops the run. */
export function limitOf(ctx: CommandContext): number {
  const minutes = Number(ctx.snapshot.config?.pr?.wait_minutes ?? PR_WAIT_DEFAULT_MINUTES);
  const set = Number.isInteger(minutes) && minutes >= 1 && minutes <= 120 ? minutes : PR_WAIT_DEFAULT_MINUTES;
  return Math.min(set, PR_WAIT_HOST_STOP_MINUTES - PR_WAIT_MARGIN_MINUTES) * 60_000;
}

/** The JSON lines `gh api --paginate --jq` printed, one object per line. A line that does not parse makes the poll fail: a half-read list is never taken for a quiet one. */
function inlineOf(text: string): InlineComment[] {
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as InlineComment);
}

/**
 * Follow the pull request of ticket `id` until it ends. Exit 0 with one final line F1 to F5; exit 2 with U1 when `gh` is missing or not logged in, U2 when no pull request has the
 * ticket's branch as its head, and a usage error for an id that is not one. It reads the pull request, moves the base of the next slice's pull request, may resend the last slice's body
 * once (see closingCheck) and makes accord's block of the body current on a newer head (see keepBlock); it writes no ticket, record or ref.
 */
export function prWait(ctx: CommandContext, id: string): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  const branch = branchOf(ctx.snapshot, id);
  if (!SAFE_BRANCH.test(branch) || branch.startsWith('-')) throw new UsageError(`ticket ${id}: the branch ${branch} is not a name this command passes to gh`);
  // Phase 15 D-28: a ticket whose plan has two or more slices is followed slice by slice; any other ticket makes exactly the calls below and no slice lookup.
  // Phase 08.9.3: a plan with a slice in another repository is followed slice by slice as well, whatever the number of slices.
  const numbers = sliceNumbersOf(ctx, id);
  const elsewhere = (workOf(ctx.snapshot, id)?.plan?.slices ?? []).some((s) => s.repo !== undefined);
  if (numbers.length >= 2 || (numbers.length === 1 && elsewhere)) return prWaitSliced(ctx, id, branch, numbers);

  // start: who `gh` acts as (nothing it writes is feedback), and the newest pull request of the branch; a failure of either is U1, since nothing can be followed
  let self: string;
  let found: { number: number; url: string };
  try {
    self = loginOnly(gh(ctx, ['api', 'user', '--jq', '.login']));
    const list = JSON.parse(gh(ctx, ['pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state,url', '--limit', '30'])) as { number: number; url?: string }[];
    const newest = newestPr(list);
    if (newest === undefined) {
      ctx.stdout.write(`pr-wait: no pull request for ${branch}\n`);
      return 2;
    }
    found = { number: newest.number, url: String(newest.url ?? '').replace(/[^\x21-\x7e]/g, '') };
  } catch (err) {
    ctx.stdout.write(`pr-wait: unavailable: ${ghFirstLine(err)}\n`);
    return 2;
  }

  const limitMs = limitOf(ctx);
  ctx.stdout.write(`pr-wait: watching #${found.number} ${found.url}, limit ${limitMs / 60_000} minutes\n`);
  const told = new Map<string, number>();
  const dates = new Map<string, string>();
  const regenerated = new Map<number, string>();
  const noticed = new Map<number, string>();
  const poll = (): WaitVerdict => {
    const view = viewOf(ctx, found.number);
    const verdict = judgeView(ctx, view, self, told, dates);
    keepBlock(ctx, id, undefined, view, regenerated, noticed);
    return verdict;
  };
  const end = waitLoop({ poll, now: Date.now, sleep: sleepSync, everyMs: PR_WAIT_EVERY_MS, limitMs });
  ctx.stdout.write(finalLine(end, found.number) + '\n');
  return end.kind === 'unreadable' ? 2 : 0;
}

/**
 * What `gh pr view --json` says of pull request `n`, with the number set: the part the verdict reads, and the base and head names the base move is judged by. `repo` is the `<owner>/<repo>` of another
 * repository (Phase 08.9.3 R17); the draft flag is what the released end of a held slice reads (R18).
 */
type Seen = PrView & { baseRefName?: string; headRefName?: string; isDraft?: boolean; headRefOid?: string; body?: string };
function viewOf(ctx: CommandContext, n: number, repo?: string): Seen {
  return { ...(JSON.parse(gh(ctx, ['pr', 'view', String(n), '--json', VIEW_FIELDS], repo)) as Seen), number: n };
}

/** A committed date as the api prints it: an ISO 8601 instant with a zone, nothing else. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The date after which an item of the pull request is new: its head commit's. `gh pr view` lists 100 commits at most, so for a longer pull request the list does not hold the head commit and `headCommitDate` is empty;
 * the head commit is then read with one `gh api` call, once for each head (`dates` keeps it, so a quiet wait does not ask at every poll). A read that fails or answers something that is not a date keeps the newest
 * listed date, the side that counts more items as new, and is asked again at the next poll.
 */
function sinceOf(ctx: CommandContext, view: Seen, dates: Map<string, string>, repo?: string): string {
  const listed = headCommitDate(view);
  if (listed !== '' || (view.commits?.length ?? 0) < GH_COMMIT_CAP) return listed;
  const oid = view.headRefOid;
  const fallback = newestCommitDate(view);
  if (typeof oid !== 'string' || !/^[0-9a-f]{40}$/.test(oid)) return fallback;
  const key = `${repo ?? ''}@${oid}`;
  const known = dates.get(key);
  if (known !== undefined) return known;
  try {
    const date = gh(ctx, ['api', `repos/{owner}/{repo}/commits/${oid}`, '--jq', '.commit.committer.date'], repo).trim();
    if (!ISO_INSTANT.test(date) || Number.isNaN(Date.parse(date))) return fallback;
    dates.set(key, date);
    return date;
  } catch {
    return fallback;
  }
}

function judgeView(ctx: CommandContext, view: Seen, self: string, told: Map<string, number>, dates: Map<string, string>, repo?: string): WaitVerdict {
  const n = view.number as number;
  // a merged or closed state needs nothing else, so a failing list of inline comments never hides it
  const ended = view.state === 'MERGED' || view.state === 'CLOSED';
  const inline = ended ? [] : inlineOf(gh(ctx, ['api', `repos/{owner}/{repo}/pulls/${n}/comments`, '--paginate', '--jq', INLINE_JQ], repo));
  const verdict = prWaitVerdict(view, inline, { since: ended ? '' : sinceOf(ctx, view, dates, repo), self });
  // a count of ignored items is kept per pull request; the same number in two repositories is two pull requests
  const key = `${repo ?? ''}#${n}`;
  if ((verdict.kind === 'pending' || verdict.kind === 'feedback') && verdict.ignored > (told.get(key) ?? 0)) {
    told.set(key, verdict.ignored);
    ctx.stdout.write(`pr-wait: ignored ${verdict.ignored} from non-collaborators\n`);
  }
  return verdict;
}

/**
 * GitHub #523 (item 3, no git hook): when the pull request of ticket `id` (slice `n`, or the whole ticket) is open and its head is not the head its body block was made from, make the block current: only when this checkout is
 * at the pull request's head, only the span between the markers (`blockedBody`), sent through `syncBody` (read again before sending, an edit made meanwhile is never overwritten). It is tried at most once per head (`done`
 * holds the last head tried for each pull request; a head this checkout is not at is not tried, and `told` keeps it from being said at every poll), prints only progress lines and never ends the wait or fails a poll. A ticket the block does not apply to is said nothing of. The prose is not checked here: when the body holds sentences under the
 * sections the session writes, the line says at which head they last were checked and `accord pr --update` checks them again; a body with none (no template, `pr.command`) gets the line without that part.
 */
function keepBlock(ctx: CommandContext, id: string, n: number | undefined, view: Seen, done: Map<number, string>, told: Map<number, string>): void {
  const number = view.number as number;
  const head = view.headRefOid;
  if (view.state !== 'OPEN' || typeof head !== 'string' || !FULL_SHA.test(head) || typeof view.body !== 'string' || done.get(number) === head) return;
  if (blockHead(view.body) === head) return;
  const say = (why: string): void => void ctx.stdout.write(`pr-wait: body block not regenerated: ${shown(why)}
`);
  try {
    if (blockLane(ctx, id, n) === undefined) {
      done.set(number, head);
      return;
    }
    const local = git(ctx.root, ['rev-parse', 'HEAD']).trim();
    // said once for this head and this reason, and not counted as tried: this checkout may catch up with the pull request, or be cleaned, at a later poll
    const sayOnce = (why: string): void => {
      if (told.get(number) === `${head} ${why}`) return;
      told.set(number, `${head} ${why}`);
      say(why);
    };
    if (local !== head) return sayOnce(`this checkout is at ${local.slice(0, 12)}, the pull request at ${head.slice(0, 12)}`);
    // the block is read from the files of the accord folder: a change no commit holds is not what the head being stamped says, and a stamped head is never made again
    if (git(ctx.root, ['status', '--porcelain', '--', 'accord']).trim() !== '') return sayOnce(`accord/ has uncommitted changes, so a block made now would not be the one of ${head.slice(0, 12)}`);
    done.set(number, head);
    // the wait started long before this head: the ledger, plan and slices the block is made from are read again here, at this head, not taken from the snapshot of the start
    const now: CommandContext = { ...ctx, snapshot: loadSnapshot(loadFromFs(ctx.root), ctx.memo === undefined ? {} : { memo: ctx.memo }) };
    // and under the same rule as every command that reads the repository: a pin this build does not match, or a config it cannot read (so its `pr` keys are unknown), makes no block
    if (now.snapshot.config === undefined) return say('accord/config.yml cannot be read by this build at this head');
    const pin = pinMessage(now.snapshot.config.accord, pkg.version, versionOnDisk());
    if (pin !== undefined) return say(pin);
    // whether the new body holds sentences under the sections the session writes: with none there is no prose to check again, and the line says nothing of it; a template that cannot be read at this head
    // (a pr.template git no longer tracks) leaves that unknown, which never stops the block from being kept current, and the line then asks for the check
    let prose = false;
    const out = syncBody(ctx, number, undefined, (live) => {
      const fresh = blockedBody(now, id, n, { body: live, head, base: view.baseRefName });
      if (!('body' in fresh)) return { refused: 'refused' in fresh ? fresh.refused : 'no accord block applies' };
      try {
        prose = sessionClaims(now, fresh.body, fresh.facts, fresh.part).length > 0;
      } catch (err) {
        if (!(err instanceof UsageError)) throw err;
        prose = true;
      }
      return { body: fresh.body };
    });
    if (out.kind === 'refused' || out.kind === 'failed') return say(out.why);
    if (out.kind === 'sent') {
      const again = prose ? `; the prose was last checked at ${checkedAt(ctx, id)?.slice(0, 12) ?? 'never'}: run accord pr --update ${id}${n === undefined ? '' : ` --slice ${n}`} to check it again` : '';
      ctx.stdout.write(`pr-wait: body block regenerated at ${head.slice(0, 12)}${again}\n`);
    }
  } catch (err) {
    say(ghFirstLine(err));
  }
}

/** How often, and how far apart, GitHub is asked whether a pull request closes its issue before the answer is taken to be no. */
const CLOSING_LOOKS = 5;
const CLOSING_EVERY_MS = 2_000;

/** The body without every line that is exactly `line`, and without the one blank line before each. */
function withoutLine(body: string, line: string): string {
  const out: string[] = [];
  for (const l of body.split('\n')) {
    if (l.trimEnd() !== line) {
      out.push(l);
      continue;
    }
    if (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
  }
  return out.join('\n');
}

/**
 * After the last slice's pull request moved onto the default branch: does GitHub now read its closing line, so the issue closes at the merge? GitHub reads closing keywords only on a pull request that targets the
 * default branch and keeps what it read when the base was another branch, so it is asked (`closingIssuesReferences`). When the line is not linked and the body still holds it exactly, the body is sent back twice, once
 * without the line and once as it was read, which makes GitHub parse it again, and asked once more. Nothing else of the body is changed, and a body that no longer holds the line is left alone. The issue itself is
 * never touched: when it will not close, the person closes it. Every `gh` failure ends the check with one line and the wait goes on.
 */
function closingCheck(ctx: CommandContext, pr: number, ghRepo: string | undefined, line: string): void {
  const [, repo, number] = /^(?:Fixes|Refs) ([^#]+)#(\d+)$/.exec(line) ?? [];
  if (repo === undefined || number === undefined) return;
  const issue = `${repo}#${number}`;
  const suffix = `/${repo}/issues/${number}`.toLowerCase();
  const asked = (): boolean => {
    const view = JSON.parse(gh(ctx, ['pr', 'view', String(pr), '--json', 'closingIssuesReferences'], ghRepo)) as { closingIssuesReferences?: { url?: unknown }[] };
    return (view.closingIssuesReferences ?? []).some((r) => typeof r.url === 'string' && r.url.toLowerCase().endsWith(suffix));
  };
  // GitHub links the line a few seconds after the base moves (seen with real pull requests: not at the first look, linked within three seconds), so a few looks come before the line is taken for unlinked
  const linked = (): boolean => {
    for (let look = 0; look < CLOSING_LOOKS; look += 1) {
      if (look > 0) sleepSync(CLOSING_EVERY_MS);
      if (asked()) return true;
    }
    return false;
  };
  const closes = (again: boolean): string => `pr-wait: #${pr} closes ${issue} on merge${again ? ' (after its body was sent again)' : ''}\n`;
  const never = `pr-wait: #${pr} does not close ${issue}; close it by hand after the merge\n`;
  const files: string[] = [];
  let restore: (() => void) | undefined;
  try {
    if (linked()) {
      ctx.stdout.write(closes(false));
      return;
    }
    const readBody = (): unknown => (JSON.parse(gh(ctx, ['pr', 'view', String(pr), '--json', 'body'], ghRepo)) as { body?: unknown }).body;
    const body = readBody();
    if (typeof body !== 'string' || !body.split('\n').some((l) => l.trimEnd() === line)) {
      ctx.stdout.write(never);
      return;
    }
    const place = (name: string, text: string): string => {
      const file = resolve(ctx.root, git(ctx.root, ['rev-parse', '--git-path', `accord-closing-${pr}-${name}.md`]).trim());
      files.push(file);
      writeFileSync(file, text);
      return file;
    };
    const without = place('without', withoutLine(body, line));
    const whole = place('whole', body);
    const send = (file: string): void => void gh(ctx, ['pr', 'edit', String(pr), '--body-file', file], ghRepo);
    // read the body again just before it is sent: a person or a bot may have edited it since the first read, and that edit must not be overwritten
    if (readBody() !== body) throw new Error('its body changed while it was being read, so it was not touched');
    // armed before the first send: a send can fail after GitHub applied it (a client timeout), and the original body is then put back
    restore = () => send(whole);
    send(without);
    send(whole);
    restore = undefined;
    ctx.stdout.write(linked() ? closes(true) : never);
  } catch (err) {
    ctx.stdout.write(`pr-wait: could not check whether #${pr} closes ${issue}: ${shown(ghFirstLine(err))}\n`);
    if (restore !== undefined) {
      try {
        restore();
      } catch {
        ctx.stdout.write(`pr-wait: the body of #${pr} was left without its closing line; put ${line} back by hand\n`);
      }
    }
  } finally {
    for (const f of files) rmSync(f, { force: true });
  }
}

/** The slice numbers of the ticket's plan, ascending: empty when the plan has no `## Slice` section. */
function sliceNumbersOf(ctx: CommandContext, id: string): number[] {
  const slices = workOf(ctx.snapshot, id)?.plan?.slices ?? [];
  return [...new Set(slices.map((s) => s.n))].sort((a, b) => a - b);
}

/** One slice of a sliced ticket: where it lives (`sliceHome`, Phase 08.9.3 D-14), its newest pull request once there is one, and whether that pull request merged. */
interface SliceWatch {
  k: number;
  branch: string;
  /** The declared name of another repository's clone; absent for this repository. */
  repo?: string;
  /** The `<owner>/<repo>` `gh` is aimed at for this slice's pull request, from the declared remote; absent for this repository (Ruling R17). */
  ghRepo?: string;
  /** The previous slice of the SAME repository, the one this slice's pull request is stacked on; absent for the first slice of a repository. */
  previousN?: number;
  pr?: PrRef & { isDraft?: boolean };
  merged: boolean;
  /** The base the pull request had when it was seen merged (C-WR-02): the base move below is made only after a merge into the default branch. */
  mergedBase?: string;
}

/**
 * The newest pull request whose head is the slice's branch, with the base and head names the base move is judged by. In another repository only entries with a whole positive number are kept: nothing else of
 * that repository's answer is read (T-08.9.3-29).
 */
export function newestOf(ctx: CommandContext, w: { branch: string; ghRepo?: string; slice?: { id: string; n: number; repo?: string } }): (PrRef & { isDraft?: boolean }) | undefined {
  type Row = PrRef & { isDraft?: boolean; headRefOid?: unknown };
  const slice = w.slice;
  /** Whether the pull request is shown not to hold the slice's commits: its head is a commit of the clone that does not descend from the slice's start or lacks the slice branch's tip. No head, or a head the clone lacks, is no such proof, and nothing is fetched. */
  const notHeld = (p: Row): boolean =>
    slice !== undefined &&
    typeof p.headRefOid === 'string' &&
    /^[0-9a-f]{40}$/.test(p.headRefOid) &&
    prHoldsSlice(ctx.root, ctx.snapshot, slice.id, slice.n, p.headRefOid, slice.repo, { fetch: false, find: { scan: false, store: false } }) === 'not';
  // a slice's link is read before its branch name is: the pull request a person or `accord pr link` named is the slice's, unless its head is shown not to hold the slice
  const ledger = slice === undefined ? undefined : workOf(ctx.snapshot, slice.id)?.ledger?.slices;
  const link = slice === undefined || ledger === undefined ? undefined : prOf(ledger, slice.n, slice.repo);
  if (link !== undefined) {
    const view = JSON.parse(gh(ctx, ['pr', 'view', String(link), '--json', 'number,state,isDraft,baseRefName,headRefName,url,headRefOid'], w.ghRepo)) as Row;
    if (view.number === link && typeof view.state === 'string' && !notHeld(view)) return view;
  }
  const fields = slice === undefined ? 'number,state,isDraft,baseRefName,headRefName,url' : 'number,state,isDraft,baseRefName,headRefName,url,headRefOid';
  const list = JSON.parse(gh(ctx, ['pr', 'list', '--head', w.branch, '--state', 'all', '--json', fields, '--limit', '30'], w.ghRepo)) as Row[];
  const rows = w.ghRepo === undefined ? list : list.filter((p) => Number.isSafeInteger(p.number) && p.number > 0);
  return newestPr(rows.filter((p) => !notHeld(p)));
}

/** The pull request link told on the `watching` line: the one `gh` gave for this repository (control characters out), and for another repository one built from its validated `<owner>/<repo>` and the number. */
function linkOf(w: SliceWatch, pr: PrRef): string {
  return w.ghRepo === undefined ? String(pr.url ?? '').replace(/[^\x21-\x7e]/g, '') : `https://github.com/${w.ghRepo}/pull/${pr.number}`;
}

/**
 * The default branch's name as the pull request base: origin's default ref (a full ref name) without its remote, and nothing when it is not a name this command passes to gh. For a slice of another repository
 * it is read in that repository's STORED clone (nothing is searched or stored here); a clone that is not there, or is refused, gives nothing.
 */
export function defaultBranch(ctx: CommandContext, repo?: string): string | undefined {
  let dir = ctx.root;
  if (repo !== undefined) {
    const found = resolveRepo(ctx.root, ctx.snapshot.config, repo, { scan: false, store: false });
    if ('refused' in found) return undefined;
    dir = found.path;
  }
  const name = gitDefaultRef(dir)?.replace(/^(?:refs\/remotes\/)?origin\//, '');
  return name !== undefined && SAFE_BRANCH.test(name) && !name.startsWith('-') ? name : undefined;
}

/**
 * Phase 15 D-28, D-08 and Phase 08.9.3 D-08, D-13: the wait of a sliced ticket, slice by slice in deploy order across repositories. Each slice's branch and repository come from `sliceHome` (the claim branch for the first
 * slice of this repository, `slice/<id>/<k>` for the others); a slice's pull request is its ledger link when it has one and the newest by its branch's name otherwise, either one set aside when its head is shown not
 * to hold the slice's commits (`newestOf`); a slice of another repository is read with `gh` aimed at it by `GH_REPO` (Ruling R17). The wait follows the lowest slice whose pull request is not merged;
 * when that one merges, the base of the next slice of the SAME repository, stacked on it, is moved to that repository's default branch (never across repositories, T-08.9.3-31), and the wait goes on with it. It ends
 * `merged` when every slice's pull request merged, and `released` (Ruling R18) when every slice below a held slice merged and the held slice is in another repository than the one before it with its pull request
 * missing or draft: the verify skill then writes the held slice's block. One clock, the one limit, covers the whole wait. Its writes are the base move (D-21 read otherwise) and accord's block of a body (keepBlock): it never merges, closes or comments.
 */
function prWaitSliced(ctx: CommandContext, id: string, claimBranch: string, numbers: number[]): number {
  const watches: SliceWatch[] = [];
  const count = numbers[numbers.length - 1];
  /** The newest pull request of a slice: its ledger link first, then its branch name, each trusted unless its head is shown not to hold the slice. */
  const lookup = (w: SliceWatch): (PrRef & { isDraft?: boolean }) | undefined =>
    newestOf(ctx, { branch: w.branch, ...(w.ghRepo === undefined ? {} : { ghRepo: w.ghRepo }), slice: { id, n: w.k, ...(w.repo === undefined ? {} : { repo: w.repo }) } });
  let self: string;
  try {
    self = loginOnly(gh(ctx, ['api', 'user', '--jq', '.login']));
    for (const k of numbers) {
      const home = sliceHomeOf(ctx.snapshot, id, k, claimBranch);
      if (home === undefined) throw new UsageError(`ticket ${id}: slice ${k} names no branch this command passes to gh`);
      const branch = home.branch;
      if (!SAFE_BRANCH.test(branch) || branch.startsWith('-')) throw new UsageError(`ticket ${id}: the branch ${branch} is not a name this command passes to gh`);
      let ghRepo: string | undefined;
      if (home.repo !== undefined) {
        ghRepo = ghRepoOfDeclared(ctx.snapshot.config, home.repo);
        if (ghRepo === undefined) {
          ctx.stdout.write(`pr-wait: unavailable: ${home.repo}'s remote is not a github.com repository\n`);
          return 2;
        }
      }
      const w: SliceWatch = { k, branch, ...(home.repo === undefined ? {} : { repo: home.repo }), ...(ghRepo === undefined ? {} : { ghRepo }), ...(home.previous === undefined ? {} : { previousN: home.previous.n }), merged: false };
      const pr = lookup(w);
      if (watches.length === 0 && pr === undefined) {
        ctx.stdout.write(`pr-wait: no pull request for ${branch}\n`);
        return 2;
      }
      if (pr !== undefined) {
        w.pr = pr;
        w.merged = pr.state === 'MERGED';
      }
      watches.push(w);
    }
  } catch (err) {
    if (err instanceof UsageError) throw err;
    ctx.stdout.write(`pr-wait: unavailable: ${ghFirstLine(err)}\n`);
    return 2;
  }

  const limitMs = limitOf(ctx);
  /** The slice the wait is on: the lowest whose pull request is not merged, else the last that has one. */
  const current = (): SliceWatch => watches.find((w) => w.pr !== undefined && !w.merged) ?? (watches.filter((w) => w.pr !== undefined).at(-1) as SliceWatch);
  const first = current();
  ctx.stdout.write(`pr-wait: watching #${(first.pr as PrRef).number} (slice ${first.k} of ${count}) ${linkOf(first, first.pr as PrRef)}, limit ${limitMs / 60_000} minutes\n`);
  const told = new Map<string, number>();
  const dates = new Map<string, string>();
  const regenerated = new Map<number, string>();
  const noticed = new Map<number, string>();
  const attempts = new Map<number, number>(); // how often gh was asked to move the base of each slice's pull request: a refusal is tried once more at the next poll, never at every one (a blip passes, a real refusal stops)
  const settled = new Set<number>(); // the slices whose base move is over: made, refused for good, or not needed
  const unsaid = new Map<number, string>(); // the refusal of a first attempt, said when the second attempt fails or, if the wait ends first, just before its last line
  const pending: WaitVerdict = { kind: 'pending', ignored: 0 };
  /** Set when the wait cannot go on and is not one of the verdicts: the next slice has no pull request (row U2, exit 2), or a held slice is released (R18, exit 0). Printed after the loop. */
  const halt: { line?: string; code?: number } = {};
  /** The slice whose pull request ended the wait with feedback or a failed check: its repository decides how much of the final line is printed (W-1). */
  let ended: SliceWatch | undefined;

  const poll = (): WaitVerdict => {
    // C-WR-03, D-28: a slice that has no pull request yet is looked up every round, so one opened while an earlier slice is still open is watched from the next poll on
    for (const w of watches) {
      if (w.pr !== undefined) continue;
      const pr = lookup(w);
      if (pr !== undefined) {
        w.pr = pr;
        w.merged = pr.state === 'MERGED';
      }
    }
    // every pull request not merged is looked at each round, lowest slice first: a later slice's feedback or failed check ends the wait as well (D-28)
    const open = watches.filter((w) => w.pr !== undefined && !w.merged);
    const seen = new Map<SliceWatch, { view: Seen; verdict: WaitVerdict }>();
    for (const w of open) {
      const view = viewOf(ctx, (w.pr as PrRef).number, w.ghRepo);
      seen.set(w, { view, verdict: judgeView(ctx, view, self, told, dates, w.ghRepo) });
    }
    // GitHub #523 (item 3): the block of each open pull request of this repository follows its head
    for (const [w, s] of seen) if (w.repo === undefined) keepBlock(ctx, id, w.k, s.view, regenerated, noticed);
    for (const [w, s] of seen) {
      if (s.verdict.kind !== 'merged') continue;
      w.merged = true;
      if (s.view.baseRefName !== undefined) w.mergedBase = s.view.baseRefName;
    }

    // each merged slice's next pull request of the same repository, still on the merged branch, goes to that repository's default branch (D-08, T-15-38): judged on what `gh pr view` just said of it.
    // A slice of another repository is never the next one: its base is that repository's own (T-08.9.3-31).
    for (const w of watches) {
      const next = w.merged ? watches.find((x) => x.previousN === w.k && x.repo === w.repo) : undefined;
      const look = next === undefined ? undefined : seen.get(next);
      if (next === undefined || look === undefined || next.merged || settled.has(next.k)) continue;
      const nextPr: PrRef = { number: (next.pr as PrRef).number, state: look.view.state, baseRefName: look.view.baseRefName, headRefName: look.view.headRefName };
      if (!baseMovable(w.branch, next.branch, nextPr)) continue;
      // C-WR-02, D-08: the next slice goes to the default branch only after the slice before it merged into the default branch. A slice merged into another branch (an earlier slice's, say) does not
      // move it, and the merged slice's own base is never taken for the default branch.
      const def = defaultBranch(ctx, w.repo);
      const mergedInto = w.mergedBase ?? w.pr?.baseRefName;
      const why = def === undefined ? 'the default branch of the clone is not known' : mergedInto === def ? undefined : `#${(w.pr as PrRef).number} merged into ${mergedInto !== undefined && SAFE_BRANCH.test(mergedInto) ? mergedInto : 'another branch'}, not ${def}`;
      if (def === undefined || why !== undefined) {
        settled.add(next.k); // said once, not at every poll, and never retried: asking again would give the same answer
        ctx.stdout.write(`pr-wait: base of #${nextPr.number} not moved: ${why}\n`);
        continue;
      }
      // another session, or a person, already put the base on the default branch: nothing to edit
      if (look.view.baseRefName === def) {
        settled.add(next.k);
        continue;
      }
      const attempt = (attempts.get(next.k) ?? 0) + 1;
      attempts.set(next.k, attempt);
      try {
        gh(ctx, ['pr', 'edit', String(nextPr.number), '--base', def], next.ghRepo);
        settled.add(next.k);
        unsaid.delete(next.k);
        ctx.stdout.write(`pr-wait: slice ${w.k} merged #${(w.pr as PrRef).number}, base of #${nextPr.number} moved to ${def}\n`);
      } catch (err) {
        // the first refusal is kept quiet and tried again at the next poll; the second is said once and the base is left as it is
        const refusal = `pr-wait: base of #${nextPr.number} not moved: ${ghFirstLine(err)}\n`;
        if (attempt < BASE_MOVE_TRIES) {
          unsaid.set(next.k, refusal);
          continue;
        }
        settled.add(next.k);
        unsaid.delete(next.k);
        ctx.stdout.write(refusal);
        continue;
      }
      // the last slice carries the line that closes the issue; GitHub is asked now whether it reads that line on the new base
      if (next.k === count) {
        const closing = trackerLine(ctx.snapshot.config, ctx.snapshot.tickets[id]?.frontmatter?.tracker, 'Fixes');
        if (closing !== undefined && 'line' in closing) closingCheck(ctx, nextPr.number, next.ghRepo, closing.line);
      }
    }

    // merged ends the wait only when every slice's pull request merged (D-28)
    const last = watches[watches.length - 1];
    if (watches.every((w) => w.pr !== undefined && w.merged)) return { kind: 'merged', number: (last.pr as PrRef).number };

    // D-08, D-13, Ruling R18: every slice below the lowest unmerged slice merged, and that slice is in another repository than the one before it, with its pull request missing or still a draft: it is free, and
    // the wait ends so the verify skill writes its block after the earlier slice merged (a draft cannot merge until verify finishes, so waiting on it would never end)
    const held = watches.findIndex((w) => !w.merged);
    if (held > 0 && watches[held].repo !== watches[held - 1].repo) {
      const w = watches[held];
      const state = seen.get(w)?.view.state ?? w.pr?.state;
      const draft = w.pr === undefined || (state === 'OPEN' && (seen.get(w)?.view.isDraft ?? w.pr.isDraft) === true);
      if (draft) {
        const before = watches[held - 1];
        halt.line = `pr-wait: released slice ${w.k}: slice ${before.k} (${before.repo ?? 'this repository'}) merged #${(before.pr as PrRef).number}`;
        halt.code = 0;
        return { kind: 'closed', number: 0 };
      }
    }

    for (const w of watches) {
      const verdict = seen.get(w)?.verdict;
      if (verdict !== undefined && verdict.kind !== 'pending' && verdict.kind !== 'merged') {
        ended = w;
        return verdict;
      }
    }
    // no pull request left to watch but a slice has none: look once more, since one may have been opened while this round ran; a slice that still has none ends the wait naming it
    if (!watches.some((w) => w.pr !== undefined && !w.merged)) {
      for (const w of watches) {
        if (w.pr !== undefined) continue;
        const pr = lookup(w);
        if (pr !== undefined) {
          w.pr = pr;
          w.merged = pr.state === 'MERGED';
        }
      }
      const missing = watches.find((w) => w.pr === undefined);
      if (missing !== undefined && !watches.some((w) => w.pr !== undefined && !w.merged)) {
        halt.line = `pr-wait: no pull request for ${missing.branch}`;
        return { kind: 'closed', number: 0 };
      }
    }
    return pending;
  };
  const end = waitLoop({ poll, now: Date.now, sleep: sleepSync, everyMs: PR_WAIT_EVERY_MS, limitMs });
  // a base that gh refused once, with the wait over before the second attempt: the person still hears that it was not moved
  for (const line of unsaid.values()) ctx.stdout.write(line);
  if (halt.line !== undefined) {
    ctx.stdout.write(halt.line + '\n');
    return halt.code ?? 2;
  }
  // the repository of the pull request the line is about: the last slice when every slice merged, the slice that ended the wait with another verdict, the slice being watched when the limit passed
  const endedIn = end.kind === 'verdict' ? (end.verdict.kind === 'merged' ? watches[watches.length - 1].repo : (ended as SliceWatch | undefined)?.repo) : end.kind === 'limit' ? current().repo : undefined;
  ctx.stdout.write(finalLine(end, end.kind === 'verdict' ? end.verdict.number : (current().pr as PrRef).number, endedIn) + '\n');
  return end.kind === 'unreadable' ? 2 : 0;
}
