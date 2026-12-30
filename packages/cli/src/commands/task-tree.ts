// ST-LN-92 D-03, D-16: `accord worktree task open|merge|clean <id> <n>`: each task of a wave in its own worktree `<main>-<id lower-cased>+t<n>` on branch
// `accord-task/<id>/<n>`, cut from the ticket branch's HEAD; brought into the ticket branch linearly (rebase in the task worktree, then a fast-forward of the
// ticket branch: the D-03 integration Ruling, so no merge commit enters the ticket history); removed only once the ticket branch holds its commits, never with a
// forced remove (`sensitive.data-deletion`). Every command runs in the ticket's own checkout, where task-done and the ledger live. Names reach git only from the
// loader's ticket key and the validated task number, as literal argument arrays.
import { existsSync } from 'node:fs';
import { claimPinBefore, firstMainSlice, matches, PLAN_WAVES_FROM, planFile, sliceInWork, stageOff, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { currentBranch, UsageError } from '../load/fs.js';
import { resolveRepo, samePath } from '../load/repos.js';
import { scriptRefusal } from '../load/script-trust.js';
import { sliceHomeOf } from '../load/slice-size.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';
import { refuseLaneR, requireTicket, taskNumber } from './lane-args.js';
import { disposableNames, disposableOf, isGone, norm, sweepForgotten, sweepRemoved } from './leftover.js';
import { branchOf, git, gitOk, ID, listWorktrees, prepare, readRecorded, rebaseBranch, setupMarker, siblingOf, worktrees } from './worktree.js';
import type { PrunableEntry } from './worktree.js';

/**
 * The task's worktree folder: the ticket's sibling folder name with `+t<n>`. Review round 2 finding 3: `+` is outside the ticket id characters, so no ticket's own
 * folder (`<main>-<id>`) ever has this name; ticket `<id>-T<n>`'s folder is `<main>-<id>-t<n>`. A folder is still taken for the task's only by its branch (`atTask`).
 */
export const taskPath = (mainPath: string, id: string, n: number): string => siblingOf(mainPath, id) + '+t' + n;

/** The task's branch: a prefix no `branch:` template produces, so the session guard never takes it for a ticket (Pitfall 11). */
export const taskBranch = (id: string, n: number): string => `accord-task/${id}/${n}`;

const slash = (p: string): string => p.replace(/\\/g, '/');

/** The last non-blank line of an error, the one git's own reason is on. */
const reasonOf = (e: unknown): string =>
  String(e instanceof Error ? e.message : e)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .pop() ?? 'unknown error';

/**
 * The live worktree at task n's folder: the task's own (`other` undefined), or in another state, with `other` naming it for merge and clean to refuse on and `state`
 * the short form `accord waves` prints (`<branch>`, `detached <sha12>`, `unreadable: <reason>`).
 */
interface AtTask {
  w: PrunableEntry;
  other?: string;
  state?: string;
}

/**
 * Review round 1 findings 2, 4 and 9: the worktree at task n's folder is the task's only on `accord-task/<id>/<n>`, or detached while a rebase OF that branch is stopped
 * there (`rebaseBranch`, the one reader of a stopped rebase). Any other state (another branch the executor switched to, a ticket branch, a detached HEAD whose commits may
 * be on no branch) comes back with `other`. Round 2 finding 9: a folder git cannot read is such a state too, never a crash. Undefined when no live worktree is there. The
 * list is `listWorktrees` (no `-z`, which needs git 2.36: round 1 findings 1 and 10).
 */
function atTask(list: PrunableEntry[], id: string, n: number): AtTask | undefined {
  if (list.length === 0) return undefined;
  const want = norm(taskPath(list[0].path, id, n));
  const w = list.find((x) => norm(x.path) === want);
  if (w === undefined || w.prunable !== undefined) return undefined;
  const branch = taskBranch(id, n);
  if (w.branch === branch) return { w };
  if (w.branch !== undefined) return { w, state: w.branch, other: `${slash(w.path)} is a worktree of ${w.branch}, not of ${branch}` };
  let of: string | undefined;
  try {
    of = rebaseBranch(w.path);
  } catch (e) {
    const why = reasonOf(e);
    return { w, state: 'unreadable: ' + why, other: `${slash(w.path)} cannot be read by git (${why}), so it is not taken for ${branch}` };
  }
  if (of === branch) return { w };
  const stopped = of === undefined ? '' : ` (a rebase of ${of} is stopped there)`;
  return { w, state: 'detached ' + w.head.slice(0, 12), other: `${slash(w.path)} holds a detached HEAD${stopped}, not ${branch}: its commits may be on no branch` };
}


/**
 * Every live worktree at a task folder of `id`, by task number, from one listing (`accord waves`): its path, and `state` when it is not the task's own (round 2 finding 2:
 * a folder holding work off its task branch is named, never dropped).
 */
export function taskWorktrees(root: string, id: string): Map<number, { path: string; state?: string }> {
  const list = listWorktrees(root);
  const found = new Map<number, { path: string; state?: string }>();
  if (list.length === 0) return found;
  const prefix = norm(siblingOf(list[0].path, id) + '+t');
  for (const w of list) {
    const rest = norm(w.path).startsWith(prefix) ? norm(w.path).slice(prefix.length) : '';
    if (!/^[1-9][0-9]*$/.test(rest)) continue;
    const n = Number(rest);
    const at = atTask(list, id, n);
    if (at !== undefined && at.w === w) found.set(n, { path: slash(w.path), ...(at.state === undefined ? {} : { state: at.state }) });
  }
  return found;
}

/**
 * The folder an executor of task `n` works in, which `accord brief` names and under which its report lies: the task worktree while it exists, else `root`.
 * Undefined for a ticket claimed before 0.6.0, which is built one task at a time as before and whose brief names no Work dir (D-16 cut-off Ruling).
 * `claimed` is the snapshot with the claim read (`withClaimPins`), so brief and task-done decide on the read they already made; a failed read gives the folder.
 */
export function workRootOf(root: string, claimed: RepoSnapshot, id: string, n: number, what: string): string | undefined {
  if (claimPinBefore(claimed, id, PLAN_WAVES_FROM)) return undefined;
  const list = listWorktrees(root);
  const at = atTask(list, id, n);
  // round 3 finding 4: a task folder off its task branch holds the task's work, so the ticket checkout is never taken for it (exit 2, as a wrong checkout)
  if (at?.other !== undefined) throw new UsageError(`${what} reads task ${n}'s worktree, and ${at.other} - put it back on its task branch, or tell the owner; nothing was changed`);
  return at === undefined ? slash(root) : slash(at.w.path);
}

/**
 * Phase 08.9.3 D-04, D-05, D-10: the folder an executor of task `n` works in when the task is built in ANOTHER repository (`repo:` of its task line): that repository's worktree recorded for the ticket, which must be a worktree of the clone
 * `resolveRepo` verified (stored path only: the worktree was recorded from it) and on the slice branch of the slice that holds the task. Undefined for a task of this repository, whose folder is `workRootOf`'s. Every other state is a UsageError
 * naming `accord worktree slice <id> <k>` that opens it, before `accord brief` or `accord task-done` writes anything; no git write is made here, and the other repository's own accord folder is never read (D-03, T-08.9.3-21).
 */
export function repoWorkRoot(root: string, snapshot: RepoSnapshot, id: string, n: number, what = `accord brief ${id} ${n}`): string | undefined {
  const plan = workOf(snapshot, id)?.plan;
  const repo = plan?.tasks.find((t) => t.n === n)?.repo;
  if (plan === undefined || repo === undefined) return undefined;
  const held = plan.slices?.find((s) => s.tasks.includes(n));
  if (held === undefined) throw new UsageError(`${what}: task ${n} is built in repository ${repo}, but no ## Slice of ${planFile(id)} holds it, so no worktree of ${repo} is meant for it; nothing was changed`);
  const home = sliceHomeOf(snapshot, id, held.n);
  const open = `accord worktree slice ${id} ${held.n}`;
  if (home === undefined || home.repo !== repo) throw new UsageError(`${what}: slice ${held.n} of ${planFile(id)} is not built in repository ${repo}, where task ${n} is; fix the plan; nothing was changed`);
  const recorded = readRecorded(root).find((e) => e.id === id && e.repo === repo);
  if (recorded === undefined) throw new UsageError(`${what}: no worktree of ${repo} is recorded for ${id} - open it with ${open}; nothing was changed`);
  const resolved = resolveRepo(root, snapshot.config, repo, { scan: false });
  if ('refused' in resolved) throw new UsageError(`${what}: ${resolved.refused}; nothing was changed`);
  const entry = listWorktrees(resolved.path).find((w) => samePath(w.path, recorded.path));
  if (entry === undefined || entry.prunable !== undefined) {
    throw new UsageError(`${what}: ${recorded.path} is no worktree of the ${repo} clone at ${resolved.path} any more - open it with ${open}; nothing was changed`);
  }
  if (entry.branch !== home.branch) {
    throw new UsageError(`${what}: ${slash(entry.path)} is on ${entry.branch ?? 'a detached HEAD'}, not on ${home.branch}, the slice that holds task ${n} - open it with ${open}; nothing was changed`);
  }
  return slash(entry.path);
}

/**
 * Issue #455: the ticket's own checkout is on its claim branch or on one of its slice branches `slice/<id>/<n>` (slices.md: slice 1 is built on the claim branch, slice n on `slice/<id>/<n>`, which
 * `accord worktree slice` switches the checkout to). A slice branch of another ticket is not this ticket's checkout.
 */
const ownCheckout = (branch: string | undefined, id: string, ticketBranch: string): branch is string =>
  branch !== undefined && (branch === ticketBranch || sliceOfBranch(branch)?.id === id);

/**
 * PR #460 review: in a sliced plan, the slice of this repository that holds task `n` and the branch it is built on (`sliceHomeOf`: the claim branch for the first slice, `slice/<id>/<k>` after). Undefined for an
 * unsliced plan, a task no slice holds, and a slice of another repository (its tasks are refused or routed before this is asked).
 */
function taskSlice(snapshot: RepoSnapshot, id: string, n: number, ticketBranch: string): { n: number; branch: string } | undefined {
  const held = workOf(snapshot, id)?.plan?.slices?.find((s) => s.tasks.includes(n));
  if (held === undefined || held.repo !== undefined) return undefined;
  const home = sliceHomeOf(snapshot, id, held.n, ticketBranch);
  return home === undefined || home.repo !== undefined ? undefined : { n: held.n, branch: home.branch };
}

/**
 * PR #460 review: a task of a sliced plan is built, briefed and merged only on its own slice's branch, so slice 1's pull request never carries a task of slice 2 and the reverse; the refusal names the slice and how
 * to switch to it. undefined when the checkout's branch `here` is that slice's, or the plan gives the task no slice of this repository.
 */
function wrongSlice(what: string, snapshot: RepoSnapshot, id: string, n: number, here: string, ticketBranch: string, nothing: string): string | undefined {
  const own = taskSlice(snapshot, id, n, ticketBranch);
  if (own === undefined || own.branch === here) return undefined;
  return `${what}: task ${n} is in slice ${own.n} of ${id}, built on ${own.branch}, and this checkout is on ${here} - switch to it with accord worktree slice ${id} ${own.n}; ${nothing}`;
}

/**
 * A plan with a slice in another repository: the claim branch holds this repository's first slice while an earlier slice built elsewhere may be unfinished, so the branch does not say which slice is in work. The slice in
 * work is `sliceInWork`'s (the ticks of `verified:` say which slices are finished, as `accord anchor` reads them). When a slice built in another repository is in work, a task of this repository's slice `n` is refused,
 * naming that slice and how to build it; with no such slice in work the branch comparison (`wrongSlice`) decides, as in a plan with no slice elsewhere. Undefined for a plan with no slice in another repository, for a task no
 * slice of this repository holds, and when this slice is the one in work.
 */
function slicePrecedes(snapshot: RepoSnapshot, id: string, n: number, here: string, nothing: string): string | undefined {
  const slices = workOf(snapshot, id)?.plan?.slices ?? [];
  if (!slices.some((s) => typeof s.repo === 'string')) return undefined;
  const held = slices.find((s) => s.tasks.includes(n));
  const own = sliceOfBranch(here)?.n ?? firstMainSlice(slices);
  if (held === undefined || held.repo !== undefined || own === undefined) return undefined;
  const inWork = sliceInWork(slices, own, snapshot.tickets[id]?.frontmatter?.verified ?? []);
  if (inWork === own) return undefined;
  const elsewhere = slices.find((s) => s.n === inWork)?.repo;
  return `accord worktree task open: task ${n} is in slice ${held.n} of ${id}, and the slice in work is slice ${inWork}${elsewhere === undefined ? '' : ` (repository ${elsewhere})`} - build it first: accord worktree slice ${id} ${inWork}; ${nothing}`;
}

/**
 * The refusal of a command run outside the ticket's own checkout, naming the checkout that holds the branch of task `n`'s own slice (PR #460 review), else the ticket branch, else one of its slice branches, or how
 * to open one.
 */
function wrongCheckout(what: string, id: string, ticketBranch: string, list: PrunableEntry[], task?: { snapshot: RepoSnapshot; n: number }): string {
  const live = list.filter((w) => w.prunable === undefined);
  const home = task === undefined ? undefined : taskSlice(task.snapshot, id, task.n, ticketBranch)?.branch;
  const holder =
    (home === undefined ? undefined : live.find((w) => w.branch === home)) ?? live.find((w) => w.branch === ticketBranch) ?? live.find((w) => ownCheckout(w.branch, id, ticketBranch));
  return holder === undefined
    ? `${what} runs in ${id}'s own checkout, on ${ticketBranch}, and no worktree holds that branch - open it with accord worktree open ${id}; nothing was changed`
    : `${what} runs in ${id}'s own checkout: run it in ${slash(holder.path)}; nothing was changed`;
}

/**
 * Review round 1 finding 8: `workRootOf` for `accord brief`, which never names a folder that is not a checkout of the ticket branch, of one of its slice branches (#455) or of task n's own branch. When the
 * folder would be `root` (no task worktree) and `root` is on neither, a UsageError names the ticket's checkout, as the task commands' refusal does, before the brief writes
 * anything. A ticket whose branch exists neither locally nor on origin (never claimed) has no branch to compare with and passes. Undefined for a ticket claimed before 0.6.0, unchecked.
 */
export function briefWorkRoot(root: string, claimed: RepoSnapshot, id: string, n: number): string | undefined {
  const dir = workRootOf(root, claimed, id, n, `accord brief ${id} ${n}`);
  if (dir === undefined || norm(dir) !== norm(slash(root))) return dir;
  const ticketBranch = branchOf(claimed, id);
  const here = currentBranch(root);
  if (here === taskBranch(id, n)) return dir;
  if (ownCheckout(here, id, ticketBranch)) {
    const other = wrongSlice(`accord brief ${id} ${n}`, claimed, id, n, here, ticketBranch, 'nothing was changed');
    if (other !== undefined) throw new UsageError(other);
    return dir;
  }
  const list = listWorktrees(root);
  // round 2 finding 7: a ticket branch that only origin holds exists too (the claim pushed it; the local branch or worktree was removed)
  const exists = list.some((w) => w.branch === ticketBranch) || ['refs/heads/', 'refs/remotes/origin/'].some((p) => gitOk(root, ['rev-parse', '--verify', '-q', p + ticketBranch]));
  if (!exists) return dir;
  throw new UsageError(wrongCheckout(`accord brief ${id} ${n}`, id, ticketBranch, list, { snapshot: claimed, n }));
}

/**
 * Phase 8.5 D-02: the folder a fix executor works in when `accord brief <id> --fix` names no task: the ticket's own checkout, as a fix is committed on the ticket branch. `root` when it is on that
 * branch, or when the ticket's branch exists nowhere (never claimed, as `briefWorkRoot` passes it); a checkout on another branch is the refusal every task command makes, naming the one to run it in.
 */
export function fixWorkRoot(root: string, claimed: RepoSnapshot, id: string): string {
  const ticketBranch = branchOf(claimed, id);
  if (ownCheckout(currentBranch(root), id, ticketBranch)) return slash(root);
  const list = listWorktrees(root);
  const exists = list.some((w) => w.branch === ticketBranch) || ['refs/heads/', 'refs/remotes/origin/'].some((p) => gitOk(root, ['rev-parse', '--verify', '-q', p + ticketBranch]));
  if (!exists) return slash(root);
  throw new UsageError(wrongCheckout(`accord brief ${id} --fix`, id, ticketBranch, list));
}

const NOTHING_DONE = { open: 'nothing was created', merge: 'nothing was merged', clean: 'nothing was removed' } as const;

/**
 * Phase 08.9.3 D-04, D-10: a task built in ANOTHER repository has no task worktree: that repository's one worktree for the ticket is its folder, and its tasks are built there one at a time. The task commands refuse such a task (exit 2) before any git read or write,
 * naming that worktree when it is recorded.
 */
function refuseOtherRepoTask(ctx: CommandContext, id: string, n: number, verb: 'open' | 'merge' | 'clean'): void {
  const repo = workOf(ctx.snapshot, id)?.plan?.tasks.find((t) => t.n === n)?.repo;
  if (repo === undefined) return;
  const recorded = readRecorded(ctx.root).find((e) => e.id === id && e.repo === repo);
  const where = recorded === undefined ? `worktree (not open yet: accord worktree slice ${id} <k> opens it)` : `worktree ${slash(recorded.path)}`;
  throw new UsageError(`task ${n} is in repository ${repo}: it is built in ${repo}' ${where}, one task at a time; ${NOTHING_DONE[verb]}`);
}

/**
 * The checks every task command makes: the id and task number, and that it runs in the ticket's own checkout (exit 2 naming the one to run it in). `home` is the branch that checkout is on, the claim branch or the
 * ticket's slice branch (#455): a task worktree is cut from it and merged back into it, so a task of slice n never lands on slice 1's pull request.
 */
function inTicketCheckout(ctx: CommandContext, id: string, task: string, verb: 'open' | 'merge' | 'clean'): { n: number; home: string; list: PrunableEntry[] } {
  const n = taskNumber(task);
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireTicket(ctx.snapshot, id);
  refuseOtherRepoTask(ctx, id, n, verb);
  const ticketBranch = branchOf(ctx.snapshot, id);
  const list = listWorktrees(ctx.root);
  const here = currentBranch(ctx.root);
  if (!ownCheckout(here, id, ticketBranch)) throw new UsageError(wrongCheckout(`accord worktree task ${verb}`, id, ticketBranch, list, { snapshot: ctx.snapshot, n }));
  // only an open can start work on a slice that comes after an unfinished one; merge and clean act on a task already begun
  const earlier = verb === 'open' ? slicePrecedes(ctx.snapshot, id, n, here, NOTHING_DONE[verb]) : undefined;
  if (earlier !== undefined) throw new UsageError(earlier);
  const other = wrongSlice(`accord worktree task ${verb}`, ctx.snapshot, id, n, here, ticketBranch, NOTHING_DONE[verb]);
  if (other !== undefined) throw new UsageError(other);
  return { n, home: here, list };
}

/** Tracked files changed in `dir` (untracked files are git's own concern: a rebase and a removal refuse to lose them). */
const dirty = (dir: string): boolean => git(dir, ['status', '--porcelain', '--untracked-files=no']).trim() !== '';

/** The paths a stopped rebase left unmerged in `dir`, NUL-separated so any path reads back whole. */
const unmerged = (dir: string): string[] => git(dir, ['diff', '--name-only', '--diff-filter=U', '-z']).split('\0').filter((p) => p !== '');

/**
 * `conflict: task <n> in <folder>`, then each path as `generated:` when an entry of the config's `generated:` list matches it, else `hand-written:`; exit 1.
 * The CLI runs no regenerate command: the build skill runs it, or a fresh executor resolves the conflict, then merge runs again. When every conflicted path is
 * generated it prints `regenerate: <command>` (the only command the skill runs) only when `accord trust` allowed exactly that command text, else
 * `regenerate refused:` with how to allow it, and the skill resolves as with no command set. A change to the script the command runs, in the ticket or in a task
 * commit, is not checked: an allow binds the command text, which is the accepted gap the design record states. The allow is read in the ticket checkout
 * (`ctx.root`), where the owner gave it, not in the task folder mid-rebase; the skill runs the command in the task folder. The schema keeps the command on one
 * line with no control character, so it is printed as written.
 */
function conflict(ctx: CommandContext, n: number, path: string, paths: string[]): number {
  const generated = ctx.snapshot.config?.generated ?? [];
  const isGenerated = paths.map((p) => generated.some((e) => matches(e, p)));
  const lines = paths.map((p, i) => (isGenerated[i] ? 'generated: ' : 'hand-written: ') + p);
  const regenerate = ctx.snapshot.config?.build?.regenerate;
  if (regenerate !== undefined && isGenerated.every(Boolean)) {
    const refusal = scriptRefusal(ctx.root, 'build.regenerate', regenerate);
    lines.push(refusal === undefined ? 'regenerate: ' + regenerate : 'regenerate refused: ' + refusal);
  }
  ctx.stdout.write(`conflict: task ${n} in ${path}\n` + lines.map((l) => l + '\n').join(''));
  return 1;
}

function printOpen(ctx: CommandContext, path: string, branch: string): number {
  ctx.stdout.write(`path: ${path.replace(/\\/g, '/')}\nbranch: ${branch}\n`);
  return 0;
}

/** `accord worktree task open <id> <n>`: the task's worktree from the ticket branch's HEAD, set up with the repository's `setup` list (`dist` per worktree, obstacle 3). */
export function taskOpen(ctx: CommandContext, id: string, task: string): number {
  const { n, list } = inTicketCheckout(ctx, id, task, 'open');
  // D-16: before any git write. A failed claim read is false here, so the task worktree is opened (fail closed).
  if (claimPinBefore(withClaimPins(ctx.root, ctx.snapshot, id), id, PLAN_WAVES_FROM)) {
    throw new UsageError(`${id} was claimed before 0.6.0, so it is built one task at a time in its own worktree, as before: run accord brief ${id} ${n} there; nothing was created`);
  }
  refuseNoTask(ctx, id, n);
  const path = taskPath(list[0].path, id, n);
  const branch = taskBranch(id, n);
  const found = atTask(list, id, n);
  if (found !== undefined) {
    if (found.other !== undefined) throw new UsageError(`${found.other} - nothing was created`);
    if (!existsSync(setupMarker(found.w.path))) prepare(found.w.path, ctx.root);
    return printOpen(ctx, found.w.path, branch);
  }
  if (list.some((w) => norm(w.path) === norm(path))) {
    throw new UsageError(`git still registers a worktree at ${path}, whose folder is missing - put that folder back, then try again; nothing was created`);
  }
  const holder = list.find((w) => w.branch === branch);
  if (holder !== undefined) throw new UsageError(`${branch} is checked out in ${holder.path.replace(/\\/g, '/')}, not in ${path} - nothing was created`);
  if (existsSync(path)) throw new UsageError(`${path} already exists and is not a worktree of ${branch} - move it away, then try again; nothing was created`);
  if (gitOk(ctx.root, ['rev-parse', '--verify', '-q', 'refs/heads/' + branch])) {
    throw new UsageError(`the branch ${branch} already exists with no worktree - keep its commits (git branch -m), then try again; nothing was created`);
  }
  git(ctx.root, ['worktree', 'add', '-q', '-b', branch, path, 'HEAD']);
  prepare(path, ctx.root);
  return printOpen(ctx, path, branch);
}

/**
 * A task worktree is made for a task only, refused before any git write: lanes R and S have no task to build in one, with the plan stage off the ticket is task 1, and
 * any other number would leave a folder that no other command uses. With no plan to read the call is let through, since a refusal would rest on a missing file.
 */
function refuseNoTask(ctx: CommandContext, id: string, n: number): void {
  const ticket = requireTicket(ctx.snapshot, id);
  const lane = ticket.frontmatter?.lane;
  refuseLaneR(ticket, id, 'task worktrees');
  if (lane === 'S') throw new UsageError('lane S has no task worktrees: a lane S ticket is built in its own worktree; nothing was created');
  if (stageOff(ctx.snapshot, id, 'plan')) {
    if (n !== 1) throw new UsageError(`the plan stage is off for lane ${lane} (strictness.stages.${lane}.plan): the whole ticket is task 1, there is no task ${n}; nothing was created`);
    return;
  }
  const tasks = workOf(ctx.snapshot, id)?.plan?.tasks;
  if (tasks === undefined || tasks.some((t) => t.n === n)) return;
  const held = tasks.length === 0 ? 'no task' : 'task ' + tasks.map((t) => t.n).join(', ');
  throw new UsageError(`task ${n} is no task of ${planFile(id)}, which holds ${held}; nothing was created`);
}

/**
 * `accord worktree task merge <id> <n>`: rebase the task branch onto the ticket branch in the task worktree, then fast-forward the ticket branch to it. No order is
 * enforced between the tasks of a wave (the permission-fallback Ruling): a task stopped after committing is merged after the ones recorded.
 */
export function taskMerge(ctx: CommandContext, id: string, task: string): number {
  const { n, home, list } = inTicketCheckout(ctx, id, task, 'merge');
  const found = atTask(list, id, n);
  if (found === undefined) throw new UsageError(`task ${n} of ${id} has no worktree - open it with accord worktree task open ${id} ${n}; nothing was merged`);
  // findings 2, 4, 9: a fast-forward to the task branch would leave the folder's own commits out and still say merged
  if (found.other !== undefined) {
    ctx.stdout.write(`not merged: task ${n} of ${id}: ${found.other} - nothing was merged\n`);
    return 1;
  }
  const path = slash(found.w.path);
  if (dirty(ctx.root)) throw new UsageError(`${ctx.root.replace(/\\/g, '/')} has uncommitted changes to tracked files - commit them first; nothing was merged`);
  // atTask takes a detached task folder only while a rebase of the task branch is stopped there
  const stopped = found.w.branch === undefined;
  if (!stopped && dirty(path)) throw new UsageError(`task ${n}'s worktree ${path} has uncommitted changes to tracked files - commit them there first; nothing was merged`);
  const open = stopped ? unmerged(path) : [];
  if (open.length > 0) return conflict(ctx, n, path, open);
  /** Runs one rebase step in the task worktree: undefined when it finished, the exit code of the conflict lines when it stopped. */
  const step = (args: string[]): number | undefined => {
    try {
      git(path, args);
      return undefined;
    } catch (err) {
      // D-06: a conflict leaves the rebase stopped where it stands, for the build skill to regenerate or resolve; any other failure is git's own message
      // round 3 finding 5: a failure reading the stopped rebase never hides git's own rebase error
      let paths: string[];
      try {
        paths = rebaseBranch(path) === taskBranch(id, n) ? unmerged(path) : [];
      } catch {
        throw err;
      }
      if (paths.length === 0) throw err;
      return conflict(ctx, n, path, paths);
    }
  };
  // a stopped rebase whose paths are resolved and added continues; core.editor=true keeps each message as it is, with no editor (RESEARCH A4)
  let code = step(stopped ? ['-c', 'core.editor=true', 'rebase', '--continue'] : ['rebase', home]);
  if (code !== undefined) return code;
  // the ticket branch moved on while the rebase waited (another task merged): rebase onto its tip again, so the fast-forward below can be made
  if (stopped && !gitOk(ctx.root, ['merge-base', '--is-ancestor', 'HEAD', taskBranch(id, n)])) {
    code = step(['rebase', home]);
    if (code !== undefined) return code;
  }
  git(ctx.root, ['merge', '--ff-only', '-q', taskBranch(id, n)]);
  ctx.stdout.write(`merged: task ${n} at ${git(ctx.root, ['rev-parse', 'HEAD']).trim().slice(0, 12)}\n`);
  return 0;
}

/**
 * `accord worktree task clean <id> <n>`: remove the task worktree (`git worktree remove`, never forced, so git refuses a folder with uncommitted work) and delete its
 * branch at the tip checked here, only when the ticket branch holds that tip; otherwise exit 1 and nothing is removed (data loss).
 * git can drop a worktree and still leave files or links behind, so what is left is swept of the disposable names, as `accord worktree clean` sweeps. That needs something to
 * show the folder was the task's: git listed it as the task's worktree, or the task branch exists. Without either, the folder may be anyone's, and one file anywhere in it
 * keeps all of it, as `accord worktree clean` keeps a folder git no longer lists. `removed:` is printed only for a folder that is gone; while anything stays, the line says
 * `kept`, the branch stays too, and a later run finds the folder at the task's path.
 */
export function taskClean(ctx: CommandContext, id: string, task: string): number {
  const { n, list } = inTicketCheckout(ctx, id, task, 'clean');
  const refuse = (why: string): number => {
    ctx.stdout.write(`kept task ${n} of ${id}: ${why}\n`);
    return 1;
  };
  const found = atTask(list, id, n);
  // findings 4 and 9: the folder holds another branch or a detached HEAD; deleting the task branch beside it would print removed: while the folder and its work stay
  if (found?.other !== undefined) return refuse(`${found.other} - nothing was removed`);
  const w = found?.w;
  const branch = taskBranch(id, n);
  let tip: string | undefined;
  try {
    tip = git(ctx.root, ['rev-parse', '--verify', '-q', 'refs/heads/' + branch]).trim();
  } catch {
    tip = undefined;
  }
  const path = taskPath(list[0].path, id, n);
  if (w === undefined && tip === undefined && isGone(path)) {
    ctx.stdout.write(`removed: nothing for task ${n}\n`);
    return 0;
  }
  let live = list;
  // round 3 finding 2: the task folder deleted by hand (git lists it as prunable) is pruned, as `accord worktree clean` prunes (each pruned record printed, and
  // nothing pruned while a missing folder holds a detached HEAD on no branch); the branch then goes only when the ticket branch holds its tip, as below
  if (w === undefined && list.some((x) => norm(x.path) === norm(path) && x.prunable !== undefined)) {
    live = worktrees(ctx.root, ctx.stdout);
    if (live.some((x) => norm(x.path) === norm(path))) {
      return refuse(`git still registers ${slash(path)}, whose folder is missing, and no prune runs while a missing folder holds a detached HEAD on no branch or a bisect - nothing was removed`);
    }
  }
  // round 2 finding 4: the task branch checked out in a folder other than the task's (as taskOpen refuses it); its work there is not the ticket branch's to drop
  const holder = w === undefined ? live.find((x) => x.branch === branch && x.prunable === undefined) : undefined;
  if (holder !== undefined) return refuse(`${branch} is checked out in ${slash(holder.path)}, not in its task folder - nothing was removed`);
  if (w !== undefined && w.branch === undefined) return refuse(`a rebase is stopped in ${slash(w.path)}: finish it with accord worktree task merge ${id} ${n} first`);
  for (const sha of [tip, w?.head]) {
    if (sha === undefined || sha === '') continue;
    if (!gitOk(ctx.root, ['merge-base', '--is-ancestor', sha, 'HEAD'])) return refuse(`task ${n}'s branch holds commits the ticket branch lacks: run accord worktree task merge ${id} ${n} first`);
  }
  if (w !== undefined) {
    try {
      git(ctx.root, ['worktree', 'remove', w.path]);
    } catch (e) {
      // git can fail and still have dropped the worktree: only one it still lists is kept as it is; the sweep below judges the rest
      if (listWorktrees(ctx.root).some((x) => norm(x.path) === norm(w.path))) {
        return refuse(`git worktree remove failed: ${String((e as Error).message).split('\n')[1] || 'git gave no reason'}`);
      }
    }
  }
  const folder = w?.path ?? path;
  const onDisk = !isGone(folder);
  if (onDisk) {
    // read again here: a worktree made inside this folder since the list above is not this task's to empty
    const others = listWorktrees(ctx.root).map((x) => norm(x.path)).filter((p) => p !== norm(folder));
    const left = w !== undefined || tip !== undefined ? sweepRemoved(folder, disposableNames(disposableOf(ctx, undefined)), others) : sweepForgotten(folder, others);
    if (left !== undefined) return refuse(`${slash(folder)} is still on disk: ${left}`);
  }
  if (tip !== undefined) git(ctx.root, ['update-ref', '--no-deref', '-d', 'refs/heads/' + branch, tip]);
  // `removed:` names a folder only when it was removed; a task branch with no worktree is named as the branch deleted
  ctx.stdout.write(w !== undefined || onDisk ? `removed: ${slash(folder)}\n` : `deleted: branch ${branch} (task ${n} had no worktree)\n`);
  return 0;
}
