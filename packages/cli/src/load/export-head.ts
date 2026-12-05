// Phase 10.1.1 D-05 (CONTEXT Rulings "head export"): `accord diff-package <base> <head> --out <file>` exports the head commit with `git archive` into
// `.accord-reports/_diff/head-<12 hex of the sha>/`, so a reviewer reads the reviewed commit and not whatever is checked out. No checkout, no worktree, no `.git`.
// The tar is read by core's `tarEntries` (no `tar` program is spawned: PATH decides which one runs and each fails on a symlink on Windows, RESEARCH Finding 5) and
// this writer puts only regular files and folders on disk. The names are chosen by whoever opened the pull request, so every symlink and hard link, every name
// core's `unsafeEntryReason` refuses, a path that differs from an earlier one only in case and a file the disk refuses are left out and listed, never written.
// The export root holds a `.ignore` of `!*`: the Grep tool skips a git-ignored folder otherwise (Finding 1). The marker `.accord-export` is written last, so a
// folder without it is an interrupted export and is rebuilt; a folder with it for the same sha is reused.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tarEntries, unsafeEntryReason } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { UsageError } from './fs.js';
import { DIFF_FOLDER, REPORT_DIR } from './report.js';
import { shown } from './script-trust.js';

/** The largest tar of a head the export takes: 512 MiB. */
export const EXPORT_MAX_BYTES = 512 * 1024 * 1024;
/** The completion marker, written last: the full sha, then one `<path>\t<why>` line per entry left out. */
export const EXPORT_MARKER = '.accord-export';

export interface HeadExport {
  /** The export folder, absolute, forward slashes. */
  dir: string;
  /** Every entry left out, with why; paths are printable (control and invisible characters written as `<U+XXXX>`). */
  notExported: { path: string; why: string }[];
  /** True when a complete export of this sha was found and left as it was. */
  reused: boolean;
}

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

function gitOut(root: string, args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
}

function gitText(root: string, args: string[], input?: string): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...(input === undefined ? {} : { input }) });
}

/** `git archive` said no; `said` is its first line, printable. */
class GitRefused extends Error {
  constructor(readonly said: string) {
    super(said);
  }
}

/**
 * Windows git refuses to archive a tree that holds a name Windows cannot create (`error: invalid path 'a:b.txt'`, whatever `core.protectNTFS` says), and one such
 * name would end the whole export. So the tree is rewritten without the names core's `unsafeEntryReason` refuses on Windows: `mktree` accepts any name, only the trees
 * above a refused name are rebuilt, and the rest of `sha`'s tree is archived as it is. The names left out go to `left`. This writes tree objects (unreachable, git collects them) and no ref.
 */
function treeWithout(root: string, sha: string, left: { path: string; why: string }[]): string {
  const bad = new Map<string, string>();
  const dirty = new Set<string>();
  for (const row of gitText(root, ['ls-tree', '-r', '-t', '-z', sha]).split('\0')) {
    const tab = row.indexOf('\t');
    if (tab < 0) continue;
    const path = row.slice(tab + 1);
    const why = unsafeEntryReason(path, true);
    if (why === undefined) continue;
    bad.set(path, why);
    for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) dirty.add(path.slice(0, at));
  }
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
  return rebuild(sha + '^{tree}', '');
}

/** What `.accord-export` says of an earlier export of `sha`, or undefined when there is none or it is not complete. */
function readMarker(file: string, sha: string): { path: string; why: string }[] | undefined {
  if (lstatSync(file, { throwIfNoEntry: false }) === undefined) return undefined;
  const lines = readFileSync(file, 'utf8').split('\n');
  if (lines[0] !== sha) return undefined;
  const out: { path: string; why: string }[] = [];
  for (const line of lines.slice(1)) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    out.push(tab < 0 ? { path: line, why: '' } : { path: line.slice(0, tab), why: line.slice(tab + 1) });
  }
  return out;
}

/** The code of a failed write, for the list. */
const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? 'error';

export function exportHead(root: string, sha: string, options: { maxBytes?: number } = {}): HeadExport {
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
  try {
    try {
      archive(sha);
    } catch (e) {
      if (!(e instanceof GitRefused) || !e.said.includes('invalid path')) throw e;
      archive(treeWithout(root, sha, notExported));
    }
  } catch (e) {
    if (!(e instanceof GitRefused)) throw e;
    throw new UsageError(`git archive of ${sha} failed${e.said === '' ? '' : ': ' + e.said}; nothing was exported`);
  }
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
  // a case-insensitive disk holds one file for two such paths: the second is left out, whichever the name's folder
  const folds = windows || process.platform === 'darwin';
  const written = new Set<string>();
  for (const entry of read.entries) {
    const { path } = entry;
    if (entry.type === 'symlink') left(path, 'symlink');
    else if (entry.type === 'hardlink') left(path, 'hard link');
    else if (entry.type === 'other') left(path, 'not a regular file');
    else if (path === '.ignore' || path.startsWith('.ignore/')) left(path, "replaced by the export's own .ignore");
    else if (path === EXPORT_MARKER || path.startsWith(EXPORT_MARKER + '/')) left(path, "replaced by the export's own " + EXPORT_MARKER);
    else {
      const bad = unsafeEntryReason(path, windows);
      if (bad !== undefined) {
        left(path, bad);
        continue;
      }
      const key = folds ? path.toLowerCase() : path;
      const target = join(folder, ...path.split('/'));
      if (entry.type === 'dir') {
        try {
          mkdirSync(target, { recursive: true });
        } catch (e) {
          left(path, `could not be written (${codeOf(e)})`);
        }
        continue;
      }
      if (written.has(key)) {
        left(path, 'differs only in case from a path already written');
        continue;
      }
      try {
        mkdirSync(join(target, '..'), { recursive: true });
        writeFileSync(target, entry.data ?? new Uint8Array());
        written.add(key);
      } catch (e) {
        rmSync(target, { force: true });
        left(path, `could not be written (${codeOf(e)})`);
      }
    }
  }
  rmSync(tar, { force: true });
  writeFileSync(join(folder, '.ignore'), '!*\n');
  writeFileSync(marker, `${sha}\n` + notExported.map((n) => `${n.path}\t${n.why}\n`).join(''));
  return { dir, notExported, reused: false };
}
