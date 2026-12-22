// Whether a pull request holds a slice's commits: the one question every reader of a pull request asks before it trusts that pull request for a slice (`accord pr link` before it writes a link, and the readers that
// follow a link or a head-branch-name hit). Two facts are read in the clone the slice is built in, never from the name of a branch alone: the pull request's head descends from the slice's recorded start and is not
// that start itself, and the slice's own branch (the further of this clone's copy and origin's) is an ancestor of the head or the head itself. A fact that cannot be read is no fact: the verdict is `holds` only when
// every fact that could be read passes and at least one could be read, `not` when one fails, and `unknown` otherwise, so a link is never written on a guess. A same-named branch of a sibling ticket in another
// repository has an unrelated history, so it fails the first fact. A leaf of the loader (it imports no command); every failure is "no answer".
import { execFileSync } from 'node:child_process';
import { dropsOnlyPrLines, isSha, isSliceRecordSubject, SLICE_RECORD_FILE, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { ghFirstLine, ghRun } from './gh.js';
import { fetchPullHead, holdsStart } from './pull-ref.js';
import { cloneOf, commitOf, isAncestor, recordsOf, sliceHomeOf, sliceTipOf } from './slice-size.js';
import type { Find } from './slice-size.js';

const FULL_SHA = /^[0-9a-f]{40}$/;

/** What `gh pr view` says about a pull request: its head commit, its state, the branch it was opened from and its number. */
export interface PrHeadRead {
  head: string;
  state: string;
  headRefName: string;
  number: number;
}

/**
 * Read pull request `pr` with `gh pr view` (aimed at `slug`, an `<owner>/<repo>`, when the repository is not this checkout's): the head commit must be 40 lower-case hex digits and the number the one asked for. The
 * answer is the facts, or `{ error }` with the first line of what `gh` said, so the caller can print why nothing was checked.
 */
export function prHead(root: string, pr: number, slug?: string, env: NodeJS.ProcessEnv = {}): PrHeadRead | { error: string } {
  let view: Record<string, unknown>;
  try {
    view = JSON.parse(ghRun(root, ['pr', 'view', String(pr), '--json', 'number,state,headRefOid,headRefName,baseRefName'], env, slug)) as Record<string, unknown>;
  } catch (err) {
    return { error: err instanceof SyntaxError ? 'gh printed no JSON' : ghFirstLine(err) };
  }
  if (view === null || typeof view !== 'object') return { error: 'gh printed no pull request' };
  if (typeof view.headRefOid !== 'string' || !FULL_SHA.test(view.headRefOid)) return { error: 'gh printed no head commit' };
  if (view.number !== pr) return { error: `gh answered for pull request ${String(view.number).slice(0, 20)}, not ${pr}` };
  return {
    head: view.headRefOid,
    state: typeof view.state === 'string' ? view.state : '',
    headRefName: typeof view.headRefName === 'string' ? view.headRefName.slice(0, 200) : '',
    number: pr,
  };
}

export type Holds = 'holds' | 'not' | 'unknown';

/** How `sliceHolds` reads: whether a head missing from the clone may be fetched (default yes, which needs `pr`), and how the clone of another repository is looked for. */
export interface HoldsOptions {
  fetch?: boolean;
  pr?: number;
  /** Read the pull request head from origin and not from the cached `refs/accord/pull/<n>`: a cache older than the pull request's head would be checked instead of the one reported. Only `accord pr link` sets it. */
  refresh?: boolean;
  find?: Find;
}

/** The jq filter that cuts the answer of the commit's pull request list to the two fields read: no title, body, login or link is ever fetched. */
const PULLS_JQ = '[.[] | {number: .number, state: .state}]';

/**
 * The number of the newest open pull request that holds commit `tip` (a full sha), by one `gh api` call to `repos/{owner}/{repo}/commits/<tip>/pulls`, aimed at `slug` (`<owner>/<repo>`) when the repository is not this
 * checkout's. Used to say which pull request to link a slice to when none is found by the name of its branch; it never links by itself. Undefined when `tip` is no full sha, the call fails, the answer is not a list, or
 * no open pull request holds the commit. The number is a whole number of one to nine digits, so a line built from it can be given back to `accord pr link`.
 */
export function openPrHoldingTip(root: string, tip: string, slug?: string, env: NodeJS.ProcessEnv = {}): number | undefined {
  if (!FULL_SHA.test(tip)) return undefined;
  try {
    const list: unknown = JSON.parse(ghRun(root, ['api', `repos/{owner}/{repo}/commits/${tip}/pulls`, '--jq', PULLS_JQ], env, slug));
    if (!Array.isArray(list)) return undefined;
    const open = list
      .filter((p): p is { number: number; state: string } => typeof p === 'object' && p !== null && (p as { state?: unknown }).state === 'open')
      .map((p) => p.number)
      .filter((n) => Number.isSafeInteger(n) && n >= 1 && n <= 999_999_999);
    return open.length === 0 ? undefined : Math.max(...open);
  } catch {
    return undefined;
  }
}

/** The verdict, with the sentence that says why when it is `unknown` (and which fact failed when it is `not`). */
export interface SliceHolds {
  verdict: Holds;
  why: string;
}

/**
 * The commit a slice starts at as written down, read in `dir`: the ledger's start line, else the start an older accord kept in this clone; for the first slice of its repository the plan's baseline too. Never the
 * default branch and never a live branch, which are guesses this check exists to avoid.
 */
export function recordedStart(root: string, snapshot: RepoSnapshot, id: string, n: number, repo: string | undefined, dir: string): string | undefined {
  for (const record of recordsOf(root, snapshot, id, n, repo)) {
    const found = commitOf(dir, record.sha);
    if (found !== undefined) return found;
  }
  if (sliceHomeOf(snapshot, id, n)?.previous !== undefined) return undefined;
  const plan = workOf(snapshot, id)?.plan;
  const baselines = plan?.repoBaselines;
  const named = repo === undefined ? plan?.baseline : baselines !== undefined && Object.hasOwn(baselines, repo) ? baselines[repo] : undefined;
  return named === undefined || !isSha(named) ? undefined : commitOf(dir, named);
}

/**
 * Whether the branch tip `tip` (a ref or a sha of `dir`) starts at `start`, the commit the slice is expected to start at: `yes` when `start` is an ancestor of the tip (or the tip itself), `no` when git shows it is not,
 * and `unknown` with no start or when git cannot say (a start the clone lacks, a clone git cannot read). A branch of another ticket with the same id has a history of its own, so it is `no`; `unknown` is never a reason to
 * refuse, adopt, delete or hide anything, so a ticket with no record keeps the behaviour it always had.
 */
export function branchIsSlice(dir: string, tip: string, start: string | undefined): 'yes' | 'no' | 'unknown' {
  if (start === undefined || !FULL_SHA.test(start)) return 'unknown';
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', '--end-of-options', start, tip], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    return 'yes';
  } catch (e) {
    return (e as { status?: unknown }).status === 1 ? 'no' : 'unknown';
  }
}

/**
 * `sha` with the commits that only record a slice in this ticket's records taken off the top. Each has one parent and touches nothing but this ticket's records (`slices/<key>.md`, or its ledger.md, where an earlier build
 * wrote the lines, still read), and is one of two kinds: a commit accord made (one file, a subject accord renders for a record, `slice_start` or `slice_pr`, read through `isSliceRecordSubject`, the old `accord: <id>` too), or a
 * person's commit that only takes pull request lines out (the step a refused link prints, under any subject). Such a commit is made here and not pushed, so it is in no pull request yet and the head cannot be asked to hold
 * it; every other commit stays the tip's.
 */
function withoutOwnRecords(dir: string, config: RepoSnapshot['config'], id: string, sha: string): string {
  const ledger = `accord/tickets/${id}/ledger.md`;
  const read = (args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let tip = sha;
  for (let step = 0; step < 50; step++) {
    try {
      const [parents = '', subject = ''] = read(['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%P%n%s', tip]).split('\n');
      const parent = parents.trim();
      if (!FULL_SHA.test(parent)) return tip;
      const files = read(['diff-tree', '--no-commit-id', '--name-only', '-r', tip]).split('\n').filter((f) => f !== '');
      if (files.length === 0 || !files.every((f) => f === ledger || SLICE_RECORD_FILE.exec(f)?.[1] === id)) return tip;
      const accords = files.length === 1 && isSliceRecordSubject(config, id, subject);
      // a file that was added or deleted cannot be read on both sides: git fails, and the commit stays
      if (!accords && !files.every((f) => dropsOnlyPrLines(read(['cat-file', 'blob', `${parent}:${f}`]), read(['cat-file', 'blob', `${tip}:${f}`])))) return tip;
      tip = parent;
    } catch {
      return tip;
    }
  }
  return tip;
}

/**
 * Whether the pull request whose head commit is `head` holds slice `n` of ticket `id` (of repository `repo`, or of this one), with the reason. The head is made resolvable first: when the clone lacks it and
 * `options.fetch` is not false, `options.pr`'s `refs/pull/<n>/head` is fetched from origin and must be that commit; otherwise the verdict is `unknown`.
 */
export function sliceHolds(root: string, snapshot: RepoSnapshot, id: string, n: number, head: string, repo?: string, options: HoldsOptions = {}): SliceHolds {
  try {
    if (!FULL_SHA.test(head)) return { verdict: 'unknown', why: 'the pull request head is no full commit sha' };
    const dir = repo === undefined ? root : cloneOf(root, snapshot, repo, options.find);
    if (dir === undefined) return { verdict: 'unknown', why: `no clone of ${repo} on this machine` };
    if (commitOf(dir, head) !== head) {
      const fetched = options.fetch === false || options.pr === undefined ? undefined : fetchPullHead(dir, options.pr, { refresh: options.refresh === true });
      if (fetched !== head) {
        const how = options.pr === undefined ? '' : `: fetch it with git fetch origin +refs/pull/${options.pr}/head:refs/accord/pull/${options.pr}`;
        return { verdict: 'unknown', why: `its head ${head.slice(0, 12)} is not in ${repo === undefined ? 'this clone' : `the ${repo} clone`}${how}` };
      }
    }
    const start = recordedStart(root, snapshot, id, n, repo, dir);
    const tip = sliceTipOf(root, snapshot, id, n, options.find ?? {});
    const branch = tip !== undefined && tip.source === 'branch' ? tip : undefined;
    if (start !== undefined && !holdsStart(dir, start, head)) {
      return { verdict: 'not', why: start === head ? `its head is the commit slice ${n} starts at, so it holds none of the slice` : `its head does not descend from the commit slice ${n} starts at (${start.slice(0, 12)})` };
    }
    if (branch !== undefined) {
      for (const own of [branch.sha, ...(branch.other === undefined ? [] : [branch.other])]) {
        const sha = withoutOwnRecords(dir, snapshot.config, id, own);
        if (sha !== head && !isAncestor(dir, sha, head)) return { verdict: 'not', why: `its head does not contain the tip of slice ${n}'s branch (${sha.slice(0, 12)})` };
      }
    }
    if (start === undefined && branch === undefined) return { verdict: 'unknown', why: 'no recorded start and no slice branch in this clone' };
    return { verdict: 'holds', why: '' };
  } catch {
    return { verdict: 'unknown', why: 'git could not answer' };
  }
}

/** `sliceHolds` without the reason: `holds`, `not` or `unknown`. */
export function prHoldsSlice(root: string, snapshot: RepoSnapshot, id: string, n: number, head: string, repo?: string, options: HoldsOptions = {}): Holds {
  return sliceHolds(root, snapshot, id, n, head, repo, options).verdict;
}
