// Phase 10.1.1 D-03, D-04: `accord coverage check <reply> --package <file> [--area <prefix>]...` refuses a reviewer reply that skips a file its package requires, the way `accord scout check` refuses
// a scout report: it names every missing file and the next step (dispatch the same lens once more, then tell the owner). `accord coverage areas <prefix>... --package <file>` proves an area split of a large
// package leaves no required file in no area. The package must be a file `accord diff-package --out` wrote directly under the git-ignored `.accord-reports/_diff/` folder, which the read-only reviewers
// cannot write, so a reply or a diff cannot supply its own list; the list is read from the package's first `## Coverage` heading (core's `readCoverage`). Nothing here writes, spawns a process or calls a model.
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { checkCoverage, readCoverage } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { DIFF_FOLDER, REPORT_DIR } from '../load/report.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';

/** A reply is a few lines per file; a larger file is refused unread. */
const MAX_REPLY_BYTES = 1024 * 1024;
/** A package holds a diff; the cap of every other git read here. */
const MAX_PACKAGE_BYTES = 128 * 1024 * 1024;

const said = (text: string): string => shown(text.replace(/\\/g, '/'));

/**
 * T-10.1.1-24: the text of the package named by `file`. It must be a regular file directly inside `<root>/.accord-reports/_diff/` (the folder `diff-package --out` writes, never the head export below it, whose
 * files a pull request chooses), reached through no link: every other path is a UsageError (exit 2) and nothing is read.
 */
function readPackage(root: string, cwd: string, file: string): string {
  const name = said(file);
  const outside = (): UsageError => new UsageError(`${name} is not a package: --package takes a file accord diff-package --out wrote in ${REPORT_DIR}/${DIFF_FOLDER}/`);
  const folder = join(root, REPORT_DIR, DIFF_FOLDER);
  for (const part of [join(root, REPORT_DIR), folder]) {
    const found = lstatSync(part, { throwIfNoEntry: false });
    if (found === undefined || !found.isDirectory()) throw outside();
  }
  let real: string;
  try {
    real = realpathSync.native(resolve(cwd, file));
  } catch (err) {
    throw new UsageError(said(`cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`));
  }
  const inside = relative(realpathSync.native(folder), real);
  if (inside === '' || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside) || inside.includes(sep)) throw outside();
  const stat = statSync(real);
  if (!stat.isFile()) throw outside();
  if (stat.size > MAX_PACKAGE_BYTES) throw new UsageError(`${name} is over 128 MiB (${stat.size} bytes)`);
  return readFileSync(real, 'utf8');
}

/** The reply's text: a regular file of at most 1 MiB, else a UsageError. */
function readReply(cwd: string, file: string): string {
  const abs = resolve(cwd, file);
  const name = said(file);
  let stat;
  try {
    stat = statSync(abs);
  } catch (err) {
    throw new UsageError(said(`cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`));
  }
  if (!stat.isFile()) throw new UsageError(`${name} is not a regular file`);
  if (stat.size > MAX_REPLY_BYTES) throw new UsageError(`${name} is over 1 MiB (${stat.size} bytes); a coverage reply is a few lines per file`);
  return readFileSync(abs, 'utf8');
}

/** The paths of the package a coverage command reads; a package with no `## Coverage` heading is a UsageError. */
function requiredOf(ctx: CommandContext, cwd: string, file: string | undefined): string[] {
  if (file === undefined) throw new UsageError('--package <file> is required: the package accord diff-package --out wrote');
  const read = readCoverage(readPackage(ctx.root, cwd, file));
  if (typeof read === 'string') throw new UsageError(read);
  return read.required;
}

/** An area is a folder prefix ending in `/`, or one changed file whole; a path is in it when it starts with the prefix, or is the file. */
const inArea = (prefix: string, path: string): boolean => (prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix);

function assertPrefix(prefix: string, required: readonly string[]): void {
  if (prefix === '' || !(prefix.endsWith('/') || required.includes(prefix))) {
    throw new UsageError(`an area is a folder prefix ending in / or one changed file of the package: ${said(prefix)}`);
  }
}

export interface CoverageCheckOptions {
  package?: string;
  area?: string[];
}

/**
 * D-03, D-04: exit 0 printing `coverage check passed: <read> of <n> files read, <k> skipped` and a `skipped:` line for each file the reply says it did not read; exit 1 printing `fail:` and the missing files and, last, the next step; exit 2
 * for a usage error (package outside the report folder, unreadable or oversized reply, an area holding no file of the package). With `--area` only the files under the given prefixes are required.
 */
export function coverageCheckCommand(ctx: CommandContext, reply: string, cwd: string, o: CoverageCheckOptions): number {
  const all = requiredOf(ctx, cwd, o.package);
  const areas = o.area ?? [];
  for (const prefix of areas) {
    assertPrefix(prefix, all);
    if (!all.some((p) => inArea(prefix, p))) throw new UsageError(`the area ${said(prefix)} holds no file this package requires`);
  }
  const required = areas.length === 0 ? all : all.filter((p) => areas.some((a) => inArea(a, p)));
  const result = checkCoverage(readReply(cwd, reply), required);
  const skipped = result.skipped.map((s) => `skipped: ${shown(s.path)} — ${shown(s.reason)}\n`).join('');
  if (!result.started || result.missing.length > 0) {
    if (!result.started) ctx.stdout.write('fail: the reply does not start with a Coverage: block\n');
    ctx.stdout.write(`fail: missing coverage: ${result.missing.map(shown).join(', ')}\n${skipped}`);
    ctx.stdout.write('next: dispatch the same lens once more, naming these files; if it misses again, tell the owner "lens <name> did not read: <files>" and never count it as full coverage\n');
    return 1;
  }
  // review WR-05: a skipped file is never read, so the pass line says how many files were read and how many were skipped
  const skips = new Set(result.skipped.map((s) => s.path)).size;
  ctx.stdout.write(`coverage check passed: ${required.length - skips} of ${required.length} files read, ${skips} skipped\n${skipped}`);
  return 0;
}

/**
 * D-01, T-10.1.1-26: a package over about 1500 changed lines is reviewed by one reviewer per area. This prints each area's file count and exits 1 naming every required file that lies in no area, so the split
 * cannot leave a file unread; exit 0 prints `areas cover all <n> files`.
 */
export function coverageAreasCommand(ctx: CommandContext, cwd: string, o: { package?: string }, prefixes: string[]): number {
  const required = requiredOf(ctx, cwd, o.package);
  if (prefixes.length === 0) throw new UsageError('give at least one area: a folder prefix ending in /, or one changed file');
  for (const prefix of prefixes) assertPrefix(prefix, required);
  for (const prefix of prefixes) ctx.stdout.write(`area ${shown(prefix)}: ${required.filter((p) => inArea(prefix, p)).length} files\n`);
  const loose = required.filter((p) => !prefixes.some((a) => inArea(a, p)));
  if (loose.length > 0) {
    ctx.stdout.write(`fail: in no area: ${loose.map(shown).join(', ')}\n`);
    return 1;
  }
  ctx.stdout.write(`areas cover all ${required.length} files\n`);
  return 0;
}
