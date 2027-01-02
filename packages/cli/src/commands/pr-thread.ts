// GitHub #523 (item 2): `accord pr thread-fix <id> --pr <n> --thread <comment link> --commit <sha>` records a review thread's fixed answer in the ticket's ledger, and only when the fix commit is on the
// pull request that carries the thread. The thread is named by its comment link, whose pull request number must be the `--pr` one: a bare comment ref says nothing about which pull request it belongs to. It reads the
// pull request with `gh pr view <n> --json headRefName,headRefOid,baseRefName,baseRefOid` (over REST where GitHub refuses GraphQL) and the commit a review comment was made on with `gh api` (the `accord pr` subcommands `wait`, `ready` and `thread-fix` may call gh; the plain `accord pr <id>` never does) and writes nothing to GitHub: no push,
// no commit, no reply. The commit must be an ancestor of the commit GitHub holds at the pull request's tip (`headRefOid`, so a commit made here and not pushed is not on the pull request) and must not already be on the default
// branch or on the branch the pull request is stacked on (a commit those hold is in no diff of this pull request), and must come after the commit the comment was made on. Its one write is the `## Thread answers` line of accord/tickets/<id>/ledger.md, after both hold.
// A fix that sits on another slice's branch is refused with the steps that move it, and the ledger stays byte for byte as it was.
// A comment link of a repository the default branch declares under `repos:` is checked there: the pull request over REST and the commits in that repository's clone, against a slice the plan places in it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FULL_SHA, claimPinBefore, firstMainSlice, loadConfig, recordThreadAnswer, SAFE_BRANCH, THREAD_FIX_FROM, THREAD_REF, workOf } from '@accord-dev/accord-core';
import type { AccordConfig } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { withClaimPins } from '../load/claim-facts.js';
import { catBatch, currentBranch, defaultRefOf, UsageError } from '../load/fs.js';
import { ghFirstLine, ghRepoOf, ghRepoOfDeclared, ghRun } from '../load/gh.js';
import { refuseIgnoredAccord } from '../load/ignored.js';
import { pullOf } from '../load/pr-inbox-rest.js';
import { originOf, resolveRepo } from '../load/repos.js';
import { shown } from '../load/script-trust.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { branchOf, git, gitOk, ID } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
const SHA = /^[0-9a-f]{7,64}$/;
/** A comment's link: github.com, the pull request's number and the comment's ref as the fragment. The owner and repository parts are limited as `ghRepoOf` limits them. */
const LINK = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9_-]{0,38})\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,8})#([A-Za-z0-9_-]{1,40})$/;

export interface ThreadFixOptions {
  pr: string;
  thread: string;
  commit: string;
}

/** The ref of `--thread` and the repository its link names: the fragment of a comment link of pull request `pr`; a usage error for anything else, a bare ref included (it names no pull request, so it could be recorded against any `--pr`). */
function threadRef(thread: string, pr: string): { ref: string; repo: string } {
  const link = LINK.exec(thread);
  if (link === null) throw new UsageError('--thread takes the comment link https://github.com/<owner>/<repo>/pull/<n>#<ref> (the comment link of the pull request, whose ref is discussion_r<digits>, issuecomment-<digits> or pullrequestreview-<digits>); a bare ref names no pull request');
  if (link[3] !== pr) throw new UsageError(`--thread names pull request #${link[3]}, not #${pr}`);
  if (!THREAD_REF.test(link[4])) throw new UsageError('--thread: the link ends in no comment ref (discussion_r<digits>, issuecomment-<digits> or pullrequestreview-<digits>)');
  return { ref: link[4], repo: `${link[1]}/${link[2]}` };
}

/** The config as the default branch holds it, so that a branch never raises its own level or declares a repository for itself; the working tree's counts only in a repository with no default branch. */
export function configHere(ctx: CommandContext): AccordConfig | undefined {
  const ref = defaultRefOf(ctx.root);
  if (ref === undefined) return ctx.snapshot.config;
  const [text] = catBatch(ctx.root, [`${ref}:accord/config.yml`], ref);
  return text === undefined ? undefined : loadConfig('accord/config.yml', text).config;
}

/** The `<owner>/<repo>` of origin, undefined when it is no github.com repository. */
export function originSlug(root: string): string | undefined {
  const origin = originOf(root);
  return origin === undefined ? undefined : ghRepoOf(origin);
}

/** A repository `repos:` declares: its name there, its github.com `<owner>/<repo>` as declared, and the config that declares it. */
export interface Declared {
  name: string;
  repo: string;
  config: AccordConfig;
}

/** The repository the default branch declares under `slug`. A repository with no default branch declares none here, since accord writes to what this returns. */
export function declaredAt(ctx: CommandContext, slug: string): Declared | undefined {
  if (defaultRefOf(ctx.root) === undefined) return undefined;
  const config = configHere(ctx);
  if (config === undefined) return undefined;
  for (const name of Object.keys(config.repos ?? {}).sort()) {
    const repo = ghRepoOfDeclared(config, name);
    if (repo !== undefined && repo.toLowerCase() === slug.toLowerCase()) return { name, repo, config };
  }
  return undefined;
}

/** The declared repository the plan of `id` places the slice of `branch` in, undefined for a branch of this repository. */
export function placedIn(ctx: CommandContext, id: string, branch: string): string | undefined {
  const found = sliceOfBranch(branch);
  return found?.id === id ? workOf(ctx.snapshot, id)?.plan?.slices?.find((s) => s.n === found.n)?.repo : undefined;
}

/** The slice of `id` that `branch` of the declared repository `name` holds: a slice branch of a slice the plan places there. Its claim branch is this repository's, so it is no slice there. */
export function declaredSlice(ctx: CommandContext, id: string, name: string, branch: string): number | undefined {
  return placedIn(ctx, id, branch) === name ? sliceOfBranch(branch)?.n : undefined;
}

/** `commit` as the full sha of a commit of the repository at `root`, which `where` names; a usage error when git does not know it. */
export function fullSha(root: string, commit: string, where = 'this repository'): string {
  if (!SHA.test(commit)) throw new UsageError('--commit takes a commit sha of 7 to 64 hex digits');
  try {
    const full = git(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]).trim();
    if (FULL_SHA.test(full)) return full;
  } catch {
    // falls through to the one line below
  }
  throw new UsageError(`--commit ${commit} is not a commit of ${where}`);
}

/** True when `sha` is an ancestor of `ref`; false on git's answer "no" (status 1); any other failure of git is a usage error. */
function onBranch(root: string, sha: string, ref: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, ref], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return true;
  } catch (err) {
    if ((err as { status?: number | null }).status === 1) return false;
    throw new UsageError(`git could not compare ${sha.slice(0, 12)} with ${ref}: ${shown(ghFirstLine(err))}`);
  }
}

/** The branches of ticket `id`: its claim branch, the slice that branch holds and the slice any branch of the ticket holds. A usage error when this checkout is on none of them. */
export function ticketBranches(ctx: CommandContext, id: string): { claim: string; main: number; sliceOf: (name: string) => number | undefined } {
  const claim = branchOf(ctx.snapshot, id);
  const slices = workOf(ctx.snapshot, id)?.plan?.slices ?? [];
  const planned = new Set(slices.map((s) => s.n));
  /** The slice the claim branch holds: the first slice of this repository, which is not slice 1 when the plan's first slices are built in another repository. */
  const main = firstMainSlice(slices) ?? 1;
  /** The slice a branch of this ticket holds, undefined for any other branch. */
  const sliceOf = (name: string): number | undefined => {
    if (name === claim) return main;
    const found = sliceOfBranch(name);
    return found !== undefined && found.id === id && planned.has(found.n) ? found.n : undefined;
  };
  const here = currentBranch(ctx.root) ?? '';
  if (sliceOf(here) === undefined) {
    throw new UsageError(`this checkout is on ${here === '' ? 'no branch' : shown(here)}, which is no branch of ${id}: run it in the ticket's checkout (accord worktree slice ${id} <k>, slice ${main} being the claim branch ${shown(claim)})`);
  }
  return { claim, main, sliceOf };
}

/**
 * The commits GitHub says a review comment (`original_commit_id`) or review (`commit_id`) was made on, read with `gh api`; undefined for an issue comment, which is anchored to no commit, and an empty list when GitHub names
 * none for a review comment or a review. Throws what `gh` throws, and when the answer is no JSON object, so the caller can say `unavailable`.
 */
function commentCommits(ctx: CommandContext, repo: string, pr: string, ref: string): string[] | undefined {
  const id = /^(?:discussion_r|pullrequestreview-)([0-9]+)$/.exec(ref);
  if (id === null) return undefined;
  const path = ref.startsWith('discussion_r') ? `repos/${repo}/pulls/comments/${id[1]}` : `repos/${repo}/pulls/${pr}/reviews/${id[1]}`;
  const got = JSON.parse(ghRun(ctx.root, ['api', path], ctx.env)) as Record<string, unknown>;
  // a review comment's `commit_id` moves to the newest pushed commit while its lines are unchanged, so the fix itself would be read as the commented commit; `original_commit_id` is the commit it was made on. A review's `commit_id` does not move.
  const at = ref.startsWith('discussion_r') ? got.original_commit_id : got.commit_id;
  return typeof at === 'string' && FULL_SHA.test(at) ? [at] : [];
}

/**
 * Record the fixed answer of a thread. Exit 0 after `recorded` or `already recorded`, and for a ticket claimed before THREAD_FIX_FROM (`not checked`, nothing written); exit 1 with `refused` when the commit is not on
 * the pull request's branch (nothing written); exit 2 for a usage error and for a `gh` that cannot answer (`unavailable`).
 */
export function prThreadFix(ctx: CommandContext, id: string, options: ThreadFixOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireLaneTicket(ctx, id);
  if (!PR_NUMBER.test(options.pr)) throw new UsageError('--pr takes a pull request number of one to nine digits');
  const { ref, repo } = threadRef(options.thread, options.pr);
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  // a link of another repository counts only when the default branch declares it, and then the pull request's commits are that clone's
  const here = originSlug(ctx.root);
  const declared = here !== undefined && repo.toLowerCase() === here.toLowerCase() ? undefined : declaredAt(ctx, repo);
  let clone = ctx.root;
  if (declared !== undefined) {
    const got = resolveRepo(ctx.root, declared.config, declared.name);
    if ('refused' in got) {
      say(`thread-fix: unavailable: ${shown(got.refused)}`);
      return 2;
    }
    clone = got.path;
  }
  const sha = fullSha(clone, options.commit, declared === undefined ? undefined : `the clone of ${declared.name}`);
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  if (claimPinBefore(claimed, id, THREAD_FIX_FROM)) {
    say(`thread-fix: not checked: ${id} was claimed before ${THREAD_FIX_FROM}; nothing was recorded`);
    return 0;
  }
  const rel = 'accord/tickets/' + id + '/ledger.md';
  // The line is committed with the ticket's records; a git-ignored accord/ would keep it from ever being read back.
  refuseIgnoredAccord(ctx.root, [rel], 'accord pr thread-fix');

  const { claim, main, sliceOf } = ticketBranches(ctx, id);

  let head: string;
  let tip: string;
  let base: string;
  let baseName: string;
  let from: string | undefined;
  try {
    // the REST read behind GraphQL covers origin's pull request; a declared repository's is read over REST anyway
    const view = (
      declared === undefined
        ? pullOf(ctx.root, ctx.env, () => here, options.pr)
        : JSON.parse(ghRun(ctx.root, ['api', `repos/${declared.repo}/pulls/${options.pr}`, '--jq', '{headRefName: .head.ref, headRefOid: .head.sha, baseRefName: .base.ref, baseRefOid: .base.sha, from: (.head.repo.full_name // "")}'], ctx.env))
    ) as { headRefName?: unknown; headRefOid?: unknown; baseRefName?: unknown; baseRefOid?: unknown; from?: unknown };
    if (typeof view.headRefName !== 'string' || view.headRefName === '') throw new Error('gh printed no head branch');
    if (typeof view.headRefOid !== 'string' || !FULL_SHA.test(view.headRefOid)) throw new Error('gh printed no head commit');
    if (typeof view.baseRefOid !== 'string' || !FULL_SHA.test(view.baseRefOid)) throw new Error('gh printed no base commit');
    head = view.headRefName;
    tip = view.headRefOid;
    base = view.baseRefOid;
    baseName = typeof view.baseRefName === 'string' ? view.baseRefName : 'its base branch';
    from = typeof view.from === 'string' ? view.from : undefined;
  } catch (err) {
    say(`thread-fix: unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  }
  if (!SAFE_BRANCH.test(head) || head.startsWith('-')) throw new UsageError(`pull request #${options.pr} has a head branch this command does not pass to git: ${shown(head.slice(0, 80))}`);
  if (declared !== undefined && from?.toLowerCase() !== declared.repo.toLowerCase()) throw new UsageError(`pull request #${options.pr} of ${declared.repo} is from a fork, which is no branch of ${id}`);
  const slice = declared === undefined ? sliceOf(head) : declaredSlice(ctx, id, declared.name, head);
  if (slice === undefined) {
    const branches = declared === undefined ? `the claim branch ${shown(claim)} or slice/${id}/<k> of a slice of its plan` : `slice/${id}/<k> of a slice its plan builds in ${declared.name}`;
    throw new UsageError(`pull request #${options.pr}${declared === undefined ? '' : ` of ${declared.repo}`} is on ${shown(head)}, which is no branch of ${id} (${branches})`);
  }
  // the commit GitHub holds at the pull request's tip, not a local or remote-tracking branch of that name: a fix committed here and never pushed is not on the pull request
  for (const [what, oid] of [['tip', tip], ['base', base]] as const) {
    if (!gitOk(clone, ['cat-file', '-e', `${oid}^{commit}`])) throw new UsageError(`${oid.slice(0, 12)}, the ${what} of pull request #${options.pr} on ${head}, is not in ${declared === undefined ? 'this clone' : `the clone of ${declared.name}`}: fetch ${head} and its base, then run this again`);
  }

  const push = declared === undefined ? `accord worktree push ${id} --branch` : `accord worktree push ${id} --repo ${declared.name}`;
  const carry = declared === undefined ? `then take it into each later slice (accord worktree slice ${id} <j>, accord worktree sync ${id}, accord worktree push ${id} --branch), merge commits only, and` : 'then';
  const short = sha.slice(0, 12);
  if (!onBranch(clone, sha, tip)) {
    say(
      `thread-fix: refused: ${short} is not on ${head}, the branch of pull request #${options.pr}, which carries the thread, as GitHub holds it (${tip.slice(0, 12)}); commit the fix on ${head} (accord worktree slice ${id} ${slice}${declared === undefined ? `, slice ${main} being the claim branch` : ''}), push it (${push}), ` +
        `${carry} run this again; nothing was recorded`,
    );
    return 1;
  }
  const def = defaultRefOf(clone);
  if (def !== undefined && onBranch(clone, sha, def)) {
    say(`thread-fix: refused: ${short} is already on the default branch (${def.replace(/^refs\/(?:remotes\/origin|heads)\//, '')}), so it is no fix made for this thread: commit the fix on ${head} (accord worktree slice ${id} ${slice}), push it and run this again; nothing was recorded`);
    return 1;
  }
  // the pull request's own diff is base..tip: a commit its base already holds (slice 1's commits on slice 2's pull request) belongs to another pull request
  if (onBranch(clone, sha, base)) {
    say(`thread-fix: refused: ${short} is already on ${shown(baseName)}, the branch pull request #${options.pr} is stacked on (${base.slice(0, 12)}), so it is in that pull request's diff and no fix made for this one: commit the fix on ${head} (accord worktree slice ${id} ${slice}), push it and run this again; nothing was recorded`);
    return 1;
  }
  // the commit a review comment was made on is what the thread is about, and the commits before it cannot answer it
  let anchored: string[] | undefined;
  try {
    anchored = commentCommits(ctx, declared?.repo ?? repo, options.pr, ref);
  } catch (err) {
    say(`thread-fix: unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  }
  // a comparison that cannot be made is said, so a recorded answer is never read as a compared one
  if (anchored?.length === 0) say(`thread-fix: note: GitHub names no commit for this comment, so ${short} was not compared with it`);
  for (const at of anchored ?? []) {
    if (!gitOk(clone, ['cat-file', '-e', `${at}^{commit}`])) {
      // a force-push or an amend can leave the commit reachable from no ref, so no fetch brings it back: say so and compare with what git has
      say(`thread-fix: note: the commit the comment was made on (${at.slice(0, 12)}) is not in this clone, perhaps rewritten away by a force-push, so ${short} was not compared with it`);
      continue;
    }
    if (onBranch(clone, sha, at)) {
      say(`thread-fix: refused: ${short} is the commit the comment was made on (${at.slice(0, 12)}) or comes before it, so it is not a fix of it: commit the fix on ${head} (accord worktree slice ${id} ${slice}), push it and run this again; nothing was recorded`);
      return 1;
    }
  }
  const file = join(ctx.root, 'accord', 'tickets', id, 'ledger.md');
  const next = recordThreadAnswer(existsSync(file) ? readFileSync(file, 'utf8') : undefined, { pr: Number(options.pr), ref, sha: short, branch: head });
  const answer = `#${options.pr} ${ref}: fixed in ${short} on ${head}`;
  if (next === undefined) {
    say(`thread-fix: already recorded ${answer}`);
    return 0;
  }
  assertNoLink(ctx.root, rel);
  mkdirSync(join(ctx.root, 'accord', 'tickets', id), { recursive: true });
  writeFileSync(file, next);
  say(`thread-fix: recorded ${answer}`);
  say(`wrote ${rel}`);
  return 0;
}
