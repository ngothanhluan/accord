// Phase 15 D-06, D-10: where a slice starts and how large it is. The size is measured from the slice's own branch over its base (`sliceRange`, review C-WR-05); `sliceStart` below is the
// start `accord anchor` and `accord review-package` print and diff from. Phase 08.9.3 D-14: where a slice lives, and which slice is its previous one, is core's `sliceHome`; a slice of another repository is read in that
// repository's clone. A slice's start is read from its committed record first, then the previous slice's live branch, then that slice's pull request head, then the default branch (`sliceStartOf` says which and
// warns on the last); slice 1 starts at the plan's `baseline:`. The size is `git diff --numstat` from that start, left to the pure
// `sliceSizeOf` to count; the files accord itself renders and the lockfiles are not counted (Ruling R13). Every failure is "no answer" (undefined): the callers warn about nothing they could not measure.
import { execFileSync } from 'node:child_process';
import { DEFAULT_BRANCH_TEMPLATE, isSha, prOf, renderBranch, sliceHome, sliceSizeOf, startOf, trackerKeyOf, workOf } from '@accord-dev/accord-core';
import type { NumstatLine, RepoSnapshot, SkillFile, SliceHome, SliceSize } from '@accord-dev/accord-core';
import { defaultRefOf } from './fs.js';
import { fetchPullHead } from './pull-ref.js';
import { resolveRepo } from './repos.js';
import { readSlices } from './slices.js';

/** The lockfiles of the usual package managers, by file name at any depth: never a reviewer's reading. */
const LOCKFILES: ReadonlySet<string> = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'Cargo.lock', 'poetry.lock', 'Pipfile.lock', 'go.sum', 'composer.lock', 'Gemfile.lock',
]);

const git = (root: string, args: string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

/** The first commit a name or sha resolves to, as a full sha, or undefined. */
export function commitOf(root: string, ref: string): string | undefined {
  try {
    return git(root, ['rev-parse', '--verify', '-q', ref + '^{commit}']).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The claim branch of a ticket the way `accord worktree` names it: the one the loader found, else the template's name. */
function claimBranchOf(snapshot: RepoSnapshot, id: string): string {
  if (snapshot.claimBranches !== undefined && Object.hasOwn(snapshot.claimBranches, id)) return snapshot.claimBranches[id];
  const own = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter : undefined;
  const key = trackerKeyOf(snapshot.config, own?.tracker, id);
  return renderBranch(
    snapshot.claimTemplate ?? DEFAULT_BRANCH_TEMPLATE,
    { id, ...(own?.title === undefined ? {} : { title: own.title }), ...(own?.change === undefined ? {} : { change: own.change }), ...(key === undefined ? {} : { key }) },
    snapshot.config,
  );
}

/**
 * The slices core's `sliceHome` reads for slice `n` of ticket `id`: the plan's, and a slice number the plan does not list is taken as a slice of this repository, so a slice branch of a plan without `## Slice` sections
 * (slices 1 to n then) or one the plan lost is answered as in Phase 15. Empty for a number that could not name a slice.
 */
function slicesFor(snapshot: RepoSnapshot, id: string, n: number): { n: number; repo?: string }[] {
  if (!Number.isInteger(n) || n < 1 || n > 99) return [];
  const planned = workOf(snapshot, id)?.plan?.slices ?? [];
  if (planned.length > 0) return planned.some((s) => s.n === n) ? planned : [...planned, { n }];
  return Array.from({ length: n }, (_, i) => ({ n: i + 1 }));
}

/** Phase 08.9.3 D-14: where slice `n` of ticket `id` lives; `claim` is the ticket's claim branch when the caller knows it. */
export function sliceHomeOf(snapshot: RepoSnapshot, id: string, n: number, claim: string = claimBranchOf(snapshot, id)): SliceHome | undefined {
  return sliceHome(slicesFor(snapshot, id, n), n, { id, claim });
}

/** How a clone is looked for: the options of `resolveRepo`. `{ scan: false, store: false }` is for a hook or a display, which never searches the parent folder and never writes the stored paths (T-08.9.3-06). */
export type Find = { scan?: boolean; store?: boolean };

/** The clone of another repository on this machine, or undefined when there is none (not declared, not found, refused): no size or start is claimed that nobody measured. */
export function cloneOf(root: string, snapshot: RepoSnapshot, repo: string, find: Find = {}): string | undefined {
  const resolved = resolveRepo(root, snapshot.config, repo, find);
  return 'refused' in resolved ? undefined : resolved.path;
}

/** Where a slice's start was read from: the committed ledger line, the local index an older accord wrote, the previous slice's live branch, its pull request head, or the default branch (the fallback, with a warning). */
export type StartSource = 'record' | 'index' | 'branch' | 'pull' | 'default';

export interface SliceStartRead {
  sha: string;
  source: StartSource;
  /** One line for the caller to print; set only when nothing but the default branch could say where the slice starts. */
  warning?: string;
}

/** The merge base of two refs of `dir` as a full sha, or undefined when they share no history or either is not there. */
function mergeBase(dir: string, a: string, b: string): string | undefined {
  try {
    return git(dir, ['merge-base', a, b]).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** `tip`'s merge base with `commit`; with no tip (a slice branch not cut yet) the commit itself, which is where the branch will be cut. */
const meet = (dir: string, tip: string | undefined, commit: string): string | undefined => (tip === undefined ? commit : mergeBase(dir, tip, commit));

/**
 * The previous slice's branch as far along as it is known: this clone's copy and origin's copy are both read, and the one further along wins (origin's when the local one is its ancestor, a person's
 * unpushed commits when it is the other way round), so a teammate's push the local branch never fetched cannot hide. When the two diverged the earlier of their meeting points is taken, which counts more files, not fewer.
 */
function liveMeet(dir: string, tip: string | undefined, branch: string): string | undefined {
  const found = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`].map((ref) => commitOf(dir, ref)).filter((c): c is string => c !== undefined).map((c) => meet(dir, tip, c));
  const points = found.filter((c): c is string => c !== undefined);
  if (points.length === 0) return undefined;
  return points.reduce((a, b) => (a === b || isAncestor(dir, b, a) ? a : isAncestor(dir, a, b) ? b : (mergeBase(dir, a, b) ?? a)));
}

/** One short name for a default ref in a warning: `origin/main`, not `refs/remotes/origin/main`. */
const shortRef = (ref: string): string => ref.replace(/^refs\/(?:remotes|heads)\//, '');

/**
 * Where slice `n` (>= 2 of its repository, so it has a previous slice) starts, read inside `dir`, in this order: the recorded start (the committed ledger line, else the local index), taken as its merge base with
 * `tip` (the slice's own branch, HEAD for this repository), and moved later only to the merge base with the previous slice's live branch when that point descends from the record, so a same-named branch of a sibling
 * ticket cannot move it and a fix merged in from the previous slice is not counted as this slice's; with no record, the live previous branch; then the previous slice's pull request head, fetched from origin; then the
 * default branch with a warning. Each step that cannot say falls to the next. A start is never later than the true one: the fallbacks over-report.
 */
function startFromHistory(dir: string, tip: string | undefined, n: number, previous: { branch: string; pr?: number }, records: { sha: string; source: 'record' | 'index' }[]): SliceStartRead | undefined {
  for (const record of records) {
    const recorded = commitOf(dir, record.sha);
    const base = recorded === undefined ? undefined : meet(dir, tip, recorded);
    if (base === undefined) continue;
    const live = liveMeet(dir, tip, previous.branch);
    return { sha: live !== undefined && live !== base && isAncestor(dir, base, live) ? live : base, source: record.source };
  }
  const live = liveMeet(dir, tip, previous.branch);
  if (live !== undefined) return { sha: live, source: 'branch' };
  const head = previous.pr === undefined ? undefined : fetchPullHead(dir, previous.pr);
  const fromPull = head === undefined ? undefined : meet(dir, tip, head);
  if (fromPull !== undefined) return { sha: fromPull, source: 'pull' };
  const def = defaultRefOf(dir);
  const fromDefault = def === undefined ? undefined : meet(dir, tip, commitOf(dir, def) ?? def);
  if (def === undefined || fromDefault === undefined) return undefined;
  return {
    sha: fromDefault,
    source: 'default',
    warning: `warning: slice ${n}'s start is not recorded and its previous branch and pull request cannot be read; every change since ${shortRef(def)} is counted as this slice's`,
  };
}

/** The starts written for slice `n` of `repo` (or of this repository), best first: the ledger's line when the lines agree, then the index an older accord kept in this clone. */
export function recordsOf(root: string, snapshot: RepoSnapshot, id: string, n: number, repo: string | undefined): { sha: string; source: 'record' | 'index' }[] {
  const out: { sha: string; source: 'record' | 'index' }[] = [];
  const slices = workOf(snapshot, id)?.ledger?.slices;
  const held = slices === undefined ? undefined : startOf(slices, n, repo);
  if (held !== undefined && 'sha' in held) out.push({ sha: held.sha, source: 'record' });
  const entry = readSlices(root).find((e) => e.id === id && e.n === n && e.repo === repo);
  if (entry !== undefined) out.push({ sha: entry.start, source: 'index' });
  return out;
}

/**
 * The start of a slice of another repository, read in that repository's clone: the first slice there starts at the plan's `baseline_<repo>` (a commit of the clone), a later one as `startFromHistory` reads it, with
 * the slice's own branch there as the tip, or, when that branch is not cut yet, the point where it will be cut.
 */
function otherStart(root: string, snapshot: RepoSnapshot, id: string, home: SliceHome & { repo: string }, find: Find): SliceStartRead | undefined {
  const dir = cloneOf(root, snapshot, home.repo, find);
  if (dir === undefined) return undefined;
  if (home.previous === undefined) {
    const baselines = workOf(snapshot, id)?.plan?.repoBaselines;
    const sha = baselines !== undefined && Object.hasOwn(baselines, home.repo) ? baselines[home.repo] : undefined;
    const found = sha === undefined || !isSha(sha) ? undefined : commitOf(dir, sha);
    return found === undefined ? undefined : { sha: found, source: 'record' };
  }
  const slices = workOf(snapshot, id)?.ledger?.slices;
  const pr = slices === undefined ? undefined : prOf(slices, home.previous.n, home.previous.repo);
  return startFromHistory(dir, branchRef(dir, home.branch), home.n, { branch: home.previous.branch, ...(pr === undefined ? {} : { pr }) }, recordsOf(root, snapshot, id, home.n, home.repo));
}

/**
 * Where slice `n` of ticket `id` starts and how that was read (`StartSource`), or undefined when git cannot say (no clone, no baseline, no history at all). The first slice of this repository (the claim branch's): the
 * plan's `baseline:`. A later slice: `startFromHistory`, with HEAD as the tip; the only fallback past the records, the branches and the pull request is the default branch, with `warning` set. A slice of another repository
 * is read in that repository's clone (`otherStart`); `find` says how that clone is looked for (a hook passes `{ scan: false, store: false }`).
 */
export function sliceStartOf(root: string, snapshot: RepoSnapshot, id: string, n: number, find: Find = {}): SliceStartRead | undefined {
  try {
    const home = sliceHome(slicesFor(snapshot, id, n), n, { id, claim: claimBranchOf(snapshot, id) });
    if (home === undefined) return undefined;
    if (home.repo !== undefined) return otherStart(root, snapshot, id, { ...home, repo: home.repo }, find);
    if (home.previous === undefined) {
      const baseline = workOf(snapshot, id)?.plan?.baseline;
      const found = baseline === undefined ? undefined : commitOf(root, baseline);
      return found === undefined ? undefined : { sha: found, source: 'record' };
    }
    const slices = workOf(snapshot, id)?.ledger?.slices;
    const pr = slices === undefined ? undefined : prOf(slices, home.previous.n, home.previous.repo);
    return startFromHistory(root, 'HEAD', n, { branch: home.previous.branch, ...(pr === undefined ? {} : { pr }) }, recordsOf(root, snapshot, id, n, undefined));
  } catch {
    return undefined;
  }
}

/** The commit slice `n` of ticket `id` starts at, as a full sha (`sliceStartOf`'s answer without the way it was read), or undefined when git cannot say. */
export function sliceStart(root: string, snapshot: RepoSnapshot, id: string, n: number, find: Find = {}): string | undefined {
  return sliceStartOf(root, snapshot, id, n, find)?.sha;
}

/** Where an earlier slice ended: its branch (`branch`) or, once the branch is gone, its pull request head (`pull`). `other` is the second branch copy when this clone's and origin's copies diverged, so a reader can count both. */
export interface SliceTip {
  sha: string;
  source: 'branch' | 'pull';
  other?: string;
}

/**
 * The tip of slice `k` of ticket `id` as a full sha, or undefined when nothing says: the slice's branch as far along as it is known (this clone's copy, or origin's when the local one is its ancestor or absent; when the
 * two diverged the local one with the other in `other`), else the head of the slice's pull request, taken from the ledger's `pr` line and fetched from origin into `refs/accord/pull/<n>`. A slice of another repository is
 * read in that repository's clone. The pull request head outlives a deleted branch and a squash or rebase merge, which is why it is the second source.
 */
export function sliceTipOf(root: string, snapshot: RepoSnapshot, id: string, k: number, find: Find = {}): SliceTip | undefined {
  try {
    const home = sliceHomeOf(snapshot, id, k);
    if (home === undefined) return undefined;
    const dir = home.repo === undefined ? root : cloneOf(root, snapshot, home.repo, find);
    if (dir === undefined) return undefined;
    const local = commitOf(dir, `refs/heads/${home.branch}`);
    const remote = commitOf(dir, `refs/remotes/origin/${home.branch}`);
    if (local !== undefined && remote !== undefined && local !== remote) {
      if (isAncestor(dir, local, remote)) return { sha: remote, source: 'branch' };
      return isAncestor(dir, remote, local) ? { sha: local, source: 'branch' } : { sha: local, source: 'branch', other: remote };
    }
    const found = local ?? remote;
    if (found !== undefined) return { sha: found, source: 'branch' };
    const slices = workOf(snapshot, id)?.ledger?.slices;
    const pr = slices === undefined ? undefined : prOf(slices, k, home.repo);
    const head = pr === undefined ? undefined : fetchPullHead(dir, pr);
    return head === undefined ? undefined : { sha: head, source: 'pull' };
  } catch {
    return undefined;
  }
}

/** `git diff --numstat -z` text as lines: `<added>\t<deleted>\t<path>\0` each; a binary file is `-\t-` and counts 0. */
function parseNumstat(text: string): NumstatLine[] {
  const out: NumstatLine[] = [];
  for (const record of text.split('\0')) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(record);
    if (m !== null) out.push({ added: m[1] === '-' ? 0 : Number(m[1]), deleted: m[2] === '-' ? 0 : Number(m[2]), path: m[3] });
  }
  return out;
}

/** A local branch of that name, else origin's copy (as in CI, where only the remote ref exists), as a ref name; undefined when neither resolves. */
export function branchRef(root: string, name: string): string | undefined {
  return [`refs/heads/${name}`, `refs/remotes/origin/${name}`].find((ref) => commitOf(root, ref) !== undefined);
}

export const isAncestor = (root: string, ancestor: string, of: string): boolean => {
  try {
    git(root, ['merge-base', '--is-ancestor', ancestor, of]);
    return true;
  } catch {
    return false;
  }
};

/**
 * What a reviewer of slice `n`'s pull request reads, as the two ends of a `base...tip` diff (review C-WR-05). The tip is slice n's own branch (the claim branch for slice 1, this clone's copy, else origin's), HEAD only when that branch
 * is not there, so a run from another slice's checkout measures the slice it was asked about. The base is the branch the pull request stacks on: the default branch for slice 1 (the plan's `baseline:` only when there is none), the branch of slice n-1 for
 * slice n, and the default branch once slice n-1 is merged into it. The diff is three-dot, from the merge base, so what the default branch gained after the fork and was merged into the slice branch is not counted. Undefined when git
 * cannot say: no default branch and no baseline for slice 1, or no slice start at all. When slice n-1's branch is gone (merged and deleted), the base is where slice n starts (`sliceStartOf`: its record, slice n-1's pull request
 * head, then the default branch), and `warning` carries the line that says when only the default branch could be used.
 * Phase 08.9.3 D-14: "the claim branch for slice 1" and "slice n-1" are the slice's home and its previous slice of the SAME repository (`sliceHome`). A slice of another repository is read in that repository's clone: its own
 * branch there (no HEAD fallback, since the checkout is of this repository), over that clone's default branch for the first slice there and over the previous slice's branch after; no clone gives undefined.
 */
export function sliceRange(root: string, snapshot: RepoSnapshot, id: string, n: number): { base: string; tip: string; warning?: string } | undefined {
  const found = rangeIn(root, snapshot, id, n);
  return found === undefined ? undefined : { base: found.base, tip: found.tip, ...(found.warning === undefined ? {} : { warning: found.warning }) };
}

/** `sliceRange` with the folder git must run in: this checkout, or the clone of the slice's repository. */
function rangeIn(root: string, snapshot: RepoSnapshot, id: string, n: number): { dir: string; base: string; tip: string; warning?: string } | undefined {
  try {
    const home = sliceHome(slicesFor(snapshot, id, n), n, { id, claim: claimBranchOf(snapshot, id) });
    if (home === undefined) return undefined;
    const other = home.repo !== undefined;
    const dir = home.repo === undefined ? root : cloneOf(root, snapshot, home.repo);
    if (dir === undefined) return undefined;
    const tip = branchRef(dir, home.branch) ?? (other ? undefined : 'HEAD');
    if (tip === undefined) return undefined;
    const def = defaultRefOf(dir);
    if (home.previous === undefined) {
      if (def !== undefined) return { dir, base: def, tip };
      const baseline = sliceStart(root, snapshot, id, n);
      return baseline === undefined ? undefined : { dir, base: baseline, tip };
    }
    const previous = branchRef(dir, home.previous.branch);
    if (previous === undefined) {
      // the previous slice's branch is gone: the slice is measured from where it started, which for a repository slice is read in that repository's clone
      const start = sliceStartOf(root, snapshot, id, n);
      return start === undefined ? undefined : { dir, base: start.sha, tip, ...(start.warning === undefined ? {} : { warning: start.warning }) };
    }
    return { dir, base: def !== undefined && isAncestor(dir, previous, def) ? def : previous, tip };
  } catch {
    return undefined;
  }
}

/**
 * The measured size of slice `n` of `id`: what its own branch adds over its base (`sliceRange`), with the ticket records, the files `accord skills sync` renders and the lockfiles left out; undefined when the range is unknown or git
 * fails, so no warning is made from a number nobody measured. `rendered` is the lazy list of copies accord writes (`renderedFilesOf` of the config): a loader imports no command, so the caller hands it over.
 */
export function gitSliceSize(root: string, snapshot: RepoSnapshot, id: string, n: number, rendered: () => SkillFile[]): (SliceSize & { n: number }) | undefined {
  const range = rangeIn(root, snapshot, id, n);
  if (range === undefined) return undefined;
  try {
    // the copies accord renders are this repository's files; the same names in another repository's clone are that repository's own
    const copies = new Set(range.dir === root ? rendered().map((f) => f.path) : []);
    const text = git(range.dir, ['diff', '--numstat', '--no-renames', '-z', `${range.base}...${range.tip}`, '--']);
    const excluded = (path: string): boolean => copies.has(path) || LOCKFILES.has(path.slice(path.lastIndexOf('/') + 1));
    return { n, ...sliceSizeOf(parseNumstat(text), excluded) };
  } catch {
    return undefined;
  }
}
