// Phase 15 D-17, D-21, D-29: what git says about a ticket's code being merged, for the dashboard's one picture of the repository. No ref and no record is touched. The only things written are
// those of the proof of `accord worktree clean`: loose objects in the repository (probe commits and the trees `merge-tree` makes) and a temporary folder that is removed again. A git failure always reads as "not merged" (unknown is never merged), so a ticket is never hidden from the group it belongs to by a failed call.
// A leaf module (no import of load/fs.ts), so the loader and `accord worktree` both import it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FULL_SHA, progressOf } from '@accord-dev/accord-core';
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

/** The most characters of path arguments one git call gets: Windows takes 32767 for a whole command line, the quotes it adds included. */
const PATH_ARGS_MAX = 24_000;

/** The paths that differ between two commits or trees. No setting hides one: not `ignore` of a submodule, not `diff.relative`. */
const differing = (root: string, from: string, to: string): string[] =>
  git(root, ['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', '--no-relative', from, to, '--']).split('\0').filter((n) => n !== '');

/** The git folder of a clone that holds its whole history. A shallow one throws: what lies below its cut is not there, so no branch can be read whole. */
function wholeGitDir(root: string): string {
  const [shallow, gitDir] = git(root, ['rev-parse', '--is-shallow-repository', '--absolute-git-dir']).split('\n');
  if (shallow.trim() !== 'false') throw new Error('shallow clone: the history is cut');
  return gitDir.trim();
}

/** One commit as `git log` printed it: its tree, when it was committed (NaN when that cannot be read), its parents, one list of changed paths for each parent it differs from (a parent it equals has no list), and the paths it removed against any of them. */
interface Commit {
  tree: string;
  date: number;
  parents: string[];
  changed: string[][];
  removed: string[];
}

/** The commits of `revs` by sha, newest first and no parent before all its children. A failed git call throws. */
function commitPaths(root: string, revs: readonly string[]): Map<string, Commit> {
  // `separate` by name: `log.diffMerges` changes what `-m` means. `--root` keeps the paths of a parentless commit under `log.showRoot=false`, and
  // `--encoding` keeps the headers readable under `i18n.logOutputEncoding`.
  const out = git(root, ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--encoding=UTF-8', '--topo-order', '--diff-merges=separate', '--name-status', '--no-renames', '--ignore-submodules=none', '-z', '--format=%x01%H %T %P:%ct', '--root', '--no-relative', ...revs, '--']);
  const commits = new Map<string, Commit>();
  let commit: Commit | undefined;
  let paths: string[] = [];
  let status = '';
  let first = false;
  for (const field of out.split('\0')) {
    // a header is \x01, the sha, the tree, the parents and the committer date; a merge has one per parent it differs from, in the order of its parents
    const header = field.startsWith('\x01') ? /^([0-9a-f]{40,64}) ([0-9a-f ]*):(\d*)$/.exec(field.slice(1)) : null;
    if (header !== null) {
      const [tree, ...parents] = header[2].split(' ').filter((p) => p !== '');
      commit = commits.get(header[1]) ?? { tree, date: header[3] === '' ? Number.NaN : Number(header[3]), parents, changed: [], removed: [] };
      commits.set(header[1], commit);
      paths = [];
      commit.changed.push(paths);
      first = true;
      status = '';
    } else if (field !== '' && commit !== undefined) {
      // a status, then its path; the first status of a block stands behind a line break
      if (status === '') {
        status = first ? field.slice(1) : field;
        first = false;
      } else {
        paths.push(field);
        if (status === 'D') commit.removed.push(field);
        status = '';
      }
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
 * The paths a merge of the branch changed between sides of the branch itself: it differs there from its first parent or from another parent among
 * `commits`, the branch's commits the default branch lacks, and every parent that holds the path as the merge does is among them. So neither what an
 * update (main merged into the branch) brought nor what the branch kept against it is one. Which parent was the branch's own line is not asked: a merge made while
 * standing on the side has them the other way round.
 */
function sidePaths(commits: ReadonlyMap<string, Commit>, c: Commit): string[] {
  if (c.parents.length < 2) return [];
  let next = 0;
  // one list for each parent, in their order; a parent of the same tree has none, and the tree of a parent outside `commits` is not known
  const against = c.parents.map((p) => (commits.get(p)?.tree === c.tree ? undefined : new Set(c.changed[next++])));
  // more lists expected than printed: the merge is, whole, what a parent outside `commits` holds
  if (next !== c.changed.length) return [];
  const differs = (p: string, i: number): boolean => against[i]?.has(p) === true;
  return [...new Set(c.changed.flat())].filter(
    (p) => c.parents.every((q, i) => commits.has(q) || differs(p, i)) && c.parents.some((q, i) => (i === 0 || commits.has(q)) && differs(p, i)),
  );
}

/**
 * Did the merge `sha` remove a file its first parent held, or leave out one that another parent had added or changed since the two parted? The second
 * counts too: the default branch may rename such a file later, and then neither side has the old name. A failed git call is `true`, which sends the
 * branch to the merge proof; so is a parent with no commit in common with the first, where git has nothing to compare.
 */
function mergeRemoves(root: string, sha: string, c: Commit): boolean {
  const names = (filter: string, ...range: string[]): string[] =>
    git(root, ['diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', '--no-relative', '--diff-filter=' + filter, ...range, '--']).split('\0').filter((n) => n !== '');
  try {
    if (names('D', c.parents[0], sha).length > 0) return true;
    const gone = new Set(c.removed);
    return c.parents.slice(1).some((p) => names('AMT', c.parents[0] + '...' + p).some((n) => gone.has(n)));
  } catch {
    return true;
  }
}

/**
 * The paths the commits of `vc..tip` changed, also one a later commit put back, and whether any of them removed a path, against any of its parents.
 * With `vc` on the first-parent line of `tip` a merge's changed paths count against its first parent only: against the other side it also lists what
 * the branch did before `vc`. A merge that equals its first parent is listed against the other side alone, which only adds paths. Its removals are
 * then judged by `mergeRemoves`: what the branch had removed before `vc` is none of them. A failed git call throws. A shallow clone may not hold all of those commits, so it is answered as if a path was removed: that sends the branch to
 * the merge proof, which keeps it.
 */
export function pathsSince(root: string, vc: string, tip: string): { changed: Set<string>; removed: boolean } {
  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() !== 'false') return { changed: new Set(), removed: true };
  const commits = commitPaths(root, [vc + '..' + tip]);
  let on: string | undefined = tip;
  while (on !== undefined && commits.has(on)) on = commits.get(on)?.parents[0];
  const firstOnly = on === vc;
  const all = [...commits.values()];
  const removes = ([sha, c]: [string, Commit]): boolean => c.removed.length > 0 && (!firstOnly || c.parents.length < 2 || mergeRemoves(root, sha, c));
  return { changed: new Set(all.flatMap((c) => (firstOnly ? (c.changed[0] ?? []) : c.changed.flat()))), removed: [...commits].some(removes) };
}

/**
 * The merge bases of `tip` and `ref`, the commits of `tip` that `ref` lacks, and those of them from before the branch took a base in, oldest first.
 * No merge base throws, and so does a log without the tip: it was not read, so nothing is known about the branch.
 */
function branchOf(root: string, tip: string, ref: string): { bases: string[]; commits: Map<string, Commit>; early: string[] } {
  const bases = git(root, ['merge-base', '--all', ref, tip]).split('\n').filter((l) => l !== '');
  const commits = commitPaths(root, [tip, ...bases.map((b) => '^' + b)]);
  if (!commits.has(tip) && !bases.includes(tip)) throw new Error('git log did not list the tip');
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
 * Where every merge of the proof is made: a temporary folder the commit texts are written to and `merge-tree` runs from, with no index, no work tree
 * and no attribute source of the repository, so that no committed merge attribute (`union`, a driver that keeps one side) chooses for a branch, and
 * with renames followed whatever is configured. `.git/info/attributes`, the attributes file of the git installation and `merge.default` in a git
 * config, none of which a commit sets, still apply. Only loose objects are written to the repository.
 */
function mergeProbe(root: string, gitDir: string) {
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
      return execFileSync('git', ['--git-dir=' + gitDir, '--work-tree=' + folder, '-c', 'core.attributesFile=' + at('attributes'), '-c', 'merge.renames=true', '-c', 'attr.tree=', 'merge-tree', '--write-tree', ...flags, '--stdin'], {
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

/**
 * For each of `pairs`, two trees, the paths where they differ, from one `git diff-tree --stdin`; `only` limits it to those paths (`literal` arguments).
 * Any answer of another shape throws.
 */
function differingPairs(root: string, pairs: readonly string[], only: readonly string[] = []): string[][] {
  if (pairs.length === 0) return [];
  // one header, the two trees and a line break, then the paths that differ, each ending with a NUL
  const out = git(root, ['diff-tree', '--stdin', '-r', '-z', '--name-only', '--no-renames', '--ignore-submodules=none', ...(only.length === 0 ? [] : ['--', ...only])], lines(pairs));
  let at = 0;
  return pairs.map((pair, i) => {
    if (!out.startsWith(pair + '\n', at)) throw new Error('git diff-tree answered in another shape');
    at += pair.length + 1;
    const paths: string[] = [];
    while (at < out.length && !(i + 1 < pairs.length && out.startsWith(pairs[i + 1] + '\n', at))) {
      const end = out.indexOf('\0', at);
      if (end < 0) throw new Error('git diff-tree answered in another shape');
      paths.push(out.slice(at, end));
      at = end + 1;
    }
    return paths;
  });
}

/** What an early commit is with main's part in it: that tree, the paths where it differs from the base (in main's names), and the paths the two sides conflict on. */
interface WithMain {
  tree: string;
  moved: string[];
  conflicted: string[];
}

/** What `merge-tree` answered for each of `pairs`: the tree, and the paths it conflicted on (none for a clean merge). Any answer of another shape or count throws. */
function mergeRows(probe: ReturnType<typeof mergeProbe>, flags: readonly string[], pairs: readonly string[]): { clean: boolean; tree: string; conflicted: string[] }[] {
  const fields = probe.merge([...flags, '--no-messages', '--name-only', '-z'], pairs).split('\0');
  // each merge answers its status, its tree, each conflicted path and an empty field
  const rows: { clean: boolean; tree: string; conflicted: string[] }[] = [];
  for (let i = 0; i < fields.length - 1; i++) {
    const status = fields[i];
    const tree = fields[++i];
    if (!/^[01]$/.test(status) || !FULL_SHA.test(tree)) throw new Error('git merge-tree answered in another shape');
    const names: string[] = [];
    while (fields[++i] !== '') {
      if (fields[i] === undefined) throw new Error('git merge-tree answered in another shape');
      names.push(fields[i]);
    }
    rows.push({ clean: status === '1', tree, conflicted: status === '0' ? names : [] });
  }
  if (rows.length !== pairs.length) throw new Error('git merge-tree answered for another number of merges');
  return rows;
}

/** The git folder of each root `firstMerge` was asked about: one git call for a command, not one for each branch. */
const firstMergeGitDirs = new Map<string, string>();

/**
 * The first question of the proof: what does merging `tip` into `ref` give? Asked in `mergeProbe`, since git's own merge would let a committed
 * `merge=union` drop the branch's side of a conflict and call unmerged work merged. A shallow clone is not refused here. A failed git call throws.
 */
export function firstMerge(root: string, ref: string, tip: string): { clean: boolean; tree: string } {
  let gitDir = firstMergeGitDirs.get(root);
  if (gitDir === undefined) firstMergeGitDirs.set(root, (gitDir = git(root, ['rev-parse', '--absolute-git-dir']).trim()));
  const probe = mergeProbe(root, gitDir);
  try {
    const [{ clean, tree }] = mergeRows(probe, [], [ref + ' ' + tip]);
    return { clean, tree };
  } finally {
    probe.close();
  }
}

/** Each commit of `early` merged with `base`. A failed git call or an answer of another shape throws. */
function withMain(root: string, probe: ReturnType<typeof mergeProbe>, base: string, early: readonly string[]): WithMain[] {
  const rows = mergeRows(probe, ['--allow-unrelated-histories'], [...early.map((c) => base + ' ' + c), base + ' ' + base]);
  const [baseSide] = rows.splice(early.length);
  const moved = differingPairs(root, rows.map((side) => baseSide.tree + ' ' + side.tree));
  return rows.map(({ tree, conflicted }, i) => ({ tree, conflicted, moved: moved[i] }));
}

/**
 * For each commit of `states`: what the branch did from it to `tip`, applied to `ref`, whose tree is `refTree`. A commit given with a tree (its own
 * with main's part in it) is asked as that tree. A clean row whose tree is `refTree` says that `ref` holds it all.
 */
function appliedToRef(
  probe: ReturnType<typeof mergeProbe>,
  states: ReadonlyMap<string, string | undefined>,
  tip: string,
  tipTree: string,
  refTree: string,
): { clean: boolean; tree: string }[] {
  const list = [...states];
  // on its own: a commit with `ref`'s tree on the state, merged with the tip; the state is their common ancestor
  const made = probe.commits(list.map(([sha, tree]) => (tree === undefined ? { tree: refTree, parent: sha } : { tree })));
  // with main's part: the two sides stand on a commit of that tree
  const sides = probe.commits(made.filter((_, i) => list[i][1] !== undefined).flatMap((parent) => [{ tree: refTree, parent }, { tree: tipTree, parent }]));
  let side = 0;
  return mergeRows(probe, [], list.map(([, tree], i) => (tree === undefined ? made[i] + ' ' + tip : sides[side++] + ' ' + sides[side++])));
}

/** A conflicted path by the name it had: merge-tree moves a file that clashes with a folder to `<name>~<commit>`. */
const asideName = (path: string): string => path.replace(/~[0-9a-f]{40,64}(_\d+)?$/, '');

/** Is `path`, or a path under it, among `paths`? */
const holds = (paths: readonly string[], path: string): boolean => paths.some((p) => p === path || p.startsWith(path + '/'));

/**
 * Has the branch `tip` taken back something it had changed, that `ref`, the default branch, still holds changed? Asked when merging the branch would add
 * nothing to `ref`, whose tree is `refTree`: a commit that puts merged work back leaves no change against the merge base, so the merge cannot see it.
 * Each earlier commit of the branch that changed a path `ref` holds otherwise than the tip, under that name or an earlier one of the branch, and
 * each commit right before one that removed a file (`ref` may hold it under another name), is asked: does `ref` hold everything the branch did from
 * that commit to its tip? A commit from before the branch took a newer main in is asked with main's part in it (`withMain`), in main's names, so
 * neither what the update brought nor a file main renamed misleads. Where that merge conflicts on a path the tip holds as the base does, the answer
 * depends on the commit. One that no early commit descends from holds what the branch had come to when it took the base in: the conflict says main
 * did not hold it, so the branch gave up its own change. An older one is judged by its tree like the others, since a later commit replaced what it
 * wrote, unless `merge-tree` kept the base's side whole (a binary file, delete against change, a link), so that its tree shows nothing of it.
 *
 * Every doubt is `true`, which keeps the branch: no merge base, a failed git call, another shape of answer, several merge bases with work from before
 * them, more than STATES_MAX commits to judge, a shallow clone (unless the branch is one commit over what `ref` holds).
 */
export function takesBack(root: string, tip: string, ref: string, refTree: string): boolean {
  let probe: ReturnType<typeof mergeProbe> | undefined;
  try {
    const { bases, commits, early } = branchOf(root, tip, ref);
    const earlier = [...commits].filter(([sha]) => sha !== tip);
    // one commit over what `ref` holds: its parents are all there, which a shallow clone cannot get wrong
    if (earlier.length === 0) return false;
    const gitDir = wholeGitDir(root);
    const open = differing(root, tip, ref);
    if (open.length === 0) return false;
    const opened = new Set(open);
    const touches = (paths: readonly string[]): boolean => paths.some((p) => opened.has(p));
    // a file the branch moved: what it did under the earlier name counts too. The list is newest first, so a chain of moves is followed back
    for (const c of commits.values()) if (touches(c.changed.flat())) for (const p of c.removed) opened.add(p);
    /** The commits to judge, each with its tree when it is judged with main's part in it. */
    const states = new Map<string, string | undefined>(earlier.filter(([, c]) => touches(c.changed.flat())).map(([sha]) => [sha, undefined]));
    const withBase = new Map<string, string>();
    if (early.length > 0) {
      if (bases.length > 1 || early.length > STATES_MAX) return true;
      probe = mergeProbe(root, gitDir);
      const sides = withMain(root, probe, bases[0], early);
      let own: string[] | undefined;
      // the commits an early commit descends from: the list is newest first and no parent stands before all its children
      const isEarly = new Set(early);
      const followed = new Set<string>();
      for (const [sha, c] of commits) if (isEarly.has(sha) || followed.has(sha)) for (const p of c.parents) followed.add(p);
      for (const [i, sha] of early.entries()) {
        const { tree, moved, conflicted } = sides[i];
        withBase.set(sha, tree);
        const clashed = conflicted.map(asideName).filter((p) => holds(open, p));
        if (clashed.length > 0) {
          own ??= differing(root, bases[0], tip);
          if (clashed.some((p) => !holds(own!, p) && (!followed.has(sha) || !moved.includes(p)))) return true;
        }
        if (states.has(sha) || touches(moved) || clashed.length > 0) states.set(sha, tree);
      }
    }
    // a file the branch removed may stand on `ref` under another name, which only the commit before the removal shows
    for (const c of commits.values()) {
      if (c.removed.every((p) => opened.has(p))) continue;
      for (const p of c.parents) if (p !== tip && commits.has(p) && !states.has(p)) states.set(p, withBase.get(p));
    }
    if (states.size === 0) return false;
    if (states.size > STATES_MAX) return true;
    probe ??= mergeProbe(root, gitDir);
    return appliedToRef(probe, states, tip, commits.get(tip)!.tree, refTree).some((r) => !r.clean || r.tree !== refTree);
  } catch {
    return true;
  } finally {
    probe?.close();
  }
}

/** The earlier commits of a branch that changed something, oldest first: `commits` without the tip. */
const changing = (commits: ReadonlyMap<string, Commit>, tip: string): string[] =>
  [...commits].reverse().flatMap(([sha, c]) => (sha !== tip && c.changed.some((l) => l.length > 0) ? [sha] : []));

/**
 * Did the branch go back, at a path of `net`, to what one of its earlier commits held, after a commit that held something else? An early commit holds
 * what the tip holds when it does so itself or with main's part in it (`withBase`, the tree `withMain` gave it), and something else only when neither
 * does. `commits` is what `branchOf` read. Paths too long together for one command line are answered `true`. A failed git call throws.
 */
function wentBack(root: string, commits: ReadonlyMap<string, Commit>, tip: string, net: ReadonlySet<string>, withBase: ReadonlyMap<string, string>): boolean {
  const states = changing(commits, tip);
  // with no path to ask about, git would list every one
  if (states.length === 0 || net.size === 0) return false;
  const only = [...net].map((p) => ':(literal)' + p);
  if (only.join(' ').length > PATH_ARGS_MAX) return true;
  const tipTree = commits.get(tip)!.tree;
  const differ = differingPairs(root, states.flatMap((sha) => [tipTree + ' ' + commits.get(sha)!.tree, tipTree + ' ' + (withBase.get(sha) ?? commits.get(sha)!.tree)]), only);
  const same = new Map(
    states.map((sha, i) => {
      const own = new Set(differ[2 * i]);
      const based = new Set(differ[2 * i + 1]);
      return [sha, new Set([...net].filter((p) => !own.has(p) || !based.has(p)))];
    }),
  );
  // oldest first: the paths that this commit or one before it held as the tip does
  const held = new Map<string, Set<string>>();
  for (const [sha, c] of [...commits].reverse()) {
    const before = new Set(c.parents.flatMap((p) => [...(held.get(p) ?? [])]));
    const here = same.get(sha);
    if (here !== undefined) {
      if ([...before].some((p) => !here.has(p))) return true;
      for (const p of here) before.add(p);
    }
    held.set(sha, before);
  }
  return false;
}

/**
 * ST-LN-96 t1-ac-5: did the content of every file the branch `tip` changed reach `ref`, the default branch, after the branch was done with it?
 * This is the proof for a squash or rebase merge whose files `ref` edited again: the merge left the same blobs under other commits, so there is no
 * ancestry to ask about.
 *
 * Proven for a path means: a commit on `ref`'s own line (first parents, a merge compared with its first parent), not already in the branch and
 * descending from the merge base of the two, changed that path from another blob, or from none, to the branch's blob, and the newest such commit is
 * not older than the newest commit of the branch that changed the path (a removal or a mode change included). A merge of the branch changed a path
 * itself when the path differs from each of its parents; one with a side `ref` lacks makes that date later for a path the two held differently
 * (`sidePaths`). No rename is followed, so the blob is that path's own. Content that reached `ref` before the branch's last change of the file is not the merge of that
 * change, whatever it looks like: a commit that took merged work back can leave a file that `ref` held before, from a cherry-pick or a partial squash.
 * The dates are the committer's clocks, so a merger's clock that is behind keeps the branch, and a branch's clock that is behind is left to the
 * checks below.
 * It does not say which commit brought the content. So a branch is also answered merged when `ref` came to the same content by an edit of its own
 * after the branch's last change: git holds the same trees as for a squash, and the content is in `ref`'s history either way. The same is so when
 * an out-of-date copy of `ref` merged the newer `ref` and became `ref`: its first parents show an old content arriving with that merge.
 *
 * Content `ref` held when the branch left, or before, proves nothing: a branch that puts old content back holds work `ref` does not carry. The
 * descent from the merge base is part of that: a line that merged `ref` earlier and later became `ref`'s own line carries older content on the
 * first parents, outside the branch's history.
 *
 * What this gives up, answered no although the work was merged, so the branch stays until a person deletes it: a squash onto another line whose file
 * changed again, there or on `ref`, before `ref` merged that line; a branch that had merged a side branch which `ref` took only after it had
 * squashed the branch, since that squash does not descend from the merge base; commits rewritten after the merge, whose dates are newer than the
 * arrival; several merge bases; a shallow clone.
 *
 * Two more questions, and either keeps the branch: did it go back on one of those files (`wentBack`), and is there something it did from an earlier
 * commit to its tip that merges into `ref` without a conflict and changes it (`appliedToRef`)? The second also sees the return where the file was
 * never byte for byte the same, such as after a line copied from `ref` by hand. It is not asked of the place `ref` edited since, which conflicts.
 *
 * True only when the branch and `ref` have one merge base, the branch's own changes are plain additions and modifications of regular files (a
 * deletion, a rename, a type or mode change, a link or a submodule gives false), there are at most BLOB_PATHS_MAX of them, each is proven, no commit
 * of the branch changed a path outside them that `ref` holds otherwise than the tip (that change was taken back), neither question above is answered
 * yes, and the branch has at most STATES_MAX earlier commits. A miss, a shallow clone, a date that cannot be read or a git failure gives false.
 */
export function blobsOnRef(root: string, tip: string, ref: string): boolean {
  let probe: ReturnType<typeof mergeProbe> | undefined;
  try {
    const gitDir = wholeGitDir(root);
    const { bases, commits, early } = branchOf(root, tip, ref);
    // against any one of several merge bases, what the branch did since another one is left out
    if (bases.length !== 1) return false;
    const base = bases[0];
    const fields = git(root, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', '--ignore-submodules=none', '--no-relative', base, tip, '--']).split('\0');
    if (fields.pop() !== '') return false;
    // each change is a header (":<old mode> <new mode> <old sha> <new sha> <status>") then its path
    if (fields.length % 2 !== 0 || fields.length / 2 > BLOB_PATHS_MAX) return false;
    // for each path, when a commit of the branch last changed it itself; NaN stays NaN
    const changed = new Map<string, number>();
    for (const c of commits.values()) for (const p of ownPaths(c)) changed.set(p, Math.max(changed.get(p) ?? c.date, c.date));
    // a merge with a side `ref` lacks only makes a date later: a path no commit changed itself stays unproven
    for (const c of commits.values()) for (const p of sidePaths(commits, c)) if (changed.has(p)) changed.set(p, Math.max(changed.get(p)!, c.date));
    const net = new Set<string>();
    for (let i = 0; i < fields.length; i += 2) {
      const h = /^:(\d{6}) (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([AM])$/.exec(fields[i]);
      if (h === null || (h[4] === 'A' ? h[2] !== '100644' : h[1] !== h[2] || (h[2] !== '100644' && h[2] !== '100755'))) return false;
      const file = fields[i + 1];
      if (file === '') return false;
      const got = git(root, ['-c', 'log.follow=false', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--encoding=UTF-8', '--first-parent', '--ancestry-path=' + base, '--diff-merges=first-parent', '--no-renames', '--raw', '--no-abbrev', '--format=c%ct', '--find-object=' + h[3], tip + '..' + ref, '--', ':(literal)' + file]);
      // a commit is its date, "c<seconds>", then its raw line ":<old mode> <new mode> <old sha> <new sha> <status>\t<path>": it brought the blob in when
      // the fourth field is the blob and the third is not, since a change of the mode alone has it in both
      let date = Number.NaN;
      const arrivals: number[] = [];
      for (const l of got.split('\n')) {
        if (l.startsWith('c')) date = l.length > 1 ? Number(l.slice(1)) : Number.NaN;
        else {
          const [, , from, to] = l.split(' ');
          if (to === h[3] && from !== h[3]) arrivals.push(date);
        }
      }
      // nothing arrived, a date that cannot be read, or no commit of the branch that changed the path: each compares false
      if (!(Math.max(...arrivals) >= (changed.get(file) ?? Number.NaN))) return false;
      net.add(file);
    }
    const open = new Set(differing(root, tip, ref));
    const takenBack = (paths: readonly string[]): boolean => paths.some((p) => !net.has(p) && open.has(p));
    if ([...commits.values()].some((c) => takenBack(ownPaths(c)))) return false;
    if (commits.size - 1 > STATES_MAX) return false;
    const withBase = new Map<string, string>();
    if (early.length > 0) {
      // main may have renamed the path since: an early commit's change is also read in main's names
      probe = mergeProbe(root, gitDir);
      const sides = withMain(root, probe, base, early);
      if (sides.some((s) => takenBack([...s.moved, ...s.conflicted.map(asideName)]))) return false;
      early.forEach((sha, i) => withBase.set(sha, sides[i].tree));
    }
    if (wentBack(root, commits, tip, net, withBase)) return false;
    // what the branch did from an earlier commit to its tip must not be something `ref` could simply take and still lacks
    const states = new Map(changing(commits, tip).map((sha) => [sha, withBase.get(sha)]));
    if (states.size === 0) return true;
    probe ??= mergeProbe(root, gitDir);
    const refTree = git(root, ['rev-parse', ref + '^{tree}']).trim();
    return !appliedToRef(probe, states, tip, commits.get(tip)!.tree, refTree).some((r) => r.clean && r.tree !== refTree);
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
