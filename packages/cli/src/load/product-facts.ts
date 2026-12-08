// What `accord gate done` reads of the product files for gate.product-after-review: their texts at each commit the ticket's ticks and review were made against and at HEAD, read for the gated ticket alone.
// A file is read only when it is a regular file at both commits; any git failure is an `error` entry, which the rule reports (fail closed). Nothing here writes.
import { execFileSync } from 'node:child_process';
import { isSha, PRODUCT_FILES, shaEqual } from '@accord-dev/accord-core';
import type { ProductSince, RepoSnapshot } from '@accord-dev/accord-core';
import { gitFilesAt } from './fs.js';

const GIT = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };

/** The first line of git's own complaint, or a plain word when it said nothing. */
const whyGit = (e: unknown): string => {
  const line = String((e as { stderr?: string }).stderr ?? '').split('\n').find((l) => l.trim() !== '');
  return line === undefined ? 'git failed' : line.replace(/^fatal: /, '').trim();
};

/** The product files at `ref`, as texts; a path that is no regular file there (a link, a folder) is an error, a path that is absent is left out. */
function productAt(root: string, ref: string): { texts: Record<string, string> } | { error: string } {
  let listing: string;
  try {
    listing = execFileSync('git', ['ls-tree', '-z', ref, '--', ...PRODUCT_FILES.map((p) => ':(literal)' + p)], { cwd: root, ...GIT });
  } catch (e) {
    return { error: whyGit(e) };
  }
  for (const record of listing.split('\0')) {
    const m = /^(\d+) (\w+) [0-9a-f]+\t([\s\S]+)$/.exec(record);
    if (m !== null && !(m[2] === 'blob' && (m[1] === '100644' || m[1] === '100755'))) return { error: `${m[3]} is a link or not a regular file` };
  }
  try {
    return { texts: gitFilesAt(root, ref, PRODUCT_FILES) };
  } catch (e) {
    return { error: e instanceof Error ? e.message.split('\n')[0] : 'git failed' };
  }
}

/**
 * The commits a lane M ticket's ticks (`verified_commit`) and review (verification.md's `commit:`) were made against, lower case, and a lane S ticket's one commit, the last review round's (`reviewCommit`, read by
 * the caller). A recorded commit that is HEAD is left out of a lane M ticket (nothing came after it); a commit not in this clone is an `error` entry.
 */
export function gitProductSince(root: string, snapshot: RepoSnapshot, id: string, reviewCommit?: string): { productSince?: Record<string, ProductSince> } {
  const host = snapshot.git?.commit;
  if (host === undefined || !isSha(host) || !Object.hasOwn(snapshot.tickets, id)) return {};
  const ticket = snapshot.tickets[id];
  const verification = Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id] : undefined;
  const recorded =
    ticket.frontmatter?.lane === 'S'
      ? [reviewCommit]
      : [ticket.frontmatter?.verified_commit, verification?.frontmatter?.commit].filter((c) => c !== undefined && !shaEqual(c, host));
  const shas = [...new Set(recorded.filter((c): c is string => c !== undefined && isSha(c)).map((c) => c.toLowerCase()))];
  if (shas.length === 0) return {};
  const out: Record<string, ProductSince> = {};
  const head = productAt(root, 'HEAD');
  for (const sha of shas) {
    try {
      execFileSync('git', ['cat-file', '-e', sha + '^{commit}'], { cwd: root, ...GIT });
    } catch {
      out[sha] = { error: `commit ${sha.slice(0, 7)} is not in this clone` };
      continue;
    }
    const then = productAt(root, sha);
    if ('error' in then) out[sha] = { error: then.error };
    else if ('error' in head) out[sha] = { error: head.error };
    else out[sha] = { before: then.texts, after: head.texts };
  }
  return { productSince: out };
}
