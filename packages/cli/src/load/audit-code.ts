// The time-boxed read of the tracked tree for `accord audit` group 4: line counts and slop pattern hits of the tracked source files, so the longest and the most hit ones are named. It reads only paths `git ls-files` already listed for
// the audit, so it starts no git process, and it never follows a link: neither a linked file nor a file whose folder resolves to a place outside the repository is read.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { codeGaps, isArchivePath, isTestFile, maxFileLines, normaliseText, slopHitsOfText, slopSkipped, slopSpec, UNSCANNED } from '@accord-dev/accord-core';
import type { AuditFact, AuditGap, SkillFile } from '@accord-dev/accord-core';
import type { CommandContext } from '../run.js';

/** A file over this size is not read: it is counted as skipped. */
export const TREE_FILE_MAX = 1024 * 1024;
/** A NUL byte in the first bytes of a file marks it binary. */
const BINARY_HEAD = 8192;

/** What the command hands the loader: a loader imports no command (an ESLint rule holds it), so the time box and the list of copies `accord skills sync` writes come from the caller. */
export interface CodeDeps {
  budgetMs: () => number;
  rendered: () => SkillFile[];
}

/** Data a person does not split into smaller files: it is never a long file or a slop hot spot, so it must not fill the top five. */
const DATA_FILE = /\.(json|txt|xml|csv|svg|snap)$/i;
const GOLDEN_FOLDER = /(^|\/)__golden__\//;

/** True for a tracked path the code-quality group leaves out because it is not a non-test source file: a test file, a data file, or a file under a golden folder. */
function notSource(path: string): boolean {
  return isTestFile(path) || DATA_FILE.test(path) || GOLDEN_FOLDER.test(path);
}

/** The lines of a text: the line breaks counted, and a last line without one counted too, so a final newline adds no line. */
function lineCount(text: string): number {
  let n = 0;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++;
  return text !== '' && !text.endsWith('\n') ? n + 1 : n;
}

/** What the real-path checks of one audit run share: the repository root's real path and the answer already found for each folder, so a folder of many files costs one real-path call. */
interface Roots {
  rootReal: string | undefined;
  folders: Map<string, boolean>;
}

/** The real path of a folder or file, spelled by one function for the root and every folder so short names and drive letters compare alike; undefined when it cannot be resolved. */
function realOf(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch {
    return undefined;
  }
}

/** True when the real path of `folder` is the repository root or lies under it; letter case is ignored on Windows, where paths compare that way. */
function folderInside(roots: Roots, folder: string): boolean {
  const known = roots.folders.get(folder);
  if (known !== undefined) return known;
  const rootReal = roots.rootReal;
  const real = rootReal === undefined ? undefined : realOf(folder);
  let inside = false;
  if (rootReal !== undefined && real !== undefined) {
    const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);
    const root = fold(rootReal);
    const here = fold(real);
    inside = here === root || here.startsWith(root.endsWith(sep) ? root : root + sep);
  }
  roots.folders.set(folder, inside);
  return inside;
}

/** The text of one tracked file (`rel` under the repository), or undefined when its folder resolves outside the repository, it is not a regular file, is over the size cap, holds a NUL byte near its start, or is gone. */
function readTracked(roots: Roots, rel: string): string | undefined {
  if (roots.rootReal === undefined) return undefined;
  const path = join(roots.rootReal, rel);
  try {
    if (!folderInside(roots, dirname(path))) return undefined;
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > TREE_FILE_MAX) return undefined;
    const bytes = readFileSync(path);
    if (bytes.subarray(0, BINARY_HEAD).includes(0)) return undefined;
    return bytes.toString('utf8').replace(/\r\n/g, '\n');
  } catch {
    return undefined;
  }
}

/** The tracked copies `accord skills sync` writes that still equal their render: a copy edited by hand is not exempt, so it is counted and scanned like any other file. */
function exactCopies(roots: Roots, tracked: readonly string[], rendered: readonly SkillFile[]): string[] {
  const present = new Set(tracked);
  const same: string[] = [];
  for (const f of rendered) {
    if (!present.has(f.path)) continue;
    const text = readTracked(roots, f.path);
    if (text !== undefined && normaliseText(text) === f.text) same.push(f.path);
  }
  return same;
}

/** Group 4 of the audit: the facts and gaps of the tracked tree, read until the time box is spent. */
export function auditCode(ctx: CommandContext, tracked: readonly string[], deps: CodeDeps): { facts: AuditFact[]; gaps: AuditGap[] } {
  const config = ctx.snapshot.config;
  const bound = maxFileLines(config);
  const roots: Roots = { rootReal: realOf(ctx.root), folders: new Map() };
  const exempt = exactCopies(roots, tracked, deps.rendered());
  // a finished ticket's files under the archive are never opened here, however large: the audit answers as without them
  const candidates = tracked.filter((p) => !isArchivePath(p) && !notSource(p) && !slopSkipped(p, config?.generated ?? [], exempt));
  const spec = slopSpec(ctx.snapshot);
  const long: { path: string; n: number }[] = [];
  const hot: { path: string; n: number; kinds: string[] }[] = [];
  let unscanned = 0;
  let scanned = 0;
  let skipped = 0;
  let cutAt: number | undefined;
  const started = Date.now();
  for (const path of candidates) {
    if (Date.now() - started >= deps.budgetMs()) {
      cutAt = scanned;
      break;
    }
    const text = readTracked(roots, path);
    if (text === undefined) {
      skipped++;
      continue;
    }
    scanned++;
    const n = lineCount(text);
    if (n > bound) long.push({ path, n });
    const hits = slopHitsOfText(spec, path, text);
    const found = hits.filter((h) => h.kind !== UNSCANNED);
    unscanned += hits.length - found.length;
    if (found.length > 0) hot.push({ path, n: found.length, kinds: [...new Set(found.map((h) => h.kind))] });
  }
  return codeGaps({ bound, long, hot, scanned, skipped, unscanned, cutAt });
}
