// CLI-05 `accord lint`: one call into the pure engine, one printer, one exit code. The text form wraps
// core's renderText (D-60); `--json` prints the LintResult verbatim, with no envelope and no wrapper
// key, so `jq '.findings[]'` works with no unwrapping (D-98).
import { lintSnapshot, renderText, siblingDerivations } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { gitDefaultRef } from '../load/fs.js';
import { cloneOf, regularFile } from '../load/place-facts.js';
import { productBaseBytes, resolveCommit } from '../load/product.js';
import { colourFindings } from '../render/color.js';
import type { CommandContext } from '../run.js';

/**
 * The product text of the revision a pull request merges into, for the size cap: `--base <rev>` when given, else the default ref's tip. A revision git cannot resolve, or no default ref,
 * gives a reason and never an exception, so the cap only warns where the base is unknown.
 */
function productBase(ctx: CommandContext, rev: string | undefined): NonNullable<RepoSnapshot['productBase']> | undefined {
  const named = rev ?? gitDefaultRef(ctx.root);
  if (named === undefined) return undefined;
  const commit = resolveCommit(ctx.root, named);
  if (commit === undefined) return { error: 'the base revision names no commit' };
  return productBaseBytes(ctx.root, commit);
}

/**
 * Whether each file a prototype derives from in another repository is a regular file in that repository's clone, and the lines for the ones that could not be read because the clone is not usable. A file never read has no fact,
 * so the rule raises nothing for it; the line says so, once for each file.
 */
function derivedFacts(ctx: CommandContext): { facts: Record<string, boolean>; unread: string[] } {
  const facts: Record<string, boolean> = {};
  const unread: string[] = [];
  for (const { repo, path } of siblingDerivations(ctx.snapshot)) {
    const clone = cloneOf(ctx.root, ctx.snapshot.config, repo);
    if (clone === undefined) continue;
    if ('notChecked' in clone) unread.push(`${repo}:${path}: could not check (${clone.notChecked})`);
    else facts[`${repo}:${path}`] = regularFile(clone.path, path);
  }
  return { facts, unread };
}

export function lint(ctx: CommandContext, options: { json?: boolean; base?: string }): number {
  const base = productBase(ctx, options.base);
  const { facts, unread } = derivedFacts(ctx);
  const result = lintSnapshot({ ...ctx.snapshot, ...(base === undefined ? {} : { productBase: base }), ...(Object.keys(facts).length === 0 ? {} : { derivedFiles: facts }) });
  ctx.stdout.write(
    options.json ? JSON.stringify(result, null, 2) + '\n' : colourFindings(renderText(result), ctx.stdout),
  );
  // a file that could not be read is said after the findings; under --json it goes to stderr so stdout stays the LintResult alone
  for (const line of unread) (options.json ? ctx.stderr : ctx.stdout).write(line + '\n');
  // D-56: an error finding fails the command; a warning never changes the exit code.
  return result.errors > 0 ? 1 : 0;
}
