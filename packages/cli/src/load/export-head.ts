// Phase 10.1.1 D-05 (CONTEXT Rulings "head export"): `accord diff-package <base> <head> --out <file>` exports the head commit with `git archive` into
// `.accord-reports/_diff/head-<12 hex of the sha>/`, so a reviewer reads the reviewed commit and not whatever is checked out. No checkout, no worktree, no `.git`.
// The tar is read by core's `tarEntries` (no `tar` program is spawned: PATH decides which one runs and each fails on a symlink on Windows, RESEARCH Finding 5) and
// this writer puts only regular files and folders on disk. The names are chosen by whoever opened the pull request, so every symlink and hard link, every name
// core's `unsafeEntryReason` refuses, a path that differs from an earlier one only in case and a file the disk refuses are left out and listed, never written.
// The export root holds a `.ignore` of `!*`: the Grep tool skips a git-ignored folder otherwise (Finding 1). The marker `.accord-export` is written last, so a
// folder without it is an interrupted export and is rebuilt; a folder with it for the same sha and format is reused.
// Review CR-01: every other ignore file a search tool reads (`.ignore`, `.rgignore`, `.gitignore`, `.fdignore`, `.agignore`, at any depth, in any case) is left out and
// listed, so the pull request cannot hide a file of the export from a search. Review WR-01: `git archive` obeys the archived tree's `.gitattributes` (`export-ignore`
// drops a file, `export-subst` rewrites its bytes), so the tree is archived with every `.gitattributes` taken out, and each is listed.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tarEntries, unsafeEntryReason } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { UsageError } from './fs.js';
import { takeLock } from './lock.js';
import { DIFF_FOLDER, REPORT_DIR } from './report.js';
import { shown } from './script-trust.js';

/** The largest tar of a head the export takes: 512 MiB. */
export const EXPORT_MAX_BYTES = 512 * 1024 * 1024;
/** The completion marker, written last: the full sha, then one `<path>\t<why>` line per entry left out. */
export const EXPORT_MARKER = '.accord-export';
/** A head's export lock older than this many milliseconds is left over from a run that stopped, whatever its pid says. */
export const EXPORT_LOCK_STALE_MS = 600_000;
/** How long a run waits for another export of the same head to finish before it refuses, and how often it looks. */
export const EXPORT_LOCK_WAIT_MS = 5_000;
const EXPORT_LOCK_POLL_MS = 100;

export interface HeadExport {
  /** The export folder, absolute, forward slashes. */
  dir: string;
  /** Every entry left out, with why; paths are printable (control and invisible characters written as `<U+XXXX>`). */
  notExported: { path: string; why: string }[];
  /** True when a complete export of this sha was found and left as it was. */
  reused: boolean;
}

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** Review CR-01: the ignore files ripgrep, fd and ag read; one at any depth would hide files of the export from a search. */
const IGNORE_FILE = /^\.(?:ignore|rgignore|gitignore|fdignore|agignore)$/i;
/** Review WR-01: the file `git archive` reads `export-ignore` and `export-subst` from. */
const ATTRIBUTES_FILE = /^\.gitattributes$/i;
const ATTRIBUTES_WHY = 'its export attributes would change the export';
/** The marker's second line; an export without it was made before the ignore and attribute rules and is rebuilt. */
const EXPORT_FORMAT = 'format 2';

/** Review IN-08: git speaks the C locale here, so the `invalid path` it prints reads the same on a localised git. */
const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, LC_ALL: 'C', LANGUAGE: 'C' });

function gitOut(root: string, args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], env: gitEnv() });
}

function gitText(root: string, args: string[], input?: string): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    env: gitEnv(),
    ...(input === undefined ? {} : { input }),
  });
}

/** `git archive` said no; `said` is its first line, printable. */
class GitRefused extends Error {
  constructor(readonly said: string) {
    super(said);
  }
}

/**
 * What `git archive` is given: `sha`'s tree without every `.gitattributes` (review WR-01) and, with `windowsNames`, without the names core's `unsafeEntryReason` refuses
 * on Windows: Windows git refuses to archive a tree that holds a name Windows cannot create (`error: invalid path 'a:b.txt'`, whatever `core.protectNTFS` says), and one
 * such name would end the whole export. `mktree` accepts any name, only the trees above a left-out name are rebuilt, and the rest of the tree is archived as it is; with
 * nothing to leave out `sha` itself is archived. `left` holds the names left out. This writes tree objects (unreachable, git collects them) and no ref. A tree git cannot
 * read is a usage error (review IN-08), not a raw git failure.
 */
function treeWithout(root: string, sha: string, windowsNames: boolean): { what: string; left: { path: string; why: string }[] } {
  const left: { path: string; why: string }[] = [];
  try {
    const bad = new Map<string, string>();
    const dirty = new Set<string>();
    for (const row of gitText(root, ['ls-tree', '-r', '-t', '-z', sha]).split('\0')) {
      const tab = row.indexOf('\t');
      if (tab < 0) continue;
      const type = row.slice(0, tab).split(' ')[1];
      const path = row.slice(tab + 1);
      const why =
        (windowsNames ? unsafeEntryReason(path, true) : undefined) ?? (type !== 'tree' && ATTRIBUTES_FILE.test(path.slice(path.lastIndexOf('/') + 1)) ? ATTRIBUTES_WHY : undefined);
      if (why === undefined) continue;
      bad.set(path, why);
      for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) dirty.add(path.slice(0, at));
    }
    if (bad.size === 0) return { what: sha, left };
    const rebuild = (tree: string, prefix: string): string => {
      const kept: string[] = [];
      for (const row of gitText(root, ['ls-tree', '-z', tree]).split('\0')) {
        const tab = row.indexOf('\t');
        if (tab < 0) continue;
        const [mode, type, oid] = row.slice(0, tab).split(' ') as [string, string, string];
        const name = row.slice(tab + 1);
        const why = bad.get(prefix + name);
        if (why !== undefined) left.push({ path: shown(prefix + name), why });
        else kept.push(type === 'tree' && dirty.has(prefix + name) ? `${mode} tree ${rebuild(oid, prefix + name + '/')}\t${name}` : row);
      }
      return gitText(root, ['mktree', '-z'], kept.map((r) => r + '\0').join('')).trim();
    };
    return { what: rebuild(sha + '^{tree}', ''), left };
  } catch (e) {
    const said = String((e as { stderr?: Buffer | string }).stderr ?? '').trim();
    throw new UsageError(`cannot read the tree of ${sha}${said === '' ? '' : ': ' + shown(said.split('\n')[0]!)}; nothing was exported`);
  }
}

/** What `.accord-export` says of an earlier export of `sha`, or undefined when there is none, it is not complete or it has another format. */
function readMarker(file: string, sha: string): { path: string; why: string }[] | undefined {
  if (lstatSync(file, { throwIfNoEntry: false }) === undefined) return undefined;
  const lines = readFileSync(file, 'utf8').split('\n');
  if (lines[0] !== sha || lines[1] !== EXPORT_FORMAT) return undefined;
  const out: { path: string; why: string }[] = [];
  for (const line of lines.slice(2)) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    out.push(tab < 0 ? { path: line, why: '' } : { path: line.slice(0, tab), why: line.slice(tab + 1) });
  }
  return out;
}

/** The code of a failed write, for the list. */
const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? 'error';

export function exportHead(root: string, sha: string, options: { maxBytes?: number; waitMs?: number } = {}): HeadExport {
  if (!SHA.test(sha)) throw new UsageError('not a commit sha: ' + shown(sha));
  const windows = process.platform === 'win32';
  const rel = `${REPORT_DIR}/${DIFF_FOLDER}/head-${sha.slice(0, 12)}`;
  const folder = join(root, ...rel.split('/'));
  const tar = folder + '.tar';
  const marker = join(folder, EXPORT_MARKER);
  const dir = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + rel;
  const ignore = `${REPORT_DIR}/.gitignore`;
  // a path that does not exist ends the walk, so these check every folder above them is a real folder
  assertNoLink(root, ignore);
  assertNoLink(root, `${rel}/${EXPORT_MARKER}`);
  assertNoLink(root, rel + '.tar');
  mkdirSync(join(root, REPORT_DIR, DIFF_FOLDER), { recursive: true });
  if (!existsSync(join(root, ...ignore.split('/')))) writeFileSync(join(root, ...ignore.split('/')), '*\n');

  // a complete export needs no lock to be reused: the marker is written last and in one step, and a reuse deletes nothing
  const earlier = readMarker(marker, sha);
  if (earlier !== undefined) return { dir, notExported: earlier, reused: true };

  // two exports of one head share this folder, and the second one's restart below deletes what the first is writing or a reader is reading
  const lockFile = folder + '.accord-export.lock';
  assertNoLink(root, rel + '.accord-export.lock');
  // a run that finds the lock held waits for its holder (the plain and the security package of one head are asked for together), and reuses what the holder finished
  const waitUntil = Date.now() + (options.waitMs ?? EXPORT_LOCK_WAIT_MS);
  for (;;) {
    const lock = takeLock(lockFile, EXPORT_LOCK_STALE_MS);
    if (!('held' in lock)) {
      try {
        return exportUnderLock(root, sha, options, { folder, tar, marker, dir, windows });
      } finally {
        lock.release();
      }
    }
    const finished = readMarker(marker, sha);
    if (finished !== undefined) return { dir, notExported: finished, reused: true };
    if (Date.now() >= waitUntil) {
      throw new UsageError(
        `another export of ${sha.slice(0, 12)} is running (${dir}.accord-export.lock${lock.pid === undefined ? '' : ', pid ' + lock.pid}); wait for it, or remove that file if no accord command is running`,
      );
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, EXPORT_LOCK_POLL_MS);
  }
}

/** The export itself, run only by the one run that holds the head's lock. */
function exportUnderLock(
  root: string,
  sha: string,
  options: { maxBytes?: number },
  where: { folder: string; tar: string; marker: string; dir: string; windows: boolean },
): HeadExport {
  const { folder, tar, marker, dir, windows } = where;
  const earlier = readMarker(marker, sha);
  if (earlier !== undefined) return { dir, notExported: earlier, reused: true };

  // an interrupted export (no marker) or a stale tar: start over
  rmSync(folder, { recursive: true, force: true });
  rmSync(tar, { force: true });
  try {
    gitOut(root, ['cat-file', '-e', `${sha}^{commit}`]);
  } catch {
    throw new UsageError(`the head ${sha} is not in this clone; fetch the pull request's head first`);
  }
  const notExported: { path: string; why: string }[] = [];
  const archive = (what: string): void => {
    try {
      gitOut(root, ['archive', '--format=tar', '-o', tar, what]);
    } catch (e) {
      rmSync(tar, { force: true });
      const said = String((e as { stderr?: Buffer }).stderr ?? '').trim();
      throw new GitRefused(said === '' ? '' : shown(said.split('\n')[0]!));
    }
  };
  // the tree without its .gitattributes first, and without the names Windows cannot hold too only when git refuses a name
  let tree = treeWithout(root, sha, false);
  try {
    try {
      archive(tree.what);
    } catch (e) {
      if (!(e instanceof GitRefused) || !e.said.includes('invalid path')) throw e;
      tree = treeWithout(root, sha, true);
      archive(tree.what);
    }
  } catch (e) {
    if (!(e instanceof GitRefused)) throw e;
    throw new UsageError(`git archive of ${sha} failed${e.said === '' ? '' : ': ' + e.said}; nothing was exported`);
  }
  notExported.push(...tree.left);
  const bytes = statSync(tar).size;
  if (bytes > (options.maxBytes ?? EXPORT_MAX_BYTES)) {
    rmSync(tar, { force: true });
    throw new UsageError(`the head of ${sha} is a tar of ${Math.ceil(bytes / (1024 * 1024))} MiB, over the 512 MiB the export takes; nothing was exported`);
  }
  const read = tarEntries(readFileSync(tar));
  if (read.problem !== undefined) {
    rmSync(tar, { force: true });
    throw new UsageError(`cannot read the archive of ${sha}: ${read.problem}; nothing was exported`);
  }

  mkdirSync(folder, { recursive: true });
  const left = (path: string, why: string): void => {
    notExported.push({ path: shown(path), why });
  };
  // a case-insensitive disk holds one file for two such paths: the second is left out, whichever the name's folder. APFS and HFS+ also hold one file for the
  // precomposed and decomposed spellings of a name, so the key is the NFC form (review IN-02).
  const folds = windows || process.platform === 'darwin';
  const fold = (p: string): string => (folds ? p.normalize('NFC').toLowerCase() : p);
  // review WR-02: every path written and every folder above one, by key: its first spelling, and whether it is a file
  const seen = new Map<string, { path: string; file: boolean }>();
  /** Why `path` would land on a path already written: the same name for a file twice, a file over a folder or a folder over a file, or a path under a file. */
  const clash = (path: string, file: boolean): string | undefined => {
    const segments = path.split('/');
    for (let i = 1; i <= segments.length; i++) {
      const mine = segments.slice(0, i).join('/');
      const earlier = seen.get(fold(mine));
      if (earlier === undefined) continue;
      // a folder above, or the same folder again, is where this path belongs
      if (!earlier.file && (i < segments.length || !file)) continue;
      return earlier.path.toLowerCase() === mine.toLowerCase()
        ? 'differs only in case from a path already written'
        : 'differs only in Unicode form or case from a path already written';
    }
    return undefined;
  };
  const record = (path: string, file: boolean): void => {
    const segments = path.split('/');
    for (let i = 1; i <= segments.length; i++) {
      const mine = segments.slice(0, i).join('/');
      if (!seen.has(fold(mine))) seen.set(fold(mine), { path: mine, file: file && i === segments.length });
    }
  };
  for (const entry of read.entries) {
    const { path } = entry;
    if (entry.type === 'symlink') left(path, 'symlink');
    else if (entry.type === 'hardlink') left(path, 'hard link');
    else if (entry.type === 'other') left(path, 'not a regular file');
    else if (path === '.ignore' || path.startsWith('.ignore/')) left(path, "replaced by the export's own .ignore");
    else if (path.split('/').some((s) => IGNORE_FILE.test(s))) left(path, 'an ignore file: it could hide files from a search');
    else if (path === EXPORT_MARKER || path.startsWith(EXPORT_MARKER + '/')) left(path, "replaced by the export's own " + EXPORT_MARKER);
    else {
      const bad = unsafeEntryReason(path, windows) ?? clash(path, entry.type === 'file');
      if (bad !== undefined) {
        left(path, bad);
        continue;
      }
      const target = join(folder, ...path.split('/'));
      if (entry.type === 'dir') {
        try {
          mkdirSync(target, { recursive: true });
          record(path, false);
        } catch (e) {
          left(path, `could not be written (${codeOf(e)})`);
        }
        continue;
      }
      // a name the disk folds in a way the key does not: never write over what this export wrote, and never remove it
      if (lstatSync(target, { throwIfNoEntry: false }) !== undefined) {
        left(path, 'the disk holds a path of this name already');
        continue;
      }
      try {
        mkdirSync(join(target, '..'), { recursive: true });
        writeFileSync(target, entry.data ?? new Uint8Array());
        record(path, true);
      } catch (e) {
        left(path, `could not be written (${codeOf(e)})`);
        // review WR-02: only a regular file this write made is removed, and a failed removal never ends the export (the entry is listed already)
        try {
          if (lstatSync(target, { throwIfNoEntry: false })?.isFile() === true) rmSync(target, { force: true });
        } catch {
          /* listed above */
        }
      }
    }
  }
  rmSync(tar, { force: true });
  writeFileSync(join(folder, '.ignore'), '!*\n');
  // written under another name and renamed in, so a run that reads the marker without the lock never sees half of it
  const pending = marker + '.tmp-' + process.pid;
  writeFileSync(pending, `${sha}\n${EXPORT_FORMAT}\n` + notExported.map((n) => `${n.path}\t${n.why}\n`).join(''));
  renameSync(pending, marker);
  return { dir, notExported, reused: false };
}
