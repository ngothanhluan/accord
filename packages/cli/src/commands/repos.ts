// Phase 08.9.3 D-01, D-02: `accord repos set <name> <path>` stores where the clone of another repository (declared under `repos:` in accord/config.yml by its remote URL) lives on this machine,
// and `accord repos status` reads each one back. Both read and write only; nothing is cloned, fetched, switched or touched in the other repository (D-02, D-04). The CLI has no prompt: a skill asks the
// person where the clone is, and its answer ends in `accord repos set`.
// D-05, D-04: `accord repos baseline <name> --id <id>` is the one command here that reaches the network: it fetches the other clone's origin (no prompt) and reads the tip of its default branch, so a plan
// is written against what that repository's teammates have merged and no session runs git in another folder. The fetch moves remote-tracking refs only (D-10: the clone is never switched or touched).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isSha, linkStep, newestPr, prOf, SAFE_ID, workOf } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { defaultRefOf, gitSliceTip, UsageError } from '../load/fs.js';
import { ghFirstLine, ghRepoOf, ghRun } from '../load/gh.js';
import { canonical, checkClone, collisionOf, collisionText, pushText, REPO_NAME, redactUrl, resolveRepo, samePath, storeRepoPath, toPosix } from '../load/repos.js';
import { REPORT_DIR } from '../load/report.js';
import { shown } from '../load/script-trust.js';
import { openPrHoldingTip, prHoldsSlice } from '../load/slice-pr.js';
import type { Holds } from '../load/slice-pr.js';
import { sliceHomeOf, sliceTipOf } from '../load/slice-size.js';
import type { CommandContext } from '../run.js';
import { requireTicket } from './lane-args.js';
import { gitNoPrompt, listWorktrees, readRecorded } from './worktree.js';

/** The names `repos:` declares, in name order. */
const declared = (ctx: CommandContext): string[] => Object.keys(ctx.snapshot.config?.repos ?? {}).sort();

/**
 * `accord repos set <name> <path>`: store the clone at `path` (made absolute against `cwd`, kept with forward slashes) as where `name` lives. Refused with exit 2, storing nothing, unless `name` is declared,
 * `path` is a clone (a `.git` folder: a linked worktree has a `.git` file and a plain folder none) and its configured origin names `repos.<name>.remote`.
 */
export function reposSet(ctx: CommandContext, name: string, path: string, cwd: string): number {
  const names = declared(ctx);
  const entry = ctx.snapshot.config?.repos;
  if (entry === undefined || !Object.hasOwn(entry, name)) {
    throw new UsageError(
      names.length === 0
        ? `accord/config.yml declares no repository (repos:), so there is no ${name} to store; nothing was stored`
        : `${name} is not declared in accord/config.yml; it declares ${names.join(', ')}; nothing was stored`,
    );
  }
  const where = canonical(resolve(cwd, path));
  const remote = entry[name].remote;
  const check = checkClone(where, remote);
  if (!check.ok) {
    if (check.why === 'origin') {
      throw new UsageError(
        `the clone at ${where} has origin ${check.origin === undefined ? 'none' : redactUrl(check.origin)}, not ${redactUrl(remote)} (repos.${name}.remote); nothing was stored; ` +
          `if the clone's origin uses an ssh alias host or is a fork, declare the https form: repos.${name}.remote: https://github.com/<owner>/<repo>`,
      );
    }
    if (check.why === 'push') throw new UsageError(`the clone at ${where}: ${pushText(check.push, remote, name)}; nothing was stored`);
    throw new UsageError(
      check.why === 'no-folder'
        ? `${where} is not a folder; nothing was stored`
        : `${where} is not a clone: it has no .git folder of its own (a linked worktree or a plain folder is no clone); nothing was stored`,
    );
  }
  const clash = collisionOf(ctx.root, name, where);
  if (clash !== undefined) throw new UsageError(`${where} ${collisionText(clash)}; nothing was stored`);
  try {
    storeRepoPath(ctx.root, name, where);
  } catch (e) {
    throw new UsageError(`could not store the path of ${name}: ${(e as Error).message}`);
  }
  ctx.stdout.write(`repos: ${name} -> ${where}\n`);
  return 0;
}

/**
 * `accord repos status`: one line per declared repository, `<name>: <path> (stored)` for a verified clone and the refusal line otherwise; exit 2 after the last line when any is refused or not found.
 * With a ticket id (Phase 08.9.3 D-07) it prints the facts of that ticket's other repositories instead: see `reposTicketStatus`.
 */
export function reposStatus(ctx: CommandContext, id?: string): number {
  if (id !== undefined) return reposTicketStatus(ctx, id);
  const names = declared(ctx);
  if (names.length === 0) {
    ctx.stdout.write('repos: none declared in accord/config.yml\n');
    return 0;
  }
  let code = 0;
  for (const name of names) {
    const found = resolveRepo(ctx.root, ctx.snapshot.config, name);
    if ('refused' in found) {
      ctx.stdout.write(found.refused + '\n');
      code = 2;
    } else {
      ctx.stdout.write(`${name}: ${found.path} (${found.how})\n`);
    }
  }
  return code;
}

/** What the newest pull request of a slice branch is, as parsed fields only (Ruling R17, T-08.9.3-29): a number, a state, a draft flag and a 40-hex merge commit; nothing else of the pull request is kept. */
type Pr =
  | { kind: 'none' }
  | { kind: 'found'; number: number; state: 'open' | 'draft' | 'merged' | 'closed'; merge?: string }
  | { kind: 'unavailable'; why: string };

const HEX40 = /^[0-9a-f]{40}$/i;
const SHAPE = 'gh answered with a pull request list accord does not read';

/** One row of `gh pr list` or the view of one pull request, as far as it is read: a whole number, a state, a draft flag, a merge commit and the head commit. */
interface PrRow {
  number: number;
  state?: unknown;
  isDraft?: unknown;
  mergeCommit?: { oid?: unknown } | null;
  headRefOid?: unknown;
}

/** The pull request a row tells of, as parsed fields only; undefined for a state this command does not read. */
function foundOf(row: PrRow): Pr | undefined {
  if (row.state === 'OPEN') return { kind: 'found', number: row.number, state: row.isDraft === true ? 'draft' : 'open' };
  if (row.state === 'CLOSED') return { kind: 'found', number: row.number, state: 'closed' };
  if (row.state === 'MERGED') {
    const oid = row.mergeCommit?.oid;
    return { kind: 'found', number: row.number, state: 'merged', ...(typeof oid === 'string' && HEX40.test(oid) ? { merge: oid.toLowerCase() } : {}) };
  }
  return undefined;
}

/** What was read for a slice: its pull request, and what was set aside because it does not hold the slice's commits. */
interface PrRead {
  pr: Pr;
  /** The linked pull request whose head does not hold the slice. */
  unheld?: number;
  /** The newest pull request found by branch name whose head does not hold the slice (a sibling ticket's branch of the same name). */
  other?: number;
}

/** Whether the head `gh` gave holds slice `n` of `id` in `repo`, read from git alone with no fetch: a head that is not in the clone, or no head at all, is `unknown`, and only `not` sets a pull request aside. */
function holdsOf(ctx: CommandContext, id: string, n: number, repo: string | undefined, head: unknown): Holds {
  if (typeof head !== 'string' || !HEX40.test(head)) return 'unknown';
  return prHoldsSlice(ctx.root, ctx.snapshot, id, n, head.toLowerCase(), repo, { fetch: false, find: { store: false } });
}

/** Pull request `number` of the repository `slug`, read with `gh pr view` (a read verb): its parsed fields and its head commit. A failed call or an answer that does not parse is `unavailable`. */
function readLinked(ctx: CommandContext, slug: string | undefined, number: number): { pr: Pr; head?: unknown } {
  let view: unknown;
  try {
    view = JSON.parse(ghRun(ctx.root, ['pr', 'view', String(number), '--json', 'number,state,isDraft,mergeCommit,headRefOid'], ctx.env, slug));
  } catch (err) {
    return { pr: { kind: 'unavailable', why: ghFirstLine(err) } };
  }
  const row = view as PrRow | null;
  const found = typeof row === 'object' && row !== null && row.number === number ? foundOf(row) : undefined;
  return found === undefined ? { pr: { kind: 'unavailable', why: `gh answered with a pull request accord does not read` } } : { pr: found, head: (row as PrRow).headRefOid };
}

/**
 * The lines for the slices of THIS repository whose ledger link does not hold the slice's commits, so the step a refused `gate done` prints (`accord repos status <id>`) leads somewhere for a slice that is not in another
 * repository too: the linked pull request is read with `gh pr view` (a read verb, this checkout's repository) and set aside only when git shows its head does not hold the slice; then, when an open pull request from another head
 * holds the slice's tip, the `accord pr link` line that records it is printed, behind the higher pull request lines to delete first when the record holds any (`linkStep`; never run from here). A link `gh` cannot read,
 * or one that holds, prints nothing.
 */
function ownLinkLines(ctx: CommandContext, id: string, slices: readonly { n: number; repo?: string }[]): string[] {
  const links = workOf(ctx.snapshot, id)?.ledger?.slices;
  if (links === undefined) return [];
  const out: string[] = [];
  for (const n of [...new Set(slices.filter((s) => s.repo === undefined).map((s) => s.n))].sort((a, b) => a - b)) {
    const link = prOf(links, n);
    if (link === undefined) continue;
    const read = readLinked(ctx, undefined, link);
    if (read.pr.kind === 'unavailable' || holdsOf(ctx, id, n, undefined, read.head) !== 'not') continue;
    out.push(`slice ${n}: pr #${link} (linked; does not hold this slice's commits)`);
    const tip = sliceTipOf(ctx.root, ctx.snapshot, id, n, { store: false });
    const open = tip === undefined || tip.source !== 'branch' ? undefined : openPrHoldingTip(ctx.root, tip.sha, undefined, ctx.env);
    if (open !== undefined && open !== link) out.push(linkStep(id, links, n, open));
  }
  return out;
}

/**
 * The pull request of slice `n` of `id`, built in the repository `name` on `branch`, in the repository `slug` (`<owner>/<repo>`, or undefined when the remote is not a github.com one). The ledger's link is read first, by
 * `gh pr view`, and trusted unless its head is shown not to hold the slice's commits; then, with no link or one that does not hold, the newest pull request whose head is the slice's branch by `gh pr list`, kept under
 * the same check. A failed call or an answer that does not parse is `unavailable`, never `none`.
 */
function readPr(ctx: CommandContext, id: string, name: string, n: number, slug: string | undefined, branch: string): PrRead {
  if (slug === undefined) return { pr: { kind: 'unavailable', why: `${name}'s remote is not a github.com repository` } };
  let unheld: number | undefined;
  const slices = workOf(ctx.snapshot, id)?.ledger?.slices;
  const link = slices === undefined ? undefined : prOf(slices, n, name);
  if (link !== undefined) {
    const read = readLinked(ctx, slug, link);
    if (read.pr.kind === 'unavailable' || holdsOf(ctx, id, n, name, read.head) !== 'not') return { pr: read.pr };
    unheld = link;
  }
  let list: unknown;
  try {
    list = JSON.parse(ghRun(ctx.root, ['pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state,isDraft,mergeCommit,headRefOid', '--limit', '30'], ctx.env, slug));
  } catch (err) {
    return { pr: { kind: 'unavailable', why: ghFirstLine(err) } };
  }
  if (!Array.isArray(list)) return { pr: { kind: 'unavailable', why: SHAPE } };
  const rows = list.filter((p): p is PrRow => typeof p === 'object' && p !== null && Number.isSafeInteger((p as { number?: unknown }).number) && (p as { number: number }).number > 0);
  const held = rows.filter((p) => holdsOf(ctx, id, n, name, p.headRefOid) !== 'not');
  const newest = newestPr(held);
  const aside = held.length < rows.length ? newestPr(rows.filter((p) => !held.includes(p)))?.number : undefined;
  const extra = { ...(unheld === undefined ? {} : { unheld }), ...(aside === undefined ? {} : { other: aside }) };
  if (newest === undefined) return list.length === 0 || rows.length > 0 ? { pr: { kind: 'none' }, ...extra } : { pr: { kind: 'unavailable', why: SHAPE } };
  return { pr: foundOf(newest) ?? { kind: 'unavailable', why: SHAPE }, ...extra };
}

/** The line a pull request is told in: `pr #41 open draft`, `pr #41 open`, `pr #41 merged <sha>`, `pr #41 closed`, `pr none` or `pr unavailable: <line>`. */
function prLine(pr: Pr): string {
  if (pr.kind === 'none') return 'pr none';
  if (pr.kind === 'unavailable') return `pr unavailable: ${pr.why}`;
  const n = `pr #${pr.number}`;
  return pr.state === 'draft' ? `${n} open draft` : pr.state === 'merged' ? `${n} merged${pr.merge === undefined ? '' : ' ' + pr.merge}` : `${n} ${pr.state}`;
}

/**
 * Phase 08.9.3 D-07, D-04, D-06, D-08: `accord repos status <id>` prints, for each other repository of the ticket's plan (name order), what the verifier copies into `## Repository <name>` of verification.md: the clone,
 * the worktree this repository recorded for the ticket there, the suite (`repos.<name>.tests`) and where to run it, and per slice of that repository its branch, the branch's head in the clone, the newest pull request
 * of that slice read with `gh` (`GH_REPO` from the declared remote, Ruling R17) and the `record:` lines to copy. The ledger's link to a pull request is read first and a link or a branch-name hit whose head does not hold
 * the slice's commits is set aside and said so; when the pull request that holds the slice's tip comes from another head, a `next: accord pr link <id> --slice <n> <PR>` line names it, behind the lines with a higher number to delete first when the record holds any (it is never linked from here); then, for each slice of this repository that comes after a slice whose pull request is not merged, a
 * `held:` line (D-08). It reads and writes nothing: no file, no ref, no `gh` write verb. Exit 2 after the last line when a clone is missing or refused, a pull request cannot be read, or a remote is not a
 * github.com one. Only numbers, states, branch names and shas leave `gh` and git; no text of the other repository is printed.
 */
function reposTicketStatus(ctx: CommandContext, id: string): number {
  if (!SAFE_ID.test(id)) throw new UsageError(`not a ticket id: ${plain(id)}`);
  requireTicket(ctx.snapshot, id);
  const slices = workOf(ctx.snapshot, id)?.plan?.slices ?? [];
  const others = [...new Set(slices.flatMap((s) => (s.repo === undefined ? [] : [s.repo])))].sort();
  if (others.length === 0) {
    ctx.stdout.write(`repos: ${id} has no slice in another repository\n`);
    for (const line of ownLinkLines(ctx, id, slices)) ctx.stdout.write(line + '\n');
    return 0;
  }
  const out = (line: string): void => void ctx.stdout.write(line + '\n');
  let code = 0;
  /** The slices of other repositories whose pull request is not merged, for the held lines. */
  const waiting: { repo: string; n: number; pr?: number }[] = [];
  for (const name of others) {
    const found = resolveRepo(ctx.root, ctx.snapshot.config, name, { store: false });
    if ('refused' in found) {
      out(found.refused);
      code = 2;
      continue;
    }
    out(`repository: ${name}`);
    out(`clone: ${found.path}`);
    const entry = ctx.snapshot.config?.repos?.[name];
    const recorded = readRecorded(ctx.root).find((e) => e.id === id && e.repo === name);
    let wt: string | undefined;
    try {
      wt = recorded !== undefined && listWorktrees(found.path).some((w) => w.prunable === undefined && samePath(w.path, recorded.path)) ? toPosix(recorded.path) : undefined;
    } catch {
      wt = undefined; // a clone git cannot list is no worktree to run a suite in
    }
    out(`worktree: ${wt ?? 'none'}`);
    const tests = entry?.tests;
    if (tests === undefined) out(`suite: none - set repos.${name}.tests`);
    else if (/[^\x20-\x7e\u00a0-\uffff]/.test(tests)) {
      out(`suite: unreadable - repos.${name}.tests holds a control character`);
      code = 2;
    } else out(`suite: ${tests}`);
    out(`suite-dir: ${wt ?? 'none'}`);
    const slug = entry === undefined ? undefined : ghRepoOf(entry.remote);
    const seen = new Set<number>();
    for (const s of slices.filter((x) => x.repo === name).sort((a, b) => a.n - b.n)) {
      if (seen.has(s.n)) continue;
      seen.add(s.n);
      const home = sliceHomeOf(ctx.snapshot, id, s.n);
      if (home === undefined) {
        out(`slice ${s.n}: pr unavailable: ${id} slice ${s.n} names no branch`);
        code = 2;
        continue;
      }
      const head = gitSliceTip(found.path, home.branch);
      const read = readPr(ctx, id, name, s.n, slug, home.branch);
      const pr = read.pr;
      out(`slice ${s.n}: branch ${home.branch}`);
      out(`slice ${s.n}: head ${head ?? 'none'}`);
      if (pr.kind === 'none' && read.unheld !== undefined) out(`slice ${s.n}: pr #${read.unheld} (linked; does not hold this slice's commits)`);
      else if (pr.kind === 'none' && read.other !== undefined) out(`slice ${s.n}: pr none (#${read.other} on ${home.branch} does not hold this slice's commits)`);
      else out(`slice ${s.n}: ${prLine(pr)}`);
      if (pr.kind === 'found' && read.unheld !== undefined) out(`slice ${s.n}: note: the linked #${read.unheld} does not hold this slice's commits`);
      out(`record: Slice: ${s.n}`);
      if (pr.kind === 'found') out(`record: PR: #${pr.number}`);
      if (head !== undefined) out(`record: Verified head: ${head}`);
      if (pr.kind === 'found' && pr.merge !== undefined) out(`record: Merged: ${pr.merge}`);
      // the pull request that is the slice's may come from another head than its branch: say which one holds the slice's tip and how to link it, and never link it from here
      if (head !== undefined && slug !== undefined && (pr.kind === 'none' || (pr.kind === 'found' && pr.state === 'closed'))) {
        const open = openPrHoldingTip(ctx.root, head, slug, ctx.env);
        if (open !== undefined && open !== read.unheld && open !== read.other) out(linkStep(id, workOf(ctx.snapshot, id)?.ledger?.slices, s.n, open, name));
      }
      if (pr.kind === 'unavailable') code = 2;
      else if (!(pr.kind === 'found' && pr.state === 'merged')) waiting.push({ repo: name, n: s.n, ...(pr.kind === 'found' ? { pr: pr.number } : {}) });
    }
  }
  // D-08: a slice of this repository after a slice of another repository whose pull request has not merged waits for it
  const own = [...new Set(slices.filter((s) => s.repo === undefined).map((s) => s.n))].sort((a, b) => a - b);
  for (const n of own) {
    for (const w of waiting.filter((x) => x.n < n)) out(`held: slice ${n} waits for ${w.repo} slice ${w.n} (${w.pr === undefined ? 'no pull request yet' : '#' + w.pr})`);
  }
  for (const line of ownLinkLines(ctx, id, slices)) out(line);
  return code;
}

const NOTHING = '; nothing was written';
const FETCH_LIMIT_MS = 120_000;
const LIST_LIMIT_MS = 60_000;
/** The most output of one `git ls-tree` read: a repository of a few million files still fits, and one that does not is refused rather than cut. */
const LIST_BUFFER = 512 * 1024 * 1024;

/** Text that goes into a refusal: control characters made visible and no backslash (a usage error prints every one as a slash). */
const plain = (text: string): string => shown(text.replace(/\\/g, '/'));

/** The first line git said. */
const said = (e: unknown): string => plain(String((e as { stderr?: unknown }).stderr ?? (e as Error).message ?? e).trim().split('\n')[0]);

/**
 * D-05, D-04: `accord repos baseline <name> --id <id>`. Fetches the clone's origin without a prompt (remote-tracking refs only: no tags, no submodules, no prune; HEAD, index, working tree and local branches
 * stay as they were, D-10), prints `baseline_<name>: <40-hex sha>` of origin's default branch tip (R5), and writes that commit's tracked paths, one per line, to `.accord-reports/<id>/repos/<name>.files`
 * in this checkout (git-ignored like every report), followed by `files: <path>` and `count: <n>`. A path with a line break in it is left out and counted on a `skipped:` line. Refused with exit 2 and nothing
 * written when --id is missing or no ticket of this checkout, the name is not declared, there is no clone (the D-02 line), a report folder is a link, or a git step fails.
 */
export function reposBaseline(ctx: CommandContext, name: string, o: { id?: string }): number {
  const id = o.id;
  if (id === undefined) throw new UsageError('accord repos baseline needs --id <ticket id>, the ticket whose report folder gets the file list' + NOTHING);
  if (!SAFE_ID.test(id)) throw new UsageError(`not a ticket id: ${plain(id)}${NOTHING}`);
  requireTicket(ctx.snapshot, id);
  if (!REPO_NAME.test(name)) throw new UsageError(`not a repository name: ${plain(name)}${NOTHING}`);
  const found = resolveRepo(ctx.root, ctx.snapshot.config, name);
  if ('refused' in found) throw new UsageError(found.refused);
  const clone = found.path;
  // a link in the report folder is refused before the network is touched
  const rel = `${REPORT_DIR}/${id}/repos/${name}.files`;
  const ignore = `${REPORT_DIR}/.gitignore`;
  assertNoLink(ctx.root, ignore);
  assertNoLink(ctx.root, rel);
  try {
    gitNoPrompt(clone, ['fetch', '--no-prune', '--no-tags', '--no-recurse-submodules', 'origin'], FETCH_LIMIT_MS);
  } catch (e) {
    throw new UsageError(`${name}: git fetch origin failed in ${clone}: ${said(e)}${NOTHING}`);
  }
  const ref = defaultRefOf(clone);
  if (ref === undefined || !ref.startsWith('refs/remotes/origin/')) {
    throw new UsageError(`${name}: the clone at ${clone} has no default branch of origin (origin/HEAD, origin/main or origin/master) after the fetch${NOTHING}`);
  }
  let sha: string;
  let listing: string;
  try {
    const git = (args: string[]): string => execFileSync('git', args, { cwd: clone, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: LIST_LIMIT_MS, maxBuffer: LIST_BUFFER, windowsHide: true });
    sha = git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
    if (!isSha(sha)) throw new Error('git rev-parse did not print a commit name');
    listing = git(['ls-tree', '-r', '--name-only', '-z', sha]);
  } catch (e) {
    throw new UsageError(`${name}: could not read ${ref} in ${clone}: ${said(e)}${NOTHING}`);
  }
  const all = listing.split('\0').filter((p) => p !== '');
  const paths = all.filter((p) => !/[\r\n]/.test(p));
  mkdirSync(join(ctx.root, REPORT_DIR, id, 'repos'), { recursive: true });
  if (!existsSync(join(ctx.root, ...ignore.split('/')))) writeFileSync(join(ctx.root, ...ignore.split('/')), '*\n');
  writeFileSync(join(ctx.root, ...rel.split('/')), paths.map((p) => p + '\n').join(''), 'utf8');
  ctx.stdout.write(`baseline_${name}: ${sha}\n`);
  ctx.stdout.write(`files: ${toPosix(ctx.root).replace(/\/+$/, '')}/${rel}\n`);
  ctx.stdout.write(`count: ${paths.length}\n`);
  if (all.length > paths.length) ctx.stdout.write(`skipped: ${all.length - paths.length} path(s) with a line break in the name\n`);
  return 0;
}

