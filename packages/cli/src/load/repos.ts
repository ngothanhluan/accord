// Phase 08.9.3 D-01, D-02: where the clone of another repository (`repos.<name>` of accord/config.yml) lives on THIS machine. The place is per clone and never committed: one `<name>\t<absolute posix path>`
// line per repository in `<git common dir>/accord/repos`, beside `holds`, `worktrees` and `slices`, under the same lock and atomic write. A path is never an identity: every use of a stored path
// re-reads the clone's configured origin and compares it with the declared remote (`sameRepository`), and a clone whose origin no longer names the repository is refused, naming both URLs, and used for nothing.
// accord never clones (D-02); a missing clone is reported with the exact `git clone` line to run and the `accord repos set` line that gives an existing one.
// A leaf module like slices.ts (it imports no load/fs.ts, so fs.ts can import it); it returns `{ refused }` text instead of throwing UsageError, and a failed write throws a plain Error.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { REPO_NAME, sameRepository } from '@accord-dev/accord-core';
import type { AccordConfig } from '@accord-dev/accord-core';
import { gitDirsOf } from './gitdir.js';
import { withHoldsLock } from './lock.js';

/** The name a repository goes by in `repos:` is core's pattern; it is re-exported so the repos command keeps its import from here. */
export { REPO_NAME };
/** An absolute posix path: `/x/y` or `C:/x/y`, with no backslash, no line break and no tab (a tab would split the line). */
const POSIX_ABSOLUTE = /^(?:\/|[A-Za-z]:\/)[^\\\r\n\t]*$/;
const LINE = /^([a-z][a-z0-9-]+)\t((?:\/|[A-Za-z]:\/)[^\\\r\n\t]*)$/;

export interface RepoPath {
  name: string;
  path: string;
}

/** What a repository resolves to: a verified clone's path, or the text that says why it is not usable (one line, starting with `<name>:`). */
/** A clone path, or the refusal line; `missing` marks a refusal that says no clone of the repository is on this machine (not found), as against one that found a clone it will not use. */
export type Resolved = { path: string; how: 'stored' | 'found' } | { refused: string; missing?: true };

/** A path with forward slashes only (`C:\Work\tools` is `C:/Work/tools`): the form stored, printed and compared. */
export const toPosix = (p: string): string => p.replace(/\\/g, '/');

/**
 * Review WR-02: a folder by where it really is, absolute and with forward slashes (`realpathSync.native`: a link, a junction, a `subst` drive and an 8.3 short name resolved), or the path as given when it cannot be
 * resolved (it is not there). `git worktree add` records and `git worktree list` prints the real path, so a clone kept under its typed path would never be matched with the worktrees git lists beside it.
 */
export function canonical(p: string): string {
  try {
    return toPosix(realpathSync.native(p));
  } catch {
    return toPosix(p);
  }
}

/** Whether two folders are one place: compared by their real paths, and case does not count on Windows. */
export const samePath = (a: string, b: string): boolean => {
  const x = canonical(a).replace(/\/+$/, '');
  const y = canonical(b).replace(/\/+$/, '');
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/** The record lines that read as `<name>\t<absolute posix path>`; any other line is skipped when read and kept when rewritten. */
function parse(text: string): RepoPath[] {
  const out: RepoPath[] = [];
  for (const l of text.split('\n')) {
    const m = LINE.exec(l);
    if (m !== null) out.push({ name: m[1], path: m[2] });
  }
  return out;
}

const folderOf = (root: string): string => {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) throw new Error(`${root} has no readable .git folder`);
  return dirs.commonDir + '/accord';
};

/** The stored paths without a lock (the file is written by rename); a missing file, or a checkout whose git folders cannot be read, gives `[]`. */
export function readRepoPaths(root: string): RepoPath[] {
  const dirs = gitDirsOf(root);
  if (dirs === undefined) return [];
  const file = dirs.commonDir + '/accord/repos';
  try {
    return existsSync(file) ? parse(readFileSync(file, 'utf8')) : [];
  } catch {
    return [];
  }
}

function write(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

/**
 * Store where the clone of `name` lives: replaces any line of that name, keeps every other line (one that does not read as a record included), and writes the file under the holds lock, temp then rename.
 * Throws a plain Error when the name or the path could not be a record, or when the lock or the write fails. It checks nothing about the clone: `checkClone` is the caller's step before it.
 */
export function storeRepoPath(root: string, name: string, path: string): void {
  if (!REPO_NAME.test(name)) throw new Error('not a repository name: ' + name);
  if (!POSIX_ABSOLUTE.test(path)) throw new Error('not an absolute posix path: ' + path);
  withHoldsLock(folderOf(root), (dir) => {
    const file = dir + '/repos';
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const kept = text.split('\n').filter((l, i, all) => !(i === all.length - 1 && l === '') && LINE.exec(l)?.[1] !== name);
    write(file, [...kept, `${name}\t${path}`].join('\n') + '\n');
  });
}

/** The URL `remote.origin.url` holds in the clone's own config, exactly as written: not `git remote get-url`, which applies `url.<base>.insteadOf` and so reads a rewritten URL (R2). Undefined when git could not say. */
export function originOf(dir: string): string | undefined {
  try {
    const out = execFileSync('git', ['config', '--local', '--get', 'remote.origin.url'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000, windowsHide: true }).trim();
    return out === '' ? undefined : out;
  } catch {
    return undefined;
  }
}

/**
 * The push URLs a clone's own config sets for origin (`remote.origin.pushurl`), exactly as written, or `[]` when it sets none (a push then goes where a fetch does). Read from the config like `originOf` and not
 * with `git remote get-url --push`, which applies `url.<base>.insteadOf` and so reads a rewritten URL. Undefined when git could not say.
 */
export function pushUrlsOf(dir: string): string[] | undefined {
  try {
    const out = execFileSync('git', ['config', '--get-all', 'remote.origin.pushurl'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000, windowsHide: true });
    return out.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  } catch (e) {
    return (e as { status?: unknown }).status === 1 ? [] : undefined;
  }
}

const isFolder = (p: string): boolean => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Whether `dir` is a clone of the repository at `remote`: a folder holding a `.git` folder (a linked worktree's `.git` is a file, a plain folder has none) whose configured origin names `remote` and whose push URLs, when it sets any of its own, name it too. */
export type CloneCheck = { ok: true } | { ok: false; why: 'no-folder' | 'no-clone' } | { ok: false; why: 'origin'; origin: string | undefined } | { ok: false; why: 'push'; push: string | undefined };

export function checkClone(dir: string, remote: string): CloneCheck {
  if (!isFolder(dir)) return { ok: false, why: 'no-folder' };
  if (!isFolder(dir + '/.git')) return { ok: false, why: 'no-clone' };
  const origin = originOf(dir);
  if (origin === undefined || !sameRepository(origin, remote)) return { ok: false, why: 'origin', origin };
  const pushes = pushUrlsOf(dir);
  if (pushes === undefined) return { ok: false, why: 'push', push: undefined };
  const wrong = pushes.find((u) => !sameRepository(u, remote));
  return wrong === undefined ? { ok: true } : { ok: false, why: 'push', push: wrong };
}

/** The folder of the main checkout of the clone `root` belongs to, posix form: the folder above the common git folder, or `root` itself when that folder is not a `.git`. */
export function mainCheckoutOf(root: string): string {
  const dirs = gitDirsOf(root);
  const common = dirs === undefined ? undefined : toPosix(dirs.commonDir);
  return common !== undefined && basename(common) === '.git' ? dirname(common) : toPosix(root);
}

/** Why a path cannot be the clone of one name: it is the clone of this checkout itself, or another name already stores the same folder. */
export type Collision = { kind: 'own' } | { kind: 'name'; other: string };

/**
 * Whether `path` may be the clone of `name`: a sibling repository is always a clone of its own, so the main checkout this checkout belongs to (and this checkout's folder) is refused, and so is a folder
 * another name stores (one clone serves one name). Folders are compared by `samePath`, so a trailing slash, a link or another letter case on Windows does not hide a collision.
 */
export function collisionOf(root: string, name: string, path: string): Collision | undefined {
  if (samePath(path, root) || samePath(path, mainCheckoutOf(root))) return { kind: 'own' };
  const other = readRepoPaths(root).find((e) => e.name !== name && samePath(path, e.path));
  return other === undefined ? undefined : { kind: 'name', other: other.name };
}

/** The reason text of a collision, as the end of a sentence that starts with the path. */
export const collisionText = (c: Collision): string => (c.kind === 'own' ? "is this repository's own clone; a sibling repository lives in a clone of its own" : `is already stored for ${c.other}; one clone serves one name`);

const quote = (s: string): string => "'" + s.replace(/'/g, "'\\''") + "'";

/**
 * Review WR-01: a URL as it is printed, with any credential left out. A remote may carry `user:token@` (a CI clone's origin, a pasted declared remote), and what a command prints lands in an agent's transcript
 * and a CI log. `scheme://<userinfo>@host/...`: the userinfo of https (and any scheme but ssh) is `***`, since a bare user there is a token; an ssh user is a name the clone line needs, kept unless it
 * carries a password (`user:***`). The scp form `user:secret@host:path` hides its credential the same way, while `git@host:path` is kept. Every URL the repository commands print goes through this one function.
 */
export function redactUrl(url: string): string {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([\s\S]*)$/.exec(url);
  if (m !== null) {
    const [, scheme, authority, rest] = m;
    const at = authority.lastIndexOf('@');
    if (at < 0) return url;
    const info = authority.slice(0, at);
    const ssh = scheme.toLowerCase() === 'ssh';
    const user = !ssh ? '***' : info.includes(':') ? info.slice(0, info.indexOf(':')) + ':***' : info;
    return `${scheme}://${user}@${authority.slice(at + 1)}${rest}`;
  }
  const at = url.indexOf('@');
  return at > 0 && url.slice(0, at).includes(':') ? '***' + url.slice(at) : url;
}

/** What a refused push URL says: the URL as printed (no credential) and that it names another repository than the declared remote, or that git could not read it. */
export const pushText = (push: string | undefined, remote: string, name: string): string =>
  push === undefined ? `a push URL git could not read (repos.${name}.remote is ${redactUrl(remote)})` : `push URL ${redactUrl(push)} names another repository than repos.${name}.remote (${redactUrl(remote)})`;

/** The `git clone` line for a repository that has no clone: each argument single-quoted POSIX style. `parent` is the folder above the main checkout and `name` a validated repository name, so the path is never built from the URL (R3). The URL is printed without a credential (WR-01). */
export const cloneLine = (url: string, parent: string, name: string): string => `git clone ${quote(redactUrl(url))} ${quote(parent + '/' + name)}`;

/** The two lines a missing or refused clone ends in: the clone to make, or the existing one to give. */
function ways(name: string, url: string, root: string): string {
  const parent = dirname(mainCheckoutOf(root));
  return `clone it with ${cloneLine(url, parent, name)}, or give an existing clone with accord repos set ${name} <path>; nothing was cloned`;
}

/** R4: how many entries of the parent folder the scan looks at, in name order. */
export const SCAN_LIMIT = 200;
/** A candidate's `.git/config` is read only up to this size (a real one is a few hundred bytes). */
const CONFIG_LIMIT = 1024 * 1024;

/** The value `[remote "origin"]` gives `url` in the text of a git config file, as the last `url =` line of that section (what `git config --get` returns for a multi-valued key); undefined when there is none. */
function originInConfig(text: string): string | undefined {
  let inOrigin = false;
  let url: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]*)\]/.exec(line);
    if (header !== null) {
      inOrigin = /^\s*remote\s+"origin"\s*$/.test(header[1]);
      continue;
    }
    if (!inOrigin) continue;
    // W-2: trimmed and compared by position, never a backtracking pattern over the whole line (a lazy `(.*?)\s*$` is quadratic on a line of blanks)
    const key = line.trimStart();
    if (key.slice(0, 3).toLowerCase() !== 'url') continue;
    const assign = key.slice(3).trimStart();
    if (assign[0] === '=') url = assign.slice(1).trim().replace(/^"(.*)"$/, '$1');
  }
  return url === '' ? undefined : url;
}

/**
 * D-01, R4: the clones of the repository `name` declares that sit in the parent folder of the main checkout. One level only; the first SCAN_LIMIT entries in name order (`capped` says there were more);
 * a symlink, a junction, a plain file and the main checkout itself are skipped, and so is a folder whose `.git` is not a folder (a linked worktree). A candidate's `.git/config` is read as a file (no git
 * process), and it counts when its `[remote "origin"]` url names the declared remote; a config that cannot be read, or is over a mebibyte, is skipped. A found path is a candidate, not yet a clone: `checkClone` confirms it.
 */
export function scanParent(root: string, config: Pick<AccordConfig, 'repos'> | undefined, name: string): { found: string[]; capped: boolean } {
  const remote = config?.repos !== undefined && Object.hasOwn(config.repos, name) ? config.repos[name].remote : undefined;
  if (remote === undefined) return { found: [], capped: false };
  const main = mainCheckoutOf(root);
  const parent = dirname(main);
  let names: string[];
  try {
    names = readdirSync(parent).sort();
  } catch {
    return { found: [], capped: false };
  }
  const found: string[] = [];
  for (const entry of names.slice(0, SCAN_LIMIT)) {
    const path = parent + '/' + entry;
    if (path.toLowerCase() === main.toLowerCase()) continue;
    try {
      const own = lstatSync(path);
      if (own.isSymbolicLink() || !own.isDirectory()) continue;
      if (!lstatSync(path + '/.git').isDirectory()) continue;
      // W-2: a regular file only (lstat follows no link, and a pipe or a device is never read), and only up to the limit
      const file = path + '/.git/config';
      const config = lstatSync(file);
      if (!config.isFile() || config.size > CONFIG_LIMIT) continue;
      const origin = originInConfig(readFileSync(file, 'utf8'));
      if (origin !== undefined && sameRepository(origin, remote)) found.push(path);
    } catch {
      // a folder that cannot be read is no candidate
    }
  }
  return { found, capped: names.length > SCAN_LIMIT };
}

/**
 * D-01, D-02: the clone of repository `name`, read from the stored path and re-verified on every call. Refused (never trusted, never a fallback to another path) when `name` is not declared,
 * the stored path is no longer a clone, or its configured origin no longer names `repos.<name>.remote`; the origin refusal names both URLs and says the stored path was not used.
 * With no stored path the parent folder of the main checkout is searched (`scanParent`): exactly one clone whose configured origin names the repository is stored like `accord repos set` and used (`how: 'found'`),
 * two are refused naming both, and none ends in the not-found line. Only a ticket command that needs the repository calls this; status, dashboard and the hooks never do (Decision 9).
 * Phase 08.9.3 D-10: with `scan: false` the parent folder is never searched (the clean the session-start hook runs resolves a clone this way): a repository with no stored path ends in the not-found line, and a stored path is verified as always.
 * Phase 08.9.3 D-04: with `store: false` a clone the scan found is used but its path is not written to the stored paths (`accord repos status <id>` writes nothing).
 */
export function resolveRepo(root: string, config: Pick<AccordConfig, 'repos'> | undefined, name: string, options: { scan?: boolean; store?: boolean } = {}): Resolved {
  const entry = config?.repos !== undefined && Object.hasOwn(config.repos, name) ? config.repos[name] : undefined;
  if (entry === undefined) return { refused: `${name}: not declared - accord/config.yml has no repos.${name}` };
  const stored = readRepoPaths(root).find((e) => e.name === name);
  if (stored === undefined) {
    const scan = options.scan === false ? { found: [], capped: false } : scanParent(root, config, name);
    if (scan.found.length >= 2) {
      return { refused: `repository ${name} has two clones beside this checkout: ${scan.found[0]} and ${scan.found[1]} - choose one with accord repos set ${name} <path>; nothing was used` };
    }
    if (scan.found.length === 1 && checkClone(scan.found[0], entry.remote).ok) {
      const clash = collisionOf(root, name, scan.found[0]);
      if (clash !== undefined) return { refused: `${name}: refused - the clone at ${scan.found[0]} ${collisionText(clash)}; give the right clone with accord repos set ${name} <path>; nothing was used` };
      if (options.store !== false) {
        try {
          storeRepoPath(root, name, canonical(scan.found[0]));
        } catch {
          // the clone is verified; a store that failed is searched for again next time
        }
      }
      return { path: canonical(scan.found[0]), how: 'found' };
    }
    const more = scan.capped ? `; the folder ${dirname(mainCheckoutOf(root))} holds more than ${SCAN_LIMIT} entries, so it was not searched to the end` : '';
    return { refused: `${name}: not found - ${ways(name, entry.remote, root)}${more}`, missing: true };
  }
  const check = checkClone(stored.path, entry.remote);
  if (check.ok) {
    const clash = collisionOf(root, name, stored.path);
    if (clash !== undefined) return { refused: `${name}: refused - the stored path ${stored.path} ${collisionText(clash)}, so it was not used; give the right clone with accord repos set ${name} <path>` };
    return { path: canonical(stored.path), how: 'stored' };
  }
  if (check.why === 'origin') {
    return { refused: `${name}: refused - the clone at ${stored.path} has origin ${check.origin === undefined ? 'none' : redactUrl(check.origin)}, not ${redactUrl(entry.remote)} (repos.${name}.remote), so the stored path was not used; give the right clone with accord repos set ${name} <path>` };
  }
  if (check.why === 'push') {
    return { refused: `${name}: refused - the clone at ${stored.path} has ${pushText(check.push, entry.remote, name)}, so the stored path was not used; give the right clone with accord repos set ${name} <path>` };
  }
  return { refused: `${name}: not found - the stored path ${stored.path} is no longer a clone; ${ways(name, entry.remote, root)}`, missing: true };
}
