// ST-LN-55 D-04, D-08, D-12: what may be deleted from a worktree folder that git has already unregistered.
import { lstatSync, readdirSync, rmSync, rmdirSync, unlinkSync } from 'node:fs';
import { REPORT_DIR } from '../load/report.js';
import type { CommandContext } from '../run.js';

/** File and folder names, matched at any depth, that an ignored path may hold and still be deleted with its worktree. */
export const DEFAULT_DISPOSABLE: readonly string[] = ['node_modules', 'dist', '.DS_Store', 'Thumbs.db'];

/**
 * The names a done worktree may hold and still be deleted: config.yml's `disposable` list, or DEFAULT_DISPOSABLE when it has none, and always accord's own executor
 * report folder (ST-LN-59 D-07). accord writes that folder and ignores it with its own `.gitignore`; its reports are spent once task-done records the task, so a team's
 * list, which names the team's own ignored output, neither has to name it nor can keep it.
 */
export const disposableNames = (configured: readonly string[] | undefined): readonly string[] => [...(configured ?? DEFAULT_DISPOSABLE), REPORT_DIR];

/** The folder names a worktree of repository `repo` may hold and still be deleted: that repository's own `repos.<name>.disposable` when set, else the global `disposable`; this repository (`repo` undefined) reads only the global list. */
export const disposableOf = (ctx: CommandContext, repo: string | undefined): readonly string[] | undefined => {
  const config = ctx.snapshot.config;
  if (repo === undefined || config?.repos === undefined || !Object.hasOwn(config.repos, repo)) return config?.disposable;
  return config.repos[repo].disposable ?? config.disposable;
};

/** True when a segment of `rel` (a `/`-separated path relative to the worktree root, a trailing `/` dropped) is in `names`. */
export function isDisposable(rel: string, names: readonly string[]): boolean {
  return rel.replace(/\/+$/, '').split('/').some((s) => names.includes(s));
}

/** Gone: nothing at all at the path. A dangling link is not gone, which `existsSync` would say. */
export const isGone = (p: string): boolean => lstatSync(p, { throwIfNoEntry: false }) === undefined;

/** A path for comparing: `\` becomes `/`, and on Windows the case goes (a folder name there does not tell case). */
export const norm = (p: string): string => (process.platform === 'win32' ? p.replaceAll('\\', '/').toLowerCase() : p);

/** UTF-8 byte order is code point order. */
const byCodePoint = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

/**
 * ST-LN-55 Task 6: the first entry named `.git`, of any type, under the folder `rel` of `root` (a `!! ` path of `git status`,
 * a trailing `/` dropped), as a path relative to `root`; undefined when there is none or `rel` is not a folder (a link
 * included). Depth first, entries in code point order, a link never entered. A `.git` holder keeps unpushed commits that a
 * deletion of the folder would lose.
 */
export function gitInside(root: string, rel: string): string | undefined {
  const top = rel.replace(/\/+$/, '');
  const st = lstatSync(`${root}/${top}`, { throwIfNoEntry: false });
  if (st === undefined || !st.isDirectory()) return undefined;
  const walk = (r: string): string | undefined => {
    let list: string[];
    try {
      list = readdirSync(`${root}/${r}`).sort(byCodePoint);
    } catch {
      return undefined;
    }
    for (const name of list) {
      const p = `${r}/${name}`;
      if (name === '.git') return p;
      let s;
      try {
        s = lstatSync(`${root}/${p}`);
      } catch {
        continue;
      }
      if (s.isDirectory()) {
        const found = walk(p);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  return walk(top);
}

/** When `dir` is a fenced path or holds one (`fenced` holds `norm`ed paths), that path relative to `dir`, `.` for `dir` itself. */
function fencedInside(dir: string, fenced: readonly string[]): string | undefined {
  const here = norm(dir).replace(/\/+$/, '');
  for (const f of fenced) {
    if (f === here) return '.';
    if (f.startsWith(here + '/')) return f.slice(here.length + 1);
  }
  return undefined;
}

/** The reason of a `kept` line for a `.git` entry at `gitPath`: a nested repository may hold unpushed commits, so nothing in it is a file to move or delete. */
export const repositoryReason = (gitPath: string): string => `holds a repository: ${gitPath}`;

/** The reason of a `kept` line for a flagged file whose edit `git status` cannot see. */
export const hiddenEditReason = (file: string): string => `has an edit git status hides: ${file}`;

/** The reason for a folder `abs` (relative path `rel`) that holds a `.git` entry, naming `<rel>/.git`; such a folder is never entered. */
const holdsGit = (abs: string, rel: string): string | undefined =>
  lstatSync(`${abs}/.git`, { throwIfNoEntry: false }) === undefined ? undefined : repositoryReason(rel === '' ? '.git' : `${rel}/.git`);

/**
 * The walk after git unregistered `dir`: depth first, entries in code point order, each read with `lstatSync`.
 * A link is unlinked and never followed; a folder is walked and then removed when empty; a file with a disposable
 * path is deleted; any other file stays. Returns undefined when `dir` is gone, else the first relative path that
 * stays (or whose deletion failed), else the first name left in `dir`, else `.`.
 * A `dir` that is itself a link or a file is left as it is (`.`): reading it would walk whatever a link points to.
 */
export function sweepRemoved(dir: string, names: readonly string[], fenced: readonly string[]): string | undefined {
  const inside = fencedInside(dir, fenced);
  if (inside !== undefined) return inside;
  if (isGone(dir)) return undefined;
  if (!lstatSync(dir).isDirectory()) return '.';
  let first: string | undefined;
  const keep = (rel: string): void => {
    first ??= rel;
  };
  const walk = (abs: string, rel: string): void => {
    let list: string[];
    const git = holdsGit(abs, rel);
    if (git !== undefined) {
      keep(git);
      return;
    }
    try {
      list = readdirSync(abs).sort(byCodePoint);
    } catch {
      keep(rel === '' ? '.' : rel);
      return;
    }
    for (const name of list) {
      const r = rel === '' ? name : `${rel}/${name}`;
      const p = `${abs}/${name}`;
      let st;
      try {
        st = lstatSync(p);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        try {
          unlinkSync(p);
        } catch {
          try {
            rmdirSync(p);
          } catch {
            keep(r);
          }
        }
      } else if (st.isDirectory()) {
        walk(p, r);
        try {
          rmdirSync(p);
        } catch {
          keep(r);
        }
      } else if (isDisposable(r, names)) {
        try {
          rmSync(p);
        } catch {
          keep(r);
        }
      } else keep(r);
    }
  };
  walk(dir, '');
  try {
    rmdirSync(dir);
  } catch {
    // not empty, or a failure: reported below
  }
  if (isGone(dir)) return undefined;
  if (first !== undefined) return first;
  try {
    return readdirSync(dir).sort(byCodePoint)[0] ?? '.';
  } catch {
    return '.';
  }
}

/**
 * ST-LN-55 D-04, critique fix 3: the sweep of a recorded folder that git no longer lists. It scans first and changes
 * nothing unless the whole tree is links and folders; a disposable name never makes a file deletable here, because
 * nothing says the folder was ever a clean worktree. Returns undefined when `dir` is gone, else the first relative
 * path that keeps it (`.` when `dir` is not a folder, a link included).
 * Phase 8.2 D-03, T-08.2-06: with `dry` it scans exactly as above and returns the path that keeps the folder, if any, but unlinks and removes nothing,
 * whichever way the scan ends; it returns undefined when a real run would empty the folder (nothing there to keep), and the folder is left as it is.
 */
export function sweepForgotten(dir: string, fenced: readonly string[], dry = false): string | undefined {
  const top = lstatSync(dir, { throwIfNoEntry: false });
  if (top === undefined) return undefined;
  if (!top.isDirectory()) return '.';
  const inside = fencedInside(dir, fenced);
  if (inside !== undefined) return inside;
  const links: string[] = [];
  const folders: string[] = [];
  let real: string | undefined;
  const scan = (abs: string, rel: string): void => {
    const git = holdsGit(abs, rel);
    if (git !== undefined) {
      real = git;
      return;
    }
    for (const name of readdirSync(abs).sort(byCodePoint)) {
      if (real !== undefined) return;
      const r = rel === '' ? name : `${rel}/${name}`;
      const p = `${abs}/${name}`;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) links.push(r);
      else if (st.isDirectory()) {
        folders.push(r);
        scan(p, r);
      } else real = r;
    }
  };
  try {
    scan(dir, '');
  } catch {
    real ??= '.';
  }
  if (real !== undefined) return real;
  // D-03: past the scan nothing would be kept; a dry run stops here, before the first unlink or rmdir
  if (dry) return undefined;
  for (const r of links) {
    try {
      unlinkSync(`${dir}/${r}`);
    } catch {
      try {
        rmdirSync(`${dir}/${r}`);
      } catch {
        return r;
      }
    }
  }
  for (const r of folders.reverse()) {
    try {
      rmdirSync(`${dir}/${r}`);
    } catch {
      return r;
    }
  }
  try {
    rmdirSync(dir);
  } catch {
    return '.';
  }
  return isGone(dir) ? undefined : '.';
}
