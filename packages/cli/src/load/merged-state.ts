// Phase 15 D-17, D-21, D-29: what git says about a ticket's code being merged, for the dashboard's one picture of the repository. Everything here is read from git and never written:
// no file, no ref, no record is touched. A git failure always reads as "not merged" (unknown is never merged), so a ticket is never hidden from the group it belongs to by a failed call.
// A leaf module (no import of load/fs.ts), so the loader and `accord worktree` both import it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { progressOf } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';

/** The five records of a ticket, as repository paths: its file, then its plan, ledger, review and verification. */
export const recordPaths = (id: string): string[] => [
  'accord/tickets/' + id + '.md',
  ...['plan', 'ledger', 'review', 'verification'].map((n) => 'accord/tickets/' + id + '/' + n + '.md'),
];

const git = (root: string, args: string[], input?: string): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...(input === undefined ? {} : { input }) });

const lines = (rows: readonly string[]): string => rows.map((r) => r + '\n').join('');

/** The most changed paths `blobsOnRef` looks up, one `git log` each. */
const BLOB_PATHS_MAX = 200;

/** The most earlier commits of a branch that are judged; a branch with more is kept. */
const STATES_MAX = 1000;

/** The paths that differ between two commits or trees. No setting hides one: not `ignore` of a submodule, not `diff.relative`. */
const differing = (root: string, from: string, to: string): string[] =>
  git(root, ['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', '--no-relative', from, to, '--']).split('\0').filter((n) => n !== '');

/** One commit as `git log` printed it: its parents, and one list of changed paths for each parent it differs from (a parent it equals has no list). */
interface Commit {
  parents: string[];
  changed: string[][];
}

/** The commits of `revs` by sha, newest first. A failed git call throws. */
function commitPaths(root: string, revs: readonly string[]): Map<string, Commit> {
  // `separate` by name: `log.diffMerges` changes what `-m` means. `--root` keeps the paths of a parentless commit under `log.showRoot=false`.
  const out = git(root, ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--diff-merges=separate', '--name-only', '--no-renames', '--ignore-submodules=none', '-z', '--format=%x01%H %P', '--root', '--no-relative', ...revs, '--']);
  const commits = new Map<string, Commit>();
  let paths: string[] | undefined;
  let first = false;
  for (const field of out.split('\0')) {
    // a header is \x01, the sha, a space and the parents; a merge has one per parent it differs from, in the order of its parents
    const header = field.startsWith('\x01') ? /^([0-9a-f]{40,64}) ([0-9a-f ]*)$/.exec(field.slice(1)) : null;
    if (header !== null) {
      const commit = commits.get(header[1]) ?? { parents: header[2].split(' ').filter((p) => p !== ''), changed: [] };
      commits.set(header[1], commit);
      paths = [];
      commit.changed.push(paths);
      first = true;
    } else if (field !== '' && paths !== undefined) {
      // the first path of a block stands behind a line break
      paths.push(first ? field.slice(1) : field);
      first = false;
    }
  }
  return commits;
}

/** The paths a commit itself changed: of a merge only those that differ from every parent, so what an update from main brought is not one. */
function ownPaths(c: Commit): string[] {
  if (c.changed.length < c.parents.length) return [];
  const [head = [], ...rest] = c.changed;
  const others = rest.map((l) => new Set(l));
  return head.filter((p) => others.every((o) => o.has(p)));
}

/**
 * The paths the commits of `vc..tip` changed, also one a later commit put back. With `vc` on the first-parent line of `tip` a merge counts against its
 * first parent only: against the other side it also lists what the branch did before `vc`. A merge that equals its first parent is listed against the
 * other side alone, which only adds paths. A failed git call throws.
 */
export function pathsSince(root: string, vc: string, tip: string): Set<string> {
  const commits = commitPaths(root, [vc + '..' + tip]);
  let on: string | undefined = tip;
  while (on !== undefined && commits.has(on)) on = commits.get(on)?.parents[0];
  const firstOnly = on === vc;
  return new Set([...commits.values()].flatMap((c) => (firstOnly ? (c.changed[0] ?? []) : c.changed.flat())));
}

/** The merge bases of `tip` and `ref`, the commits of `tip` that `ref` lacks, and those of them from before the branch took a base in. No merge base throws. */
function branchOf(root: string, tip: string, ref: string): { bases: string[]; commits: Map<string, Commit>; early: string[] } {
  const bases = git(root, ['merge-base', '--all', ref, tip]).split('\n').filter((l) => l !== '');
  const commits = commitPaths(root, [tip, ...bases.map((b) => '^' + b)]);
  // a commit is early when it neither is nor descends from a base; oldest first, so one pass mostly does
  const onBase = new Set(bases);
  const oldestFirst = [...commits].reverse();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [sha, c] of oldestFirst) {
      if (!onBase.has(sha) && c.parents.some((p) => onBase.has(p))) {
        onBase.add(sha);
        grew = true;
      }
    }
  }
  const early = oldestFirst.filter(([sha, c]) => !onBase.has(sha) && c.changed.some((l) => l.length > 0)).map(([sha]) => sha);
  return { bases, commits, early };
}

/**
 * Where the earlier commits of a branch are asked about: a temporary folder the commit texts are written to and `merge-tree` runs from, with no index and
 * no work tree of the repository, so that no merge attribute of the branch (`union`, a driver that keeps one side) chooses for it, and with renames
 * followed whatever is configured. Only loose objects are written to the repository.
 */
function mergeProbe(root: string) {
  const gitDir = git(root, ['rev-parse', '--absolute-git-dir']).trim();
  const folder = mkdtempSync(join(tmpdir(), 'accord-clean-'));
  const at = (name: string): string => join(folder, name).replaceAll('\\', '/');
  let files = 0;
  return {
    /** Writes one commit object for each entry and returns their names in order. */
    commits(list: readonly { tree: string; parent?: string }[]): string[] {
      if (list.length === 0) return [];
      const paths = list.map(({ tree, parent }) => {
        const file = at(String(files++));
        const up = parent === undefined ? '' : `parent ${parent}\n`;
        writeFileSync(file, `tree ${tree}\n${up}author accord <accord@localhost> 0 +0000\ncommitter accord <accord@localhost> 0 +0000\n\nmerge probe\n`);
        return file;
      });
      const made = git(root, ['hash-object', '-t', 'commit', '-w', '--no-filters', '--stdin-paths'], lines(paths)).split('\n').filter((l) => l !== '');
      if (made.length !== list.length) throw new Error('git hash-object answered for another number of files');
      return made;
    },
    /** `git merge-tree --write-tree --stdin`, one merge for each line of `pairs`. */
    merge(flags: readonly string[], pairs: readonly string[]): string {
      return execFileSync('git', ['--git-dir=' + gitDir, '--work-tree=' + folder, '-c', 'core.attributesFile=' + at('attributes'), '-c', 'merge.renames=true', 'merge-tree', '--write-tree', ...flags, '--stdin'], {
        cwd: folder,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_INDEX_FILE: at('index'), GIT_ATTR_SOURCE: undefined },
        input: lines(pairs),
      });
    },
    close(): void {
      try {
        rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        // a folder left in the temporary folder changes no answer
      }
    },
  };
}

/** What an early commit is with main's part in it: that tree, the paths where it differs from the base (in main's names), and the paths the two sides conflict on. */
interface WithMain {
  tree: string;
  moved: string[];
  conflicted: string[];
}

/** Each commit of `early` merged with `base`, and the tree of `tip`. Any answer of another shape or count throws. */
function withMain(root: string, probe: ReturnType<typeof mergeProbe>, base: string, tip: string, early: readonly string[]): { sides: WithMain[]; tipTree: string } {
  const asked = [...early.map((c) => base + ' ' + c), base + ' ' + base, tip + ' ' + tip];
  const fields = probe.merge(['--allow-unrelated-histories', '--no-messages', '--name-only', '-z'], asked).split('\0');
  // each merge answers its status, its tree, each conflicted path and an empty field
  const merged: { tree: string; conflicted: string[] }[] = [];
  for (let i = 0; i < fields.length - 1; i++) {
    const status = fields[i];
    const tree = fields[++i];
    if (!/^[01]$/.test(status) || !/^[0-9a-f]{40,64}$/.test(tree)) throw new Error('git merge-tree answered in another shape');
    const names: string[] = [];
    while (fields[++i] !== '') {
      if (fields[i] === undefined) throw new Error('git merge-tree answered in another shape');
      names.push(fields[i]);
    }
    merged.push({ tree, conflicted: status === '0' ? names : [] });
  }
  if (merged.length !== asked.length) throw new Error('git merge-tree answered for another number of merges');
  const [baseSide, tipSide] = merged.slice(early.length);
  const trees = merged.slice(0, early.length).map((side) => baseSide.tree + ' ' + side.tree);
  // one header, the two trees and a line break, then the paths that differ, each ending with a NUL
  const out = git(root, ['diff-tree', '--stdin', '-r', '-z', '--name-only', '--no-renames', '--ignore-submodules=none'], lines(trees));
  let at = 0;
  const sides = trees.map((pair, i) => {
    if (!out.startsWith(pair + '\n', at)) throw new Error('git diff-tree answered in another shape');
    at += pair.length + 1;
    const moved: string[] = [];
    while (at < out.length && !(i + 1 < trees.length && out.startsWith(trees[i + 1] + '\n', at))) {
      const end = out.indexOf('\0', at);
      if (end < 0) throw new Error('git diff-tree answered in another shape');
      moved.push(out.slice(at, end));
      at = end + 1;
    }
    return { ...merged[i], moved };
  });
  return { sides, tipTree: tipSide.tree };
}

/** A conflicted path by the name it had: merge-tree moves a file that clashes with a folder to `<name>~<commit>`. */
const asideName = (path: string): string => path.replace(/~[0-9a-f]{40,64}(_\d+)?$/, '');

/** Is `path`, or a path under it, among `paths`? */
const holds = (paths: readonly string[], path: string): boolean => paths.some((p) => p === path || p.startsWith(path + '/'));

/**
 * Has the branch `tip` taken back something it had changed, that `ref`, the default branch, still holds changed? Asked when merging the branch would add
 * nothing to `ref`, whose tree is `refTree`: a commit that puts merged work back leaves no change against the merge base, so the merge cannot see it.
 * Each earlier commit of the branch that changed a path `ref` holds otherwise than the tip is asked: does `ref` hold everything the branch did from
 * that commit to its tip? A commit from before the branch took a newer main in is asked with main's part in it (`withMain`), in main's names, so
 * neither what the update brought nor a file main renamed misleads. Where that merge conflicts on a path the tip holds as the base does, the branch
 * gave up its own change there, and merge-tree may have kept either side.
 *
 * Every doubt is `true`, which keeps the branch: no merge base, a failed git call, another shape of answer, several merge bases with work from before
 * them, more than STATES_MAX commits to judge.
 */
export function takesBack(root: string, tip: string, ref: string, refTree: string): boolean {
  let probe: ReturnType<typeof mergeProbe> | undefined;
  try {
    const { bases, commits, early } = branchOf(root, tip, ref);
    const earlier = [...commits].filter(([sha]) => sha !== tip);
    if (earlier.length === 0) return false;
    const open = differing(root, tip, ref);
    if (open.length === 0) return false;
    const opened = new Set(open);
    const touches = (paths: readonly string[]): boolean => paths.some((p) => opened.has(p));
    /** The commits to judge, each with its tree when it is judged with main's part in it. */
    const states = new Map<string, string | undefined>(earlier.filter(([, c]) => touches(c.changed.flat())).map(([sha]) => [sha, undefined]));
    let tipTree = '';
    if (early.length > 0) {
      if (bases.length > 1 || early.length > STATES_MAX) return true;
      probe = mergeProbe(root);
      const main = withMain(root, probe, bases[0], tip, early);
      tipTree = main.tipTree;
      let own: string[] | undefined;
      for (const [i, sha] of early.entries()) {
        const { tree, moved, conflicted } = main.sides[i];
        const clashed = conflicted.map(asideName).filter((p) => holds(open, p));
        if (clashed.length > 0) {
          own ??= differing(root, bases[0], tip);
          if (clashed.some((p) => !holds(own!, p))) return true;
        }
        if (states.has(sha) || touches(moved) || clashed.length > 0) states.set(sha, tree);
      }
    }
    if (states.size === 0) return false;
    if (states.size > STATES_MAX) return true;
    probe ??= mergeProbe(root);
    const judged = [...states];
    // on its own: a commit with `ref`'s tree on the state, merged with the tip; the state is their common ancestor
    const made = probe.commits(judged.map(([sha, tree]) => (tree === undefined ? { tree: refTree, parent: sha } : { tree })));
    // with main's part: the two sides stand on a commit of that tree
    const sides = probe.commits(made.filter((_, i) => judged[i][1] !== undefined).flatMap((parent) => [{ tree: refTree, parent }, { tree: tipTree, parent }]));
    let side = 0;
    const pairs = judged.map(([, tree], i) => (tree === undefined ? made[i] + ' ' + tip : sides[side++] + ' ' + sides[side++]));
    return probe.merge([], pairs) !== `1\0${refTree}\0\0`.repeat(pairs.length);
  } catch {
    return true;
  } finally {
    probe?.close();
  }
}

/**
 * ST-LN-96 t1-ac-5: did the content of every file the branch `tip` changed reach `ref`, the default branch, after the branch left it?
 * This is the proof for a squash or rebase merge whose files `ref` edited again: the merge left the same blobs under other commits, so there is no
 * ancestry to ask about.
 *
 * Proven for a path means: a commit on `ref`'s own line (first parents, a merge compared with its first parent), not already in the branch and
 * descending from the merge base of the two, changed that path to the branch's blob. No rename is followed, so the blob is that path's own.
 * It does not say which commit brought the content. So a branch is also answered merged when `ref` came to the same content by an edit of its own
 * after the branch left: git holds the same trees as for a squash, and the content is in `ref`'s history either way.
 *
 * Content `ref` held when the branch left, or before, proves nothing: a branch that puts old content back holds work `ref` does not carry. The
 * descent from the merge base is part of that: a line that merged `ref` earlier and later became `ref`'s own line carries older content on the
 * first parents, outside the branch's history.
 *
 * What this gives up, answered no although the work was merged, so the branch stays until a person deletes it: a squash onto another line whose file
 * changed again, there or on `ref`, before `ref` merged that line; and a branch that had merged a side branch which `ref` took only after it had
 * squashed the branch, since that squash does not descend from the merge base.
 *
 * True only when the branch's own changes are plain additions and modifications of regular files (a deletion, a rename, a type or mode change, a
 * link or a submodule gives false), there are at most BLOB_PATHS_MAX of them, each is proven, and no commit of the branch changed a path outside them
 * that `ref` holds otherwise than the tip: that change was taken back. A miss or a git failure gives false.
 */
export function blobsOnRef(root: string, tip: string, ref: string): boolean {
  let probe: ReturnType<typeof mergeProbe> | undefined;
  try {
    const base = git(root, ['merge-base', ref, tip]).trim();
    if (base === '') return false;
    const fields = git(root, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', '--ignore-submodules=none', '--no-relative', base, tip, '--']).split('\0');
    if (fields.pop() !== '') return false;
    // each change is a header (":<old mode> <new mode> <old sha> <new sha> <status>") then its path
    if (fields.length % 2 !== 0 || fields.length / 2 > BLOB_PATHS_MAX) return false;
    const net = new Set<string>();
    for (let i = 0; i < fields.length; i += 2) {
      const h = /^:(\d{6}) (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([AM])$/.exec(fields[i]);
      if (h === null || (h[4] === 'A' ? h[2] !== '100644' : h[1] !== h[2] || (h[2] !== '100644' && h[2] !== '100755'))) return false;
      const file = fields[i + 1];
      if (file === '') return false;
      const got = git(root, ['-c', 'log.follow=false', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--first-parent', '--ancestry-path=' + base, '--diff-merges=first-parent', '--no-renames', '--raw', '--no-abbrev', '--format=', '--find-object=' + h[3], tip + '..' + ref, '--', ':(literal)' + file]);
      // a raw line is ":<old mode> <new mode> <old sha> <new sha> <status>\t<path>": only the fourth field says that the commit brought the blob in, not that it took it away
      if (!got.split('\n').some((l) => l.split(' ')[3] === h[3])) return false;
      net.add(file);
    }
    const { bases, commits, early } = branchOf(root, tip, ref);
    const open = new Set(differing(root, tip, ref));
    const takenBack = (paths: readonly string[]): boolean => paths.some((p) => !net.has(p) && open.has(p));
    if ([...commits.values()].some((c) => takenBack(ownPaths(c)))) return false;
    if (early.length === 0) return true;
    if (bases.length > 1 || early.length > STATES_MAX) return false;
    // main may have renamed the path since: an early commit's change is also read in main's names
    probe = mergeProbe(root);
    return !withMain(root, probe, bases[0], tip, early).sides.some((s) => takenBack([...s.moved, ...s.conflicted.map(asideName)]));
  } catch {
    return false;
  } finally {
    probe?.close();
  }
}

/** The object name of each `<rev>:<path>` of `specs` in one `git cat-file --batch-check`, in order; undefined for a spec that names no blob. Any git failure gives undefined for every spec. */
function blobNames(root: string, specs: readonly string[]): (string | undefined)[] {
  if (specs.length === 0) return [];
  try {
    const out = execFileSync('git', ['cat-file', '--batch-check'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      input: specs.map((s) => s + '\n').join(''),
    }).split('\n');
    return specs.map((_, i) => /^([0-9a-f]+) blob \d+$/.exec(out[i] ?? '')?.[1]);
  } catch {
    return specs.map(() => undefined);
  }
}

/**
 * D-29, D-21: the ids of the claims whose branch tip is merged into `ref`, the default ref. `claimRefs` maps a ticket id to its claim ref (`refs/heads/t/ID`).
 * Merged means one of: the tip is an ancestor of `ref` (one `git for-each-ref --merged`); or, for a squash or rebase merge that leaves the branch with other commits, the tip holds a
 * ledger.md and every one of the ticket's records the tip holds is the very blob `ref` holds at that path (one `git cat-file --batch-check` for all the claims). A tip with no ledger.md is
 * a claim that has built nothing, which equal records would otherwise make look merged. A failed git call gives an empty set for the ancestry and an unmatched claim for the blobs.
 * `blobsOnRef` (the clean command's proof, which reads the whole branch) is not used here: it costs several git processes per claim, and the dashboard reads every claim.
 */
export function mergedClaims(root: string, claimRefs: Readonly<Record<string, string>>, ref: string): Set<string> {
  const ids = Object.keys(claimRefs);
  const merged = new Set<string>();
  if (ids.length === 0) return merged;
  let ancestors: Set<string>;
  try {
    const out = execFileSync('git', ['for-each-ref', '--merged', ref, '--format=%(refname)', ...ids.map((id) => claimRefs[id])], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
    ancestors = new Set(out.split('\n').filter((l) => l !== ''));
  } catch {
    return merged; // an unborn ref or a git failure: nothing is merged
  }
  const rest = ids.filter((id) => !ancestors.has(claimRefs[id]));
  for (const id of ids) if (ancestors.has(claimRefs[id])) merged.add(id);
  const specs = rest.flatMap((id) => recordPaths(id).flatMap((p) => [claimRefs[id] + ':' + p, ref + ':' + p]));
  const names = blobNames(root, specs);
  const per = recordPaths('x').length * 2;
  rest.forEach((id, k) => {
    let held = 0;
    let equal = true;
    let ledger = false;
    for (let j = 0; j < per; j += 2) {
      const tip = names[k * per + j];
      if (tip === undefined) continue;
      held++;
      if (j === 4) ledger = true; // the third record is the ledger
      if (tip !== names[k * per + j + 1]) equal = false;
    }
    if (held > 0 && ledger && equal) merged.add(id);
  });
  return merged;
}

/** One ticket record path that the default ref changed since the fork from HEAD: `A` added there, `M` changed there, `D` deleted there. */
export interface RefChange {
  status: 'A' | 'M' | 'D';
  path: string;
  id: string;
}

/**
 * D-17, A-WR-02: the ticket record paths under accord/tickets/ that `ref` changed since it forked from HEAD, from one `git diff --name-status` between the merge base and `ref` (no blob is read).
 * The loader takes the `A` and `M` paths from `ref` and drops the `D` ones, for every ticket but the checkout's own, so a worktree cut before a merge reads the same records as the main
 * checkout. Only what the ref did is listed, so a record HEAD changed or added on its own (a newer local record, or an unpublished draft, Ruling R3) is never in the list and stays as the
 * checkout has it, and a ticket the ref deleted is a `D` and is gone. No merge base (unrelated histories, a shallow clone that lacks it) or a git failure (an unborn HEAD) gives none.
 */
export function changedOnRef(root: string, ref: string): RefChange[] {
  let out: string;
  try {
    const base = git(root, ['merge-base', 'HEAD', ref]).trim();
    if (base === '') return [];
    out = execFileSync('git', ['diff', '--name-status', '-z', '--no-renames', base, ref, '--', 'accord/tickets'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
  } catch {
    return [];
  }
  const fields = out.split('\0');
  const changes: RefChange[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const status = fields[i];
    const path = fields[i + 1];
    const id = /^accord\/tickets\/([^/]+)(?:\.md|\/(?:plan|ledger|review|verification)\.md)$/.exec(path)?.[1];
    if (id === undefined || (status !== 'A' && status !== 'M' && status !== 'D')) continue;
    changes.push({ status, path, id });
  }
  return changes;
}

/**
 * D-29, the gone-branch case: `snapshot` with `mergedClaims` extended by every open lane M, L or P ticket that has no claim ref left (its branch was deleted after the merge) and whose
 * default-ref records show it at review or verify, which is where a ticket stands after its code merged and before it is verified. Read from the default ref snapshot the load already made:
 * no git process. A snapshot with no default ref is returned as it is.
 */
export function withMergedClaims(snapshot: RepoSnapshot): RepoSnapshot {
  const def = snapshot.defaultRef?.snapshot;
  if (def === undefined) return snapshot;
  const claims = snapshot.claims ?? {};
  const gone: string[] = [];
  for (const [id, ticket] of Object.entries(def.tickets)) {
    const fm = ticket.frontmatter;
    if (fm?.status !== 'open' || fm.type === 'epic' || (fm.lane !== 'M' && fm.lane !== 'L' && fm.lane !== 'P')) continue;
    if (Object.hasOwn(claims, id)) continue;
    const stage = progressOf(def, ticket)?.stage;
    if (stage === 'review' || stage === 'verify') gone.push(id);
  }
  const merged = [...new Set([...(snapshot.mergedClaims ?? []), ...gone])];
  return merged.length === 0 ? snapshot : { ...snapshot, mergedClaims: merged };
}
