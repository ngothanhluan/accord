// What `accord gate done` reads of the product files for gate.product-after-review: their texts at each commit the ticket's ticks and review were made against and at HEAD, read for the gated ticket alone.
// A file is read only when it is a regular file at both commits; any git failure is an `error` entry, which the rule reports (fail closed). Nothing here writes.
import { execFileSync } from 'node:child_process';
import { BUSINESS_RULES_FILE, claimPinBefore, isSha, mapLayoutOf, normaliseText, PRODUCT_FILES, PRODUCT_RULES_FROM, scannedAddedLines, SECURITY_FILE } from '@accord-dev/accord-core';
import type { ProductSince, RepoSnapshot, RuleTexts } from '@accord-dev/accord-core';
import { catBatch, defaultRefOf, gitFilesAt, isAncestorOf } from './fs.js';
import { packageDiff, roundOneBase } from './package-diff.js';
import { resolveCommit } from './product.js';
import { shown } from './script-trust.js';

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
 * the caller). A recorded commit that is HEAD is read too, so an answer of the owner that was never written is seen; a commit not in this clone is an `error` entry.
 */
export function gitProductSince(root: string, snapshot: RepoSnapshot, id: string, reviewCommit?: string): { productSince?: Record<string, ProductSince> } {
  const host = snapshot.git?.commit;
  if (host === undefined || !isSha(host) || !Object.hasOwn(snapshot.tickets, id)) return {};
  const ticket = snapshot.tickets[id];
  const verification = Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id] : undefined;
  const recorded =
    ticket.frontmatter?.lane === 'S'
      ? [reviewCommit]
      : [ticket.frontmatter?.verified_commit, verification?.frontmatter?.commit];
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
  return { productSince: withChanged(root, snapshot, id, out) };
}

/**
 * The lines the ticket's branch adds and the paths it changes (its package, from the base of the first review round to HEAD), added to every entry whose security.md differs between the two sides: a pattern
 * proposed after the review is tried on them. Read once and only then; a base that is not known or a git failure leaves them out, and the rule reports that it could not read them.
 */
function withChanged(root: string, snapshot: RepoSnapshot, id: string, entries: Record<string, ProductSince>): Record<string, ProductSince> {
  const differs = (e: ProductSince): boolean => !('error' in e) && normaliseText(e.before[SECURITY_FILE] ?? '') !== normaliseText(e.after[SECURITY_FILE] ?? '');
  if (!Object.values(entries).some(differs)) return entries;
  let changed: { added: string[]; paths: string[] } | undefined;
  try {
    const def = defaultRefOf(root);
    const base = roundOneBase(root, snapshot, id, { defaultRef: def });
    if (base !== undefined) {
      const pkg = packageDiff(root, { base, head: 'HEAD', def, allowPlainLog: false, mapLayout: mapLayoutOf(snapshot) });
      changed = { added: scannedAddedLines(pkg.diff, { generated: snapshot.config?.generated ?? [] }), paths: pkg.changed };
    }
  } catch {
    changed = undefined;
  }
  if (changed === undefined) return entries;
  const { added, paths } = changed;
  return Object.fromEntries(Object.entries(entries).map(([sha, e]) => [sha, differs(e) ? { ...e, added, paths } : e]));
}

/**
 * The business rules text the rule hash check compares with a ticket's record, read in one `git cat-file --batch`: at HEAD, at the commit `base` names (the pull request's base tip, never the merge base) and at
 * the ticket's claim commit, which the caller's claim fact names. A file absent at a revision that was read is the empty text. A `base` that names no commit is said once through `warn` and leaves the base out,
 * so it neither passes nor fails the ticket on its own. Nothing is read for a ticket claimed before the product release, for a HEAD already in the default branch's history or when the snapshot has no HEAD; any git failure is an `error` entry. A link is never
 * followed: git hands back the link's own text, which holds no rule.
 */
export function gitRuleTexts(root: string, snapshot: RepoSnapshot, id: string, base: string | undefined, warn: (line: string) => void): { ruleTexts?: Record<string, RuleTexts> } {
  const host = snapshot.git?.commit;
  if (host === undefined || !isSha(host) || !Object.hasOwn(snapshot.tickets, id) || snapshot.tickets[id].frontmatter?.lane === undefined) return {};
  if (claimPinBefore(snapshot, id, PRODUCT_RULES_FROM)) return {};
  // a checkout already inside the default branch's history is merged: a rule the ticket names that changed since is a line of status and a gap of audit, never a gate error
  const def = defaultRefOf(root);
  if (def !== undefined && isAncestorOf(root, host, def) === true) return {};
  const claimFact = Object.hasOwn(snapshot.claimPins ?? {}, id) ? snapshot.claimPins?.[id] : undefined;
  const claim = claimFact === undefined || 'error' in claimFact ? undefined : claimFact.sha;
  let baseSha: string | undefined;
  if (base !== undefined) {
    baseSha = resolveCommit(root, base);
    if (baseSha === undefined) warn(`the base ${shown(base)} names no commit, so the business rules at the base were not compared`);
  }
  const revs = [['head', 'HEAD'], ...(baseSha === undefined ? [] : [['base', baseSha]]), ...(claim === undefined ? [] : [['claim', claim]])] as const;
  try {
    const texts = catBatch(root, revs.map(([, rev]) => rev + ':' + BUSINESS_RULES_FILE), 'the business rules');
    return { ruleTexts: { [id]: Object.fromEntries(revs.map(([key], i) => [key, texts[i] ?? ''])) as RuleTexts } };
  } catch (e) {
    return { ruleTexts: { [id]: { error: e instanceof Error ? e.message.split('\n')[0] : 'git failed' } } };
  }
}
