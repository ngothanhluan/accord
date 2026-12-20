// GitHub #523 (item 3): which earlier slices a later slice changes. A fix for slice 1's code that lands on slice 2 leaves slice 1's pull request unchanged and nothing re-checks slice 1, so the host reads, for slice n of a sliced ticket,
// the files slice n's own diff changes (from its start to HEAD) and, for each earlier slice k of this repository, the files k delivered (from k's start to k's tip), and keeps the intersection. A path that is a ticket record or one of
// the config's `generated:` paths is not a file k delivered. `merged` says whether k's tip is already an ancestor of the default ref (a git proxy: a squash merge leaves it false). k's tip is its branch or, once that is gone, its pull request head
// (`sliceTipOf`); when neither can be read every file slice n changes counts as touching k and the fact carries one warning, so the delivered set is never smaller than what k changed. An error is left for a slice with no home,
// a start no source gives and a failing git call, and the readers then treat every earlier slice as touched (fail closed). The fact costs one diff per earlier slice and is read only by `accord review-package` on a slice branch and by `accord gate done` for slice n of 2 or more; nothing here writes and no
// `gh` runs.
import { execFileSync } from 'node:child_process';
import { claimPinBefore, isSha, matches, SLICE_CHECKS_FROM, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { defaultRefOf } from './fs.js';
import { isRecordPath, why } from './package-diff.js';
import { withSliceRounds } from './slice-rounds.js';
import { sliceHomeOf, sliceStart, sliceStartOf, sliceTipOf } from './slice-size.js';

/**
 * One earlier slice the later slice changes: its number, the files, and whether its tip is already on the default branch. `round` is the record index (1-based, every cycle) of the first recorded round of the slice in work whose
 * head already changes those files, which is the round whose package read the change and so the round the slice-integration lens is asked of; absent when only commits after the last recorded round change them.
 */
export interface Touched {
  slice: number;
  files: string[];
  merged: boolean;
  round?: number;
}

/** A hook or a display never searches the parent folder or writes the stored paths; a slice of another repository is not read here at all. */
const NO_FIND = { scan: false, store: false } as const;

/** The changed paths of `git diff --name-only <range>`, NUL-separated and unrenamed, so a name with a newline or a space is one path. */
function changedPaths(root: string, range: string): string[] {
  const text = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', range, '--'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  return text.split('\0').filter((p) => p !== '');
}

/** True when `ancestor` is `of` or an ancestor of it; only exit 0 of `git merge-base --is-ancestor` means yes. */
function isAncestor(root: string, ancestor: string, of: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, of], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return true;
  } catch {
    return false;
  }
}

/**
 * The earlier slices of this repository that slice `n` of ticket `id` changes the delivered files of, in slice order, or `{ error }` when git cannot read a range (no branch of an earlier slice, no start, a failing diff). A
 * slice of another repository is built in that repository's clone, so it is neither the slice asked about nor an earlier slice counted. Each is measured at HEAD (what the package lists) and placed at the first recorded round of
 * slice `n` whose own head, from the slice's start, already changes one of those files (`round`): the round after the `before` rounds of earlier slices that the record counts, so a fix that touches an earlier slice's file in a later
 * round is asked of that round, whose range holds it. An earlier slice whose branch and pull request head cannot be read has every file slice `n` changes counted as touching it, and a line saying so is pushed onto `warnings`.
 * The caller decides whether the fact applies (`withSliceTouched`).
 */
export function sliceTouched(root: string, snapshot: RepoSnapshot, id: string, n: number, warnings: string[] = []): { error: string } | Touched[] {
  try {
    const earlier = (workOf(snapshot, id)?.plan?.slices ?? []).filter((s) => s.repo === undefined && s.n < n).sort((a, b) => a.n - b.n);
    if (earlier.length === 0) return [];
    const generated = snapshot.config?.generated ?? [];
    const keep = (path: string): boolean => !isRecordPath(path) && !generated.some((entry) => matches(entry, path));
    const startN = sliceStart(root, snapshot, id, n, NO_FIND);
    if (startN === undefined) return { error: `git cannot say where slice ${n} starts` };
    const mine = new Set(changedPaths(root, `${startN}...HEAD`).filter(keep));
    // the heads of the recorded rounds of this slice (the rounds after the `before` ones of earlier slices), each with the files the slice has changed up to it; read lazily and once
    const rec = workOf(snapshot, id)?.rounds;
    const before = withSliceRounds(root, snapshot, id, n).sliceRounds?.[id];
    const heads = rec === undefined || rec.version !== 2 || before === undefined || 'error' in before ? [] : rec.cycles.flatMap((c) => c.rounds.map((r) => r.head)).map((head, i) => ({ head, j: i + 1 })).filter((r) => r.j > before.before);
    const upTo = new Map<number, Set<string>>();
    const mineAt = (r: { head: string | undefined; j: number }): Set<string> => {
      let got = upTo.get(r.j);
      if (got === undefined) {
        if (r.head === undefined || !isSha(r.head)) throw new Error(`round ${r.j} of review.md has no head git can read`);
        got = new Set(changedPaths(root, `${startN}...${r.head}`).filter(keep));
        upTo.set(r.j, got);
      }
      return got;
    };
    const def = defaultRefOf(root);
    const out: Touched[] = [];
    for (const { n: k } of earlier) {
      if (sliceHomeOf(snapshot, id, k) === undefined) return { error: `slice ${k} has no place in the plan` };
      const tip = sliceTipOf(root, snapshot, id, k, NO_FIND);
      let delivered: Set<string>;
      if (tip === undefined) {
        // nothing says where slice k ended: what slice n changes is taken as touching it, which can only report more, never less
        delivered = mine;
        if (mine.size > 0) warnings.push(`slice ${k}'s branch and pull request cannot be read; every file this slice changes is counted as touching it`);
      } else {
        const startK = sliceStart(root, snapshot, id, k, NO_FIND);
        if (startK === undefined) return { error: `git cannot say where slice ${k} starts` };
        // two diverged copies of the branch are both read, so neither hides the other's files
        delivered = new Set([tip.sha, ...(tip.other === undefined ? [] : [tip.other])].flatMap((end) => changedPaths(root, `${startK}...${end}`).filter(keep)));
      }
      const files = [...delivered].filter((p) => mine.has(p)).sort();
      if (files.length === 0) continue;
      const first = heads.find((r) => [...mineAt(r)].some((p) => delivered.has(p)));
      out.push({ slice: k, files, merged: tip !== undefined && def !== undefined && isAncestor(root, tip.sha, def), ...(first === undefined ? {} : { round: first.j }) });
    }
    return out;
  } catch (e) {
    return { error: why(e) };
  }
}

/**
 * `snapshot` with `sliceTouched[id]` set for slice `n`, or `snapshot` itself when the fact does not apply: a ticket that is not lane M, L or P, one claimed before SLICE_CHECKS_FROM (the caller passes the snapshot with its claim
 * facts), a plan with fewer than two slices, a slice `n` below 2, one the plan does not list and one of another repository. Core reads the fact through `sliceScope`; `accord review-package` prints it.
 */
export function withSliceTouched(root: string, snapshot: RepoSnapshot, id: string, n: number | undefined): RepoSnapshot {
  if (n === undefined || !Number.isInteger(n) || n < 2 || !Object.hasOwn(snapshot.tickets, id)) return snapshot;
  const lane = snapshot.tickets[id].frontmatter?.lane;
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || claimPinBefore(snapshot, id, SLICE_CHECKS_FROM)) return snapshot;
  const slices = workOf(snapshot, id)?.plan?.slices ?? [];
  const own = slices.find((s) => s.n === n);
  if (slices.length < 2 || own === undefined || own.repo !== undefined) return snapshot;
  const warnings: string[] = [];
  const found = sliceTouched(root, snapshot, id, n, warnings);
  const fact = 'error' in found ? found : { n, touched: found, ...(warnings.length === 0 ? {} : { warnings }) };
  return { ...snapshot, sliceTouched: { ...snapshot.sliceTouched, [id]: fact } };
}

/**
 * The warnings reading the earlier slices of slice `n` made, as plain texts, each once: the ones the touched fact carries (a slice that could not be read counts every file as touching it) and the one of the start of the
 * slice in work (nothing but the default branch could say where it starts). Empty when the fact does not apply to the ticket. The commands that read the fact print them; they change no verdict and no exit code.
 */
export function sliceWarnings(root: string, snapshot: RepoSnapshot, id: string, n: number | undefined, fact: NonNullable<RepoSnapshot['sliceTouched']>[string] | undefined): string[] {
  if (n === undefined || fact === undefined) return [];
  const own = 'error' in fact ? [] : (fact.warnings ?? []);
  const start = sliceStartOf(root, snapshot, id, n, NO_FIND)?.warning;
  return [...new Set([...own, ...(start === undefined ? [] : [start])].map((text) => text.replace(/^warning:\s*/i, '')))];
}
