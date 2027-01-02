// The file of the work record, `accord/pr-work.json` in the repository's common git directory, beside the holds file: every worktree of the clone shares it and git never tracks it, so holding a reply costs no commit,
// push or CI run. A write happens under the holds lock and replaces the file whole. A file that cannot be read is moved aside, never written over, since it may hold a reply nobody has seen. Sending has a lock of its
// own for each pull request, so that one reply is never sent by two runs, and no other command waits while GitHub is asked.
// A cloud session's machine is thrown away, and its record with it: there the drafts and the loop of a bot's reviews stand in the ticket's ledger, which is read here from this checkout and from origin's branch as
// last fetched.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { answeredBy, countedLoop, draftMark, emptyWork, formatWork, heldFromLedger, heldSection, parseWork, renderSubject, SAFE_BRANCH, SAFE_ID, sameRounds } from '@accord-dev/accord-core';
import type { HeldLedger, HeldReply, LedgerDraft, PrLoop, PrWork, RepoSnapshot } from '@accord-dev/accord-core';
import { doneOnDefaultBranch } from './done-on-default.js';
import { catBatch, currentBranch, UsageError } from './fs.js';
import { runGitSync } from './git-spawn.js';
import { ghFirstLine } from './gh.js';
import { gitDirsOf } from './gitdir.js';
import { ignoredBy } from './ignored.js';
import { writeLedger } from './ledger-commit.js';
import { takeLock, withHoldsLock } from './lock.js';
import { shown } from './script-trust.js';

const FILE = 'pr-work.json';
/** Larger than anything the bounds of the record allow for a person's pull requests; a file over it is not read into memory. */
const MAX_BYTES = 32 * 1024 * 1024;
/** A send lock older than this is left over whatever its pid says. A run renews it before each reply, and one reply is a handful of `gh` calls of at most a minute each. */
const SEND_STALE_MS = 15 * 60_000;

const folderOf = (root: string): string => {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new UsageError('the git directory of this checkout cannot be read');
  return dirs.commonDir.replace(/\\/g, '/') + '/accord';
};

/** The path of the record, with forward slashes. */
export const workFile = (root: string): string => `${folderOf(root)}/${FILE}`;

function readFile(file: string): { work: PrWork; whole: boolean } {
  try {
    if (statSync(file).size > MAX_BYTES) return { work: emptyWork(), whole: false };
    return parseWork(readFileSync(file, 'utf8'));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? parseWork(undefined) : { work: emptyWork(), whole: false };
  }
}

/** The record as it stands, read without the lock: a write replaces the file whole. `whole` is false when not all of it could be read. */
export const readWork = (root: string): { work: PrWork; whole: boolean } => readFile(workFile(root));

/** Windows refuses to replace a file another process has open for a moment. */
function replace(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      if (attempt === 50) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

/** A cloud session of Claude Code. It says only where a held draft is kept. */
export const remoteSession = (env: NodeJS.ProcessEnv): boolean => env.CLAUDE_CODE_REMOTE === 'true';

const git = (root: string, args: readonly string[]): string => runGitSync(args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** The name of origin's `branch` as this clone last fetched it, or undefined for a name that is not passed to git. */
const originRef = (branch: string): string | undefined => (SAFE_BRANCH.test(branch) && !branch.startsWith('-') ? `refs/remotes/origin/${branch}` : undefined);

const textAt = (file: string): string | undefined => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/** Whether this checkout holds every commit of `ref`. */
function holds(root: string, ref: string): boolean {
  try {
    git(root, ['merge-base', '--is-ancestor', ref, 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

/** A draft of a ledger: the branch it was read for, and whether the ledger of this checkout holds it, on that branch. */
export interface LedgerFound extends LedgerDraft {
  branch: string;
  here: boolean;
}

/** Whether an entry of a ledger is of pull request `pr`, of this repository or, with `repo`, of that one. */
export const ofPull = (pr: number, repo: string | undefined) => (entry: { pr: number; repo?: string }): boolean => entry.pr === pr && entry.repo?.toLowerCase() === repo?.toLowerCase();

const dismissedIn = (ledger: HeldLedger, pr: number, repo: string | undefined): string[] => (ledger.dismissed ?? []).filter(ofPull(pr, repo)).map((d) => d.key);

const ledgerOf = (ticket: string): string => `accord/tickets/${ticket}/ledger.md`;

/**
 * The ledger of `ticket` on `branch`: as this checkout has it where it is on that branch, and as origin had it at the last fetch. Nothing is fetched here. A checkout that holds every commit of origin's branch is
 * taken alone, so that an entry taken out here stays out before it is pushed. Any trouble gives nothing.
 */
function ledgersOf(root: string, ticket: string, branch: string): { read: HeldLedger; here: boolean }[] {
  const ref = originRef(branch);
  if (!SAFE_ID.test(ticket) || ref === undefined) return [];
  const rel = ledgerOf(ticket);
  try {
    const checkout = currentBranch(root) === branch ? textAt(join(root, rel)) : undefined;
    const pushed = checkout !== undefined && holds(root, ref) ? undefined : catBatch(root, [`${ref}:${rel}`], rel)[0];
    return ([[checkout, true], [pushed, false]] as const).flatMap(([text, here]) => (text === undefined ? [] : [{ read: heldFromLedger(text), here }]));
  } catch {
    // a branch git cannot read holds nothing
    return [];
  }
}

/** The loop of pull request `pr` that the ledger of `ticket` holds on `branch`, and `broken` when a loop line there does not read. */
export function ledgerLoop(root: string, ticket: string, branch: string, pr: number): { loop: PrLoop | undefined; broken: boolean } {
  let loop: PrLoop | undefined;
  let broken = false;
  for (const { read } of ledgersOf(root, ticket, branch)) {
    broken ||= read.brokenLoop === true;
    loop = countedLoop(loop, read.loops?.find(ofPull(pr, undefined))?.loop);
  }
  return { loop, broken };
}

/** The loop of pull request `pr` of this repository as it is counted: the record of this clone under `key`, where it is of `ticket`, and the ledger on `branch`. `kept` is the ledger's alone. */
export function loopOn(root: string, ticket: string, key: string, branch: string, pr: number): { loop: PrLoop | undefined; kept: PrLoop | undefined } {
  const pull = readWork(root).work.pulls[key];
  const kept = ledgerLoop(root, ticket, branch, pr).loop;
  return { loop: countedLoop(pull?.ticket === ticket ? pull.loop : undefined, kept), kept };
}

/** The loops the ledger of `ticket` holds on any of `branches`, by the number of a pull request of this repository. */
export function ledgerLoops(root: string, ticket: string, branches: readonly string[]): Map<number, PrLoop> {
  const loops = new Map<number, PrLoop>();
  for (const branch of new Set(branches)) {
    for (const { read } of ledgersOf(root, ticket, branch)) {
      for (const { pr, repo, loop } of read.loops ?? []) if (repo === undefined) loops.set(pr, countedLoop(loops.get(pr), loop) ?? loop);
    }
  }
  return loops;
}

/**
 * Puts `loop` into the ledger of `ticket` as the loop of pull request `pr`, or takes its line out without one, and commits the ledger alone. This checkout has to be on `branch`, the pull request's. Returns what
 * was done, or `why` nothing could be.
 */
export function keepLoop(at: { root: string; snapshot: RepoSnapshot }, ticket: string, branch: string, pr: number, loop: PrLoop | undefined): { wrote: 'committed' | 'uncommitted' | 'nothing' } | { why: string } {
  const { root, snapshot } = at;
  if (currentBranch(root) !== branch) return { why: `this checkout is not on ${shown(branch)}, the branch of the pull request` };
  if (ignoredBy(root, ledgerOf(ticket)) !== undefined) return { why: 'git ignores accord/' };
  if (doneOnDefaultBranch(root, ticket)) return { why: `${ticket} is done on the default branch` };
  try {
    const result = writeLedger(
      root,
      ticket,
      (text) => {
        const next = heldSection(text, { loop: { pr, loop } });
        if (next === undefined || loop === undefined) return next;
        // a fence another writer left open would swallow the line
        if (!sameRounds(heldFromLedger(next).loops?.find(ofPull(pr, undefined))?.loop, loop)) throw new Error('the line would not read back');
        return next;
      },
      renderSubject(snapshot.config, 'slice_pr', ticket, 'bot review rounds'),
    );
    return { wrote: result === 'committed' ? 'committed' : result === 'written' ? 'uncommitted' : 'nothing' };
  } catch (err) {
    return { why: shown(ghFirstLine(err)) };
  }
}

/**
 * The drafts the ledger of `ticket` holds for pull request `pr`, of `repo` when it is one of another repository, on each of `branches`, and the keys of the items it holds as rejected: as this checkout has it where
 * it is on that branch, and as origin had it at the last fetch, as `ledgersOf` reads it.
 */
export function ledgerHeld(root: string, ticket: string, branches: readonly string[], pr: number, repo?: string): { drafts: LedgerFound[]; dismissed: string[]; unread: number } {
  const drafts: LedgerFound[] = [];
  const dismissed = new Set<string>();
  let unread = 0;
  for (const branch of new Set(branches)) {
    const taken = new Set<string>();
    for (const { read, here } of ledgersOf(root, ticket, branch)) {
      unread = Math.max(unread, read.unread);
      for (const key of dismissedIn(read, pr, repo)) dismissed.add(key);
      for (const draft of read.drafts.filter(ofPull(pr, repo))) {
        const mark = draftMark(draft);
        if (!taken.has(mark)) drafts.push({ ...draft, branch, here });
        taken.add(mark);
      }
    }
  }
  return { drafts, dismissed: [...dismissed], unread };
}

/** A draft that waits for the yes: `local` says the record of this machine holds it, `ledger` where a ledger does. */
export interface WaitingDraft extends HeldReply {
  local: boolean;
  closed?: boolean;
  ledger: { branch: string; here: boolean }[];
}

/**
 * The drafts of both places, oldest first, the same one counted once. A draft that a later one answers as well is left out, wherever each stands, since the later text took its place; at the same time the one of
 * this machine counts.
 */
export function mergeDrafts(local: readonly HeldReply[], ledger: readonly LedgerFound[]): WaitingDraft[] {
  const out: WaitingDraft[] = local.map((draft) => ({ ...draft, local: true, ledger: [] }));
  const marks = new Map(out.map((draft) => [draftMark(draft), draft]));
  for (const { branch, here, ...draft } of ledger) {
    const mark = draftMark(draft);
    const same = marks.get(mark);
    if (same !== undefined) same.ledger.push({ branch, here });
    else {
      const added: WaitingDraft = { ...draft, local: false, ledger: [{ branch, here }] };
      marks.set(mark, added);
      out.push(added);
    }
  }
  const replaced = (draft: WaitingDraft): boolean =>
    out.some((later) => later !== draft && (later.at > draft.at || (later.at === draft.at && later.local && !draft.local)) && answeredBy(later)(draft));
  return out.filter((draft) => !replaced(draft)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** The held replies of the ledgers of this checkout and of origin's `branch`, whatever their tickets. Only the ledgers that hold the section are read. */
function heldLedgers(root: string, branch: string): HeldLedger[] {
  const ref = originRef(branch);
  const ledgers: HeldLedger[] = [];
  for (const tree of [undefined, ...(ref === undefined ? [] : [ref])]) {
    try {
      // git answers 1 where no ledger holds the section
      const where = tree === undefined ? ['--untracked'] : [tree];
      const names = git(root, ['grep', '-l', '-z', '-i', '-F', '-e', '## held replies', ...where, '--', ':(glob)accord/tickets/*/ledger.md']).split('\0').filter((name) => name !== '');
      if (names.length === 0) continue;
      const texts = tree === undefined ? names.map((name) => textAt(join(root, name))) : catBatch(root, names, 'the ledgers of ' + branch);
      for (const text of texts) ledgers.push(...(text === undefined ? [] : [heldFromLedger(text)]));
    } catch {
      // no ledger holds one
    }
  }
  return ledgers;
}

/** The keys the ledgers of this checkout and of origin's `branches` hold as rejected for pull request `pr`, of `repo` when it is one of another repository. */
export function ledgerDismissed(root: string, branches: readonly string[], pr: number, repo: string | undefined): string[] {
  return [...new Set([...new Set(branches)].flatMap((branch) => heldLedgers(root, branch).flatMap((ledger) => dismissedIn(ledger, pr, repo))))];
}

/**
 * The logins a reply was posted under, for the reads of a session without GraphQL: those of this machine's record, and those the ledgers name for a clone that has no record. Any trouble gives none: a comment is
 * then taken for another account's, which hides nothing.
 */
export function selvesOf(root: string, branch: string): readonly string[] {
  let local: readonly string[] = [];
  try {
    local = readWork(root).work.selves ?? [];
  } catch {
    // the ledgers are still read
  }
  return [...new Set([...local, ...heldLedgers(root, branch).flatMap((ledger) => ledger.logins)])];
}

/**
 * The held drafts and the keys of the dismissed items, by the record's key of the pull request in lower case, for the lines that name what waits. A record that cannot be read whole is moved aside here too, so that
 * it is found, and what could be read of it still counts. Any trouble gives none of either: an item is then named as unhandled, which hides nothing and stops no session.
 */
export function heldOf(root: string): ReadonlyMap<string, { held: HeldReply[]; dismissed: readonly string[] }> {
  try {
    const { work, whole } = readWork(root);
    if (!whole) {
      try {
        updateWork(root, (w) => w);
      } catch {
        // another command holds the lock, and the next one that writes the record moves it aside
      }
    }
    return new Map(Object.entries(work.pulls).map(([pull, { held, dismissed = [] }]) => [pull.toLowerCase(), { held, dismissed }]));
  } catch {
    return new Map();
  }
}

export interface SendLock {
  /** Before the next reply of a long run, so that its lock does not age out while it is alive. */
  renew(): void;
  release(): void;
}

/** The right to send replies on pull request `pr`, or undefined while another run that is alive has it. The lock of a run that was killed is taken over, since its process is gone. */
export function takeSendLock(root: string, pr: number): SendLock | undefined {
  const dir = folderOf(root);
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/pr-send-${pr}.lock`;
  const taken = takeLock(file, SEND_STALE_MS);
  if (!('release' in taken)) return undefined;
  return {
    renew: () => {
      const now = new Date();
      utimesSync(file, now, now);
    },
    release: taken.release,
  };
}

/** Reads the record, applies `change` and writes the result, all under the holds lock, so two commands never lose each other's drafts. `aside` names the file an unreadable record was moved to, and the new record says that one was lost. */
export function updateWork(root: string, change: (work: PrWork) => PrWork): { aside?: string } {
  return withHoldsLock(
    folderOf(root),
    (dir) => {
      mkdirSync(dir, { recursive: true });
      const file = `${dir}/${FILE}`;
      const read = readFile(file);
      let aside: string | undefined;
      if (!read.whole) {
        aside = `${file}.unread-${Date.now()}-${process.pid}`;
        replace(file, aside);
        read.work.lost = true;
      }
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        writeFileSync(tmp, formatWork(change(read.work)));
        replace(tmp, file);
      } finally {
        rmSync(tmp, { force: true });
      }
      return aside === undefined ? {} : { aside };
    },
    (message) => new UsageError(message),
  );
}
