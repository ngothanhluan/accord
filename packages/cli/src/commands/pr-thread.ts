// GitHub #523 (item 2): `accord pr thread-fix <id> --pr <n> --thread <comment link> --commit <sha>` records a review thread's fixed answer in the ticket's ledger, and only when the fix commit is on the
// pull request that carries the thread. The thread is named by its comment link, whose pull request number must be the `--pr` one: a bare comment ref says nothing about which pull request it belongs to. It reads the
// pull request with `gh pr view <n> --json headRefName,headRefOid` (the `accord pr` subcommands `wait`, `ready` and `thread-fix` may call gh; the plain `accord pr <id>` never does) and writes nothing to GitHub: no push,
// no commit, no reply. The commit must be an ancestor of the commit GitHub holds at the pull request's tip (`headRefOid`, so a commit made here and not pushed is not on the pull request) and must not already be on the default
// branch (a commit the default branch holds fixes nothing in this pull request). Its one write is the `## Thread answers` line of accord/tickets/<id>/ledger.md, after both hold.
// A fix that sits on another slice's branch is refused with the steps that move it, and the ledger stays byte for byte as it was.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimPinBefore, recordThreadAnswer, SAFE_BRANCH, THREAD_FIX_FROM, THREAD_REF, workOf } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { withClaimPins } from '../load/claim-facts.js';
import { currentBranch, defaultRefOf, UsageError } from '../load/fs.js';
import { ghFirstLine, ghRun } from '../load/gh.js';
import { refuseIgnoredAccord } from '../load/ignored.js';
import { shown } from '../load/script-trust.js';
import { sliceOfBranch } from '../load/slices.js';
import type { CommandContext } from '../run.js';
import { requireLaneTicket } from './lane-args.js';
import { branchOf, git, gitOk, ID } from './worktree.js';

const PR_NUMBER = /^[1-9][0-9]{0,8}$/;
const SHA = /^[0-9a-f]{7,64}$/;
/** A comment's link: github.com, the pull request's number and the comment's ref as the fragment. The owner and repository parts are limited as `ghRepoOf` limits them. */
const LINK = /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/[A-Za-z0-9._-]{1,100}\/pull\/([1-9][0-9]{0,8})#([A-Za-z0-9_-]{1,40})$/;

export interface ThreadFixOptions {
  pr: string;
  thread: string;
  commit: string;
}

/** The ref of `--thread`: the fragment of a comment link of pull request `pr`; a usage error for anything else, a bare ref included (it names no pull request, so it could be recorded against any `--pr`). */
function threadRef(thread: string, pr: string): string {
  const link = LINK.exec(thread);
  if (link === null) throw new UsageError('--thread takes the comment link https://github.com/<owner>/<repo>/pull/<n>#<ref> (the comment link of the pull request, whose ref is discussion_r<digits>, issuecomment-<digits> or pullrequestreview-<digits>); a bare ref names no pull request');
  if (link[1] !== pr) throw new UsageError(`--thread names pull request #${link[1]}, not #${pr}`);
  if (!THREAD_REF.test(link[2])) throw new UsageError('--thread: the link ends in no comment ref (discussion_r<digits>, issuecomment-<digits> or pullrequestreview-<digits>)');
  return link[2];
}

/** `commit` as the full sha of a commit of this repository; a usage error when git does not know it. */
function fullSha(root: string, commit: string): string {
  if (!SHA.test(commit)) throw new UsageError('--commit takes a commit sha of 7 to 64 hex digits');
  try {
    const full = git(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]).trim();
    if (/^[0-9a-f]{40,64}$/.test(full)) return full;
  } catch {
    // falls through to the one line below
  }
  throw new UsageError(`--commit ${commit} is not a commit of this repository`);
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

/**
 * Record the fixed answer of a thread. Exit 0 after `recorded` or `already recorded`, and for a ticket claimed before THREAD_FIX_FROM (`not checked`, nothing written); exit 1 with `refused` when the commit is not on
 * the pull request's branch (nothing written); exit 2 for a usage error and for a `gh` that cannot answer (`unavailable`).
 */
export function prThreadFix(ctx: CommandContext, id: string, options: ThreadFixOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  requireLaneTicket(ctx, id);
  if (!PR_NUMBER.test(options.pr)) throw new UsageError('--pr takes a pull request number of one to nine digits');
  const ref = threadRef(options.thread, options.pr);
  const sha = fullSha(ctx.root, options.commit);
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  if (claimPinBefore(claimed, id, THREAD_FIX_FROM)) {
    say(`thread-fix: not checked: ${id} was claimed before ${THREAD_FIX_FROM}; nothing was recorded`);
    return 0;
  }
  const rel = 'accord/tickets/' + id + '/ledger.md';
  // The line is committed with the ticket's records; a git-ignored accord/ would keep it from ever being read back.
  refuseIgnoredAccord(ctx.root, [rel], 'accord pr thread-fix');

  const claim = branchOf(ctx.snapshot, id);
  const planned = new Set((workOf(ctx.snapshot, id)?.plan?.slices ?? []).map((s) => s.n));
  /** The slice a branch of this ticket holds (the claim branch is slice 1), undefined for any other branch. */
  const sliceOf = (name: string): number | undefined => {
    if (name === claim) return 1;
    const found = sliceOfBranch(name);
    return found !== undefined && found.id === id && planned.has(found.n) ? found.n : undefined;
  };
  const here = currentBranch(ctx.root) ?? '';
  if (sliceOf(here) === undefined) {
    throw new UsageError(`this checkout is on ${here === '' ? 'no branch' : shown(here)}, which is no branch of ${id}: run it in the ticket's checkout (accord worktree slice ${id} <k>, slice 1 being the claim branch ${shown(claim)})`);
  }

  let head: string;
  let tip: string;
  try {
    const view = JSON.parse(ghRun(ctx.root, ['pr', 'view', options.pr, '--json', 'headRefName,headRefOid'], ctx.env)) as { headRefName?: unknown; headRefOid?: unknown };
    if (typeof view.headRefName !== 'string' || view.headRefName === '') throw new Error('gh printed no head branch');
    if (typeof view.headRefOid !== 'string' || !/^[0-9a-f]{40,64}$/.test(view.headRefOid)) throw new Error('gh printed no head commit');
    head = view.headRefName;
    tip = view.headRefOid;
  } catch (err) {
    say(`thread-fix: unavailable: ${shown(ghFirstLine(err))}`);
    return 2;
  }
  if (!SAFE_BRANCH.test(head) || head.startsWith('-')) throw new UsageError(`pull request #${options.pr} has a head branch this command does not pass to git: ${shown(head.slice(0, 80))}`);
  const slice = sliceOf(head);
  if (slice === undefined) throw new UsageError(`pull request #${options.pr} is on ${head}, which is no branch of ${id} (the claim branch ${shown(claim)} or slice/${id}/<k> of a slice of its plan)`);
  // the commit GitHub holds at the pull request's tip, not a local or remote-tracking branch of that name: a fix committed here and never pushed is not on the pull request
  if (!gitOk(ctx.root, ['cat-file', '-e', `${tip}^{commit}`])) throw new UsageError(`${tip.slice(0, 12)}, the tip of pull request #${options.pr} on ${head}, is not in this clone: fetch ${head}, then run this again`);

  const short = sha.slice(0, 12);
  if (!onBranch(ctx.root, sha, tip)) {
    say(
      `thread-fix: refused: ${short} is not on ${head}, the branch of pull request #${options.pr}, which carries the thread, as GitHub holds it (${tip.slice(0, 12)}); commit the fix on ${head} (accord worktree slice ${id} ${slice}, slice 1 being the claim branch), push it (accord worktree push ${id} --branch), ` +
        `then take it into each later slice (accord worktree slice ${id} <j>, accord worktree sync ${id}, accord worktree push ${id} --branch), merge commits only, and run this again; nothing was recorded`,
    );
    return 1;
  }
  const def = defaultRefOf(ctx.root);
  if (def !== undefined && onBranch(ctx.root, sha, def)) {
    say(`thread-fix: refused: ${short} is already on the default branch (${def.replace(/^refs\/(?:remotes\/origin|heads)\//, '')}), so it is no fix made for this thread: commit the fix on ${head} (accord worktree slice ${id} ${slice}), push it and run this again; nothing was recorded`);
    return 1;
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
