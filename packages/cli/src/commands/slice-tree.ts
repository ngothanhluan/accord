// Phase 15 D-07, D-31, Phase 08.9.3 D-10, D-11, D-14: `accord worktree slice <id> <n>` opens slice n of a sliced ticket where core's `sliceHome` says it lives. The first slice of THIS repository is the claim branch
// (the checkout is switched back to it, nothing is cut, whatever its number); a later slice of this repository is `slice/<id>/<n>`, cut at the tip of the previous slice of this repository WITHOUT waiting for that
// slice's pull request to merge, and the ticket's own worktree is switched to it; a slice of ANOTHER repository opens in a linked worktree of that repository's clone (`repoSliceOpen`). Every branch it cuts is recorded in
// `<git common dir>/accord/slices`, so the dashboard, `worktree clean` and `pr wait` find it. Opening a later slice of this repository also records the previous slice's pull request in the ledger, in the commit that records
// the start, when a pull request found by that slice's branch name is shown to hold its commits, in whatever state: a closed one is recorded marked `(closed)`, so it never outranks an open or merged one linked later. It runs in the ticket's own worktree, on the claim branch or on one of its slice branches; run again it prints the same
// lines and changes nothing. No rebase and no force-push ever touches a slice branch (D-08). Names reach git only from an id that passed `ID` and a number of 1 to 99, as literal argument arrays (T-15-31).
import { existsSync } from 'node:fs';
import { isDone, isSha, newestPr, prOf, recordSlicePr, recordSliceStart, renderSubject, SAFE_BRANCH, startOf, workOf } from '@accord-dev/accord-core';
import type { SliceHome } from '@accord-dev/accord-core';
import { currentBranch, defaultRefOf, UsageError } from '../load/fs.js';
import { ghFirstLine, ghRun } from '../load/gh.js';
import { writeSliceRecord } from '../load/ledger-commit.js';
import { resolveRepo, samePath, toPosix } from '../load/repos.js';
import { branchIsSlice, prHoldsSlice } from '../load/slice-pr.js';
import { commitOf, recordsOf, sliceHomeOf } from '../load/slice-size.js';
import { dropSlices, readSlices, recordSlice, sliceNumber, sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';
import { requireTicket } from './lane-args.js';
import { branchOf, git, gitNoPrompt, gitOk, ID, listWorktrees, recordWorktree, readRecorded, siblingOf } from './worktree.js';

/** Tracked files changed in `dir` (untracked files are git's own concern: a switch refuses to lose them). */
const dirty = (dir: string): boolean => git(dir, ['status', '--porcelain', '--untracked-files=no']).trim() !== '';

const print = (ctx: CommandContext, branch: string, base: string): number => {
  ctx.stdout.write(`branch: ${branch}\nbase: ${base}\n`);
  return 0;
};

/** `accord worktree slice <id> <n>`: see the file's first lines. Every refusal is exit 2 with nothing created. */
export function sliceOpen(ctx: CommandContext, id: string, arg: string): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  const n = sliceNumber(arg);
  if (n === undefined) {
    throw new UsageError(`not a slice number: ${arg} - a slice is 1 to 99 (the first slice of this repository is the claim branch, the others are cut by this command); nothing was created`);
  }
  requireTicket(ctx.snapshot, id);
  const slices = workOf(ctx.snapshot, id)?.plan?.slices;
  if (slices === undefined || slices.length === 0) throw new UsageError(`${id}'s plan.md has no ## Slice section, so it has no slice ${n}; nothing was created`);
  if (n > slices.length) throw new UsageError(`${id}'s plan.md has ${slices.length} slice${slices.length === 1 ? '' : 's'}, so there is no slice ${n}; nothing was created`);
  const claim = branchOf(ctx.snapshot, id);
  const here = currentBranch(ctx.root);
  if (here !== claim && sliceOfBranch(here ?? '')?.id !== id) {
    throw new UsageError(`accord worktree slice runs in ${id}'s own checkout, on ${claim} or one of its slice branches, and this one is on ${here ? here : 'a detached HEAD'}; nothing was created`);
  }
  const home = sliceHomeOf(ctx.snapshot, id, n, claim);
  if (home === undefined) throw new UsageError(`${id}'s plan.md has no slice ${n} that could name a branch; nothing was created`);
  // D-10: a slice of another repository opens in that repository's clone, never in this checkout
  if (home.repo !== undefined) return repoSliceOpen(ctx, id, { ...home, repo: home.repo });
  // D-14: the first slice of this repository is the claim branch, whatever its number (review C-WR-06: slices.md sends the agent back to it to change an earlier slice); nothing is cut or recorded
  if (home.claim || home.previous === undefined) return claimOpen(ctx, id, claim, here);
  const base = home.previous.branch;
  const branch = home.branch;
  if (here === branch) return recordedPrint(ctx, id, n, branch, base, home.previous);
  if (!gitOk(ctx.root, ['rev-parse', '--verify', '-q', 'refs/heads/' + base])) {
    throw new UsageError(base === claim ? `${claim} does not exist here; nothing was created` : `slice ${home.previous.n} of ${id} is not open yet (no branch ${base}): open it first with accord worktree slice ${id} ${home.previous.n}; nothing was created`);
  }
  if (dirty(ctx.root)) throw new UsageError(`${ctx.root.replace(/\\/g, '/')} has uncommitted changes to tracked files - commit them first; nothing was created`);
  const exists = gitOk(ctx.root, ['rev-parse', '--verify', '-q', 'refs/heads/' + branch]);
  if (exists) refuseForeign(ctx, { dir: ctx.root, id, n, branch, ref: 'refs/heads/' + branch, expected: expectedStart(ctx, ctx.root, id, n, undefined, 'refs/heads/' + base) });
  if (!exists) {
    if (!gitOk(ctx.root, ['check-ref-format', '--branch', branch])) throw new UsageError(`${branch} is not a valid branch name (git check-ref-format); nothing was created`);
    git(ctx.root, ['branch', branch, 'refs/heads/' + base]);
  }
  git(ctx.root, ['switch', '-q', branch]);
  return recordedPrint(ctx, id, n, branch, base, home.previous);
}

/** The first slice of this repository: switch the ticket's checkout to its claim branch (a refusal on a dirty tree or a missing branch changes nothing); on it already, print the same two lines. The base is the default branch. */
function claimOpen(ctx: CommandContext, id: string, claim: string, here: string | undefined): number {
  const def = defaultRefOf(ctx.root)?.replace(/^refs\/(?:remotes\/origin|heads)\//, '');
  const base = def ?? 'the default branch';
  if (here === claim) return print(ctx, claim, base);
  if (!gitOk(ctx.root, ['rev-parse', '--verify', '-q', 'refs/heads/' + claim])) throw new UsageError(`${claim} does not exist here; nothing was changed`);
  if (dirty(ctx.root)) throw new UsageError(`${ctx.root.replaceAll('\\', '/')} has uncommitted changes to tracked files - commit them first; nothing was changed`);
  git(ctx.root, ['switch', '-q', claim]);
  return print(ctx, claim, base);
}

/** The previous slice of the same repository: the slice whose pull request the next slice's open records. */
type Previous = { n: number; repo?: string; branch: string };

/**
 * The pull requests of the previous slice, to be written with the next slice's start. Nothing is looked up, and nothing said, when one is already recorded, the ticket is done, or the previous slice's branch has no copy on
 * origin (no pull request can exist yet); otherwise `pr` and `closed` are what was found (either may be absent), or `why` says why none is. Among the pull requests whose head is the previous slice's branch and that
 * `prHoldsSlice` says hold that slice's commits (a head the clone lacks is fetched, since opening a slice writes), `pr` is the newest that is open or merged and `closed` the newest that gh reports CLOSED (the
 * number is recorded whatever the state; the closed one is marked so it never outranks the other). A sibling ticket's same-named branch, or a head that cannot be checked, is never recorded. A failed `gh` is a
 * reason, never an error: the slice opens either way.
 */
function previousPr(ctx: CommandContext, id: string, previous: Previous): { pr?: number; closed?: number; why?: string } {
  const ledger = workOf(ctx.snapshot, id)?.ledger?.slices;
  if (isDone(ctx.snapshot, id) || (ledger !== undefined && prOf(ledger, previous.n, previous.repo) !== undefined)) return {};
  // a pull request is opened from a branch that was pushed: with no copy of the branch on origin there is nothing to look for and nothing to say
  if (!gitOk(ctx.root, ['rev-parse', '--verify', '-q', 'refs/remotes/origin/' + previous.branch])) return {};
  if (!SAFE_BRANCH.test(previous.branch) || previous.branch.startsWith('-')) return { why: `${previous.branch} is not a name this command passes to gh` };
  try {
    const list: unknown = JSON.parse(ghRun(ctx.root, ['pr', 'list', '--head', previous.branch, '--state', 'all', '--json', 'number,state,headRefOid', '--limit', '30'], ctx.env));
    if (!Array.isArray(list)) return { why: 'gh answered with a pull request list accord does not read' };
    const rows = list.filter((p): p is { number: number; state?: unknown; headRefOid?: unknown } => typeof p === 'object' && p !== null && Number.isSafeInteger((p as { number?: unknown }).number) && (p as { number: number }).number > 0);
    const holding = rows.filter((p) => typeof p.headRefOid === 'string' && prHoldsSlice(ctx.root, ctx.snapshot, id, previous.n, p.headRefOid, previous.repo, { pr: p.number }) === 'holds');
    const open = newestPr(holding.filter((p) => p.state !== 'CLOSED'));
    const closed = newestPr(holding.filter((p) => p.state === 'CLOSED'));
    if (open === undefined && closed === undefined) return { why: `no pull request from ${previous.branch} is shown to hold slice ${previous.n}'s commits` };
    return { ...(open === undefined ? {} : { pr: open.number }), ...(closed === undefined ? {} : { closed: closed.number }) };
  } catch (e) {
    return { why: ghFirstLine(e) };
  }
}

/**
 * Record the branch (a line already there is kept as it is) and print the two lines; a failed record is named and the command goes on, since every reader also finds the branch by its name. The previous slice's pull
 * request is recorded in the same ledger commit as this slice's start (`previous` is that slice, absent for the first slice of the repository), whatever its state, a closed one marked `(closed)`; one that is not found is said in
 * a note, and so is a slice whose only holder is closed.
 */
function recordedPrint(ctx: CommandContext, id: string, n: number, branch: string, base: string, previous?: Previous): number {
  try {
    const start = git(ctx.root, ['merge-base', 'refs/heads/' + base, 'refs/heads/' + branch]).trim();
    recordSlice(ctx.root, id, n, start);
    const found = previous === undefined ? {} : previousPr(ctx, id, previous);
    ledgerStart(ctx, id, String(n), n, start, undefined, previous !== undefined && (found.pr !== undefined || found.closed !== undefined) ? { ...previous, ...(found.pr === undefined ? {} : { pr: found.pr }), ...(found.closed === undefined ? {} : { closed: found.closed }) } : undefined);
    if (previous !== undefined && found.why !== undefined) ctx.stdout.write(`note: slice ${previous.n}'s pull request was not recorded: ${found.why}\n`);
    if (previous !== undefined && found.pr === undefined && found.closed !== undefined) {
      ctx.stdout.write(`note: slice ${previous.n}'s pull request #${found.closed} is closed; it is recorded as closed, and a pull request linked later takes its place\n`);
    }
  } catch (e) {
    ctx.stdout.write(`note ${id}: ${branch} was not recorded: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}\n`);
  }
  return print(ctx, branch, base);
}

/**
 * The slice's start as a committed line of the record file of the branch this checkout is on (`key`: `claim` or the slice number of the slice branch), so CI and a fresh clone read it (the local index is in neither) and
 * two branches never edit one file (WR-01). Committed alone when neither ledger.md nor the record file held a person's change; left written, with a note, when one did (it then rides the slice's first commit); a done
 * ticket's record is not written. Nothing here can make slice open fail for a commit that did not happen: the caller's catch names a write that could not be made.
 * The first recorded start is kept, read over every record file and ledger.md and not only the file of this branch, so opening a slice again from another branch writes nothing.
 */
function ledgerStart(ctx: CommandContext, id: string, key: string, n: number, start: string, repo?: string, earlier?: Previous & { pr?: number; closed?: number }): void {
  // the earlier slice's pull request goes first, so the lines read in the order things happened; a start that is already there leaves only the pull request to write, and the subject says which.
  // Both go into the record file of the branch this checkout is on, whatever slice the pull request line is about (a branch writes only its own file).
  const startKnown = ((): boolean => {
    const slices = workOf(ctx.snapshot, id)?.ledger?.slices;
    return slices !== undefined && startOf(slices, n, repo) !== undefined;
  })();
  const named = earlier?.pr ?? earlier?.closed;
  const subject = earlier !== undefined && startKnown ? renderSubject(ctx.snapshot.config, 'slice_pr', id, `slice ${earlier.n} pr #${named}`) : renderSubject(ctx.snapshot.config, 'slice_start', id, `slice ${n} start`);
  const mutate = (t: string | undefined): string | undefined => {
    const withPr = earlier?.pr === undefined ? undefined : recordSlicePr(t, earlier.n, earlier.pr, earlier.repo);
    const withClosed = earlier?.closed === undefined ? undefined : recordSlicePr(withPr ?? t, earlier.n, earlier.closed, earlier.repo, { closed: true });
    const written = withClosed ?? withPr;
    return startKnown ? written : (recordSliceStart(written ?? t, n, start, repo) ?? written);
  };
  const result = writeSliceRecord(ctx.root, id, key, mutate, subject, ctx.snapshot);
  if (result === 'written') ctx.stdout.write(`note: commit accord/tickets/${id}/slices/${key}.md with your next commit\n`);
  else if (result === 'done-ticket') ctx.stdout.write(`note: ${id} is done; its ledger is not written\n`);
}

const NOTHING = '; nothing was created';

/**
 * Ruling R13: where a copy of `branch` already is on the clone's origin. The clone's own remote-tracking ref when it has one; otherwise origin is asked (prompt-free) and the one branch is fetched into its
 * remote-tracking ref, which touches no local branch, no HEAD, no index and no working tree. `ref` is set when a copy exists, `note` when origin could not be asked (the caller then cuts the branch and says so).
 */
function originCopy(ctx: CommandContext, clone: string, branch: string): { ref?: string; note?: string } {
  const ref = `refs/remotes/origin/${branch}`;
  if (gitOk(clone, ['rev-parse', '--verify', '-q', ref])) return { ref };
  try {
    gitNoPrompt(clone, ['ls-remote', '--exit-code', '--heads', 'origin', `refs/heads/${branch}`], 30_000, ctx.ssh);
    // WR-05: as `accord repos baseline` fetches, nothing but the one remote-tracking ref changes in the person's clone (no tag followed, no submodule fetched whatever the clone's own settings say)
    gitNoPrompt(clone, ['fetch', '-q', '--no-tags', '--no-recurse-submodules', 'origin', `+refs/heads/${branch}:${ref}`], 60_000, ctx.ssh);
    return gitOk(clone, ['rev-parse', '--verify', '-q', ref]) ? { ref } : {};
  } catch (e) {
    if ((e as { status?: number }).status === 2) return {}; // ls-remote --exit-code: origin has no such branch
    const why = String((e as { stderr?: string }).stderr ?? e).trim().split('\n')[0];
    return { note: `origin of the clone could not be asked (${why}), so ${branch} was cut here and a copy on origin, if any, was not looked for` };
  }
}

/**
 * The commit slice `n` is expected to start at, read in `dir`: its recorded start (the committed ledger line, else the local index) that the clone holds; with no record, the base the open would cut from (`from`, a ref
 * or a sha). Undefined when neither can be read, and then nothing is refused.
 */
function expectedStart(ctx: CommandContext, dir: string, id: string, n: number, repo: string | undefined, from: string): string | undefined {
  const recorded = recordsOf(ctx.root, ctx.snapshot, id, n, repo).map((r) => commitOf(dir, r.sha)).find((c) => c !== undefined);
  return recorded ?? commitOf(dir, from);
}

/** `branch -m` line that moves `branch` of the clone at `dir` out of the way: the first of `<branch>-other`, `<branch>-other-2` ... that no branch there has; a path with a space is quoted. */
function renameStep(dir: string, branch: string): string {
  let to = `${branch}-other`;
  for (let i = 2; gitOk(dir, ['rev-parse', '--verify', '-q', 'refs/heads/' + to]) && i < 100; i++) to = `${branch}-other-${i}`;
  const path = toPosix(dir);
  return `git -C ${/\s/.test(path) ? `"${path}"` : path} branch -m ${branch} ${to}`;
}

/**
 * Refuse (exit 2, nothing created) to adopt an existing slice branch that does not start at the slice's start: a branch of that name that was cut for another ticket with the same id has a history of its own. A local branch
 * is freed by the printed `git branch -m` line; a copy that exists only on origin belongs to someone else's work there, so no line that would move it is printed, and the person who owns it is the one to rename it.
 */
function refuseForeign(ctx: CommandContext, o: { dir: string; id: string; n: number; branch: string; ref: string; expected: string | undefined; repo?: string; origin?: boolean }): void {
  if (branchIsSlice(o.dir, o.ref, o.expected) !== 'no') return;
  const where = o.repo === undefined ? 'this repository' : `the ${o.repo} clone`;
  const start = o.expected === undefined ? '' : ` (${o.expected.slice(0, 12)})`;
  if (o.origin === true) {
    throw new UsageError(`${o.branch} exists on origin of ${where} but does not start at slice ${o.n}'s start${start}, so it belongs to other work with the same id and is not adopted; nothing was created. Ask whoever pushed it to rename it on origin, then run this again`);
  }
  throw new UsageError(`${o.branch} exists in ${where} but does not start at slice ${o.n}'s start${start}, so it belongs to other work with the same id and is not adopted; nothing was created. Free the name, then run this again: ${renameStep(o.dir, o.branch)}`);
}

/**
 * Phase 08.9.3 D-10, D-11, D-14: open a slice of another repository. The clone is the one `resolveRepo` verified by its origin; the worktree is `<clone folder>-<id lower case>` beside it (Ruling R12: no `setup:`
 * of this repository runs there), created with `git worktree add -b slice/<id>/<n> <folder> <start>` run in the clone, so the person's own checkout of it is never switched or touched. The first slice there is cut at
 * the plan's `baseline_<repo>`; a later one at the tip of the previous slice of that repository and the same worktree is switched to it (refused when it has uncommitted tracked changes). A branch that exists only on
 * the clone's origin is checked out, never cut again (Ruling R13). The worktree and the slice are recorded in this repository's git folder. No file of the other repository's `accord/` folder is read (D-03).
 */
function repoSliceOpen(ctx: CommandContext, id: string, home: SliceHome & { repo: string }): number {
  const { repo, branch } = home;
  const resolved = resolveRepo(ctx.root, ctx.snapshot.config, repo);
  if ('refused' in resolved) throw new UsageError(resolved.refused + NOTHING);
  const clone = resolved.path;
  if (!gitOk(clone, ['check-ref-format', '--branch', branch])) throw new UsageError(`${branch} is not a valid branch name (git check-ref-format)${NOTHING}`);
  // where the branch is cut, what is printed as its base, and where the slice starts
  let from: string;
  let base: string;
  let start: string | undefined;
  if (home.previous === undefined) {
    const baselines = workOf(ctx.snapshot, id)?.plan?.repoBaselines;
    const named = baselines !== undefined && Object.hasOwn(baselines, repo) ? baselines[repo] : undefined;
    if (named === undefined || !isSha(named) || !gitOk(clone, ['cat-file', '-e', `${named}^{commit}`])) {
      throw new UsageError(`${id}'s plan.md has no baseline_${repo} that is a commit of the ${repo} clone at ${clone}${named === undefined ? '' : ' (' + named + ')'}; fetch there or re-plan${NOTHING}`);
    }
    start = git(clone, ['rev-parse', '--verify', '--end-of-options', `${named}^{commit}`]).trim();
    from = start;
    base = start.slice(0, 12);
  } else {
    base = home.previous.branch;
    from = 'refs/heads/' + base;
    if (!gitOk(clone, ['rev-parse', '--verify', '-q', from])) {
      throw new UsageError(`slice ${home.previous.n} of ${id} is not open yet in ${repo} (no branch ${base}): open it first with accord worktree slice ${id} ${home.previous.n}${NOTHING}`);
    }
  }
  // an existing branch of this name is adopted only when it starts where the slice starts, so another ticket's branch of the same id in this clone is never taken
  const expected = expectedStart(ctx, clone, id, home.n, repo, from);
  const adopt = (ref: string, origin?: boolean): void => refuseForeign(ctx, { dir: clone, id, n: home.n, branch, ref, expected, repo, ...(origin === true ? { origin } : {}) });
  const list = listWorktrees(clone);
  const recorded = readRecorded(ctx.root).find((e) => e.id === id && e.repo === repo);
  const folder = toPosix(recorded !== undefined && list.some((w) => samePath(w.path, recorded.path)) ? recorded.path : siblingOf(clone, id));
  const entry = list.find((w) => samePath(w.path, folder));
  const local = gitOk(clone, ['rev-parse', '--verify', '-q', 'refs/heads/' + branch]);
  const holder = list.find((w) => w.branch === branch);
  let note: string | undefined;
  if (local && entry?.branch !== branch) adopt('refs/heads/' + branch);
  if (entry !== undefined) {
    if (entry.prunable !== undefined) throw new UsageError(`git still registers a worktree of ${repo} at ${folder}, whose folder is missing - put that folder back, then try again${NOTHING}`);
    if (entry.branch !== branch) {
      // a later slice of this repository: the same worktree, switched
      if (entry.branch === undefined || sliceOfBranch(entry.branch)?.id !== id) {
        throw new UsageError(`${folder} is a worktree of the ${repo} clone on ${entry.branch ?? 'a detached HEAD'}, not on a slice branch of ${id} - move it away or switch it, then try again${NOTHING}`);
      }
      if (holder !== undefined) throw new UsageError(`${branch} is checked out in ${toPosix(holder.path)}, not in ${folder}${NOTHING}`);
      if (dirty(folder)) throw new UsageError(`${folder} has uncommitted changes to tracked files - commit them first${NOTHING}`);
      if (!local) {
        const copy = originCopy(ctx, clone, branch);
        if (copy.ref !== undefined) adopt(copy.ref, true);
        note = copy.note;
        git(folder, copy.ref === undefined ? ['branch', branch, from] : ['branch', '--track', branch, copy.ref]);
      }
      git(folder, ['switch', '-q', branch]);
    }
  } else {
    if (existsSync(folder)) throw new UsageError(`${folder} already exists and is not a worktree of the ${repo} clone - move it away, then try again${NOTHING}`);
    if (holder !== undefined) throw new UsageError(`${branch} is checked out in ${toPosix(holder.path)}, not in ${folder}${NOTHING}`);
    if (local) {
      git(clone, ['worktree', 'add', '-q', folder, branch]);
    } else {
      const copy = originCopy(ctx, clone, branch);
      if (copy.ref !== undefined) adopt(copy.ref, true);
      note = copy.note;
      git(clone, ['worktree', 'add', '-q', '-b', branch, folder, copy.ref ?? from]);
    }
  }
  try {
    start ??= git(clone, ['merge-base', from, 'refs/heads/' + branch]).trim();
    recordWorktree(ctx.root, id, folder, repo);
    // the local index keeps the first start this clone recorded, while a merge base moves when the previous slice is merged forward: a record file that has no line yet gets that same sha. A branch that no longer
    // holds it (a rebase or a re-cut leaves the old commit in the clone, not on the branch) takes the new start, in the index too, which is what is read once the record files disagree
    const first = readSlices(ctx.root).find((e) => e.id === id && e.n === home.n && e.repo === repo)?.start;
    const commit = first === undefined ? undefined : commitOf(clone, first);
    const kept = commit !== undefined && gitOk(clone, ['merge-base', '--is-ancestor', commit, 'refs/heads/' + branch]) ? commit : undefined;
    if (first !== undefined && kept === undefined) dropSlices(ctx.root, id, home.n);
    recordSlice(ctx.root, id, home.n, start, repo);
    const oldest = kept ?? start;
    // the record file of the branch this checkout is on: the claim branch's own, or the slice branch's (sliceOpen refused any other branch)
    const key = currentBranch(ctx.root) === branchOf(ctx.snapshot, id) ? 'claim' : String(sliceOfBranch(currentBranch(ctx.root) ?? '')?.n);
    ledgerStart(ctx, id, key, home.n, oldest, repo);
  } catch (e) {
    ctx.stdout.write(`note ${id}: ${branch} of ${repo} was not recorded: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}\n`);
  }
  if (note !== undefined) ctx.stdout.write(`note ${id}: ${note}\n`);
  ctx.stdout.write(`branch: ${branch}\nbase: ${base}\nrepository: ${repo}\nworktree: ${folder}\n`);
  return 0;
}
