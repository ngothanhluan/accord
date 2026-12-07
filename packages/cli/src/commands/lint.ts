// CLI-05 `accord lint`: one call into the pure engine, one printer, one exit code. The text form wraps
// core's renderText (D-60); `--json` prints the LintResult verbatim, with no envelope and no wrapper
// key, so `jq '.findings[]'` works with no unwrapping (D-98).
import { lintSnapshot, renderText } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { gitDefaultRef } from '../load/fs.js';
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

export function lint(ctx: CommandContext, options: { json?: boolean; base?: string }): number {
  const base = productBase(ctx, options.base);
  const result = lintSnapshot(base === undefined ? ctx.snapshot : { ...ctx.snapshot, productBase: base });
  ctx.stdout.write(
    options.json ? JSON.stringify(result, null, 2) + '\n' : colourFindings(renderText(result), ctx.stdout),
  );
  // D-56: an error finding fails the command; a warning never changes the exit code.
  return result.errors > 0 ? 1 : 0;
}
