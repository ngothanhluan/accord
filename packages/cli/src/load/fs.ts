// D-51 filesystem loader: a repository root becomes a SnapshotInput through `git ls-files` and readdir.
// Impure by design (node:fs, node:path, node:child_process are allowed in the CLI package).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { FULL_SHA, appendedBlocks, ARCHIVE_DIR, BUSINESS_RULES_FILE, branchGlob, branchIdCandidates, branchIdOf, branchTemplateOf, branchTypesOf, CALL_SIGN, CONVENTIONS_FILE, DEFAULT_BRANCH_TEMPLATE, expandBranchTypes, GLOSSARY_FILE, isIntactRender, isResearchPath, isResearchRecord, isSha, isSideBranchTip, isTerminalStatus, loadConfig, loadSnapshot, MAP_LAYOUTS, mapLayout, mapLayoutOf, mapPathOf, namedTestIds, normaliseText, ownRecordsOnly, peopleOf, plainMapMode, pinOf, RETIRED_FILES, SAFE_ID, scopeLines, shaEqual, sliceBranchName, splitRepoPath, TESTS_BASELINE, workOf } from '@accord-dev/accord-core';
import type { AccordConfig, BranchChange, BranchFact, ContentSince, RepoSnapshot, ResearchFact, SnapshotInput } from '@accord-dev/accord-core';
import { gitStartFailure, runGitSync } from './git-spawn.js';
import { resolveRepo } from './repos.js';
import { shown } from './script-trust.js';
import { branchIsSlice, recordedStart } from './slice-pr.js';
import { sliceOfBranch } from './slices.js';
import { changedOnRef, mergedClaims, recordPaths } from './merged-state.js';
import { gitResearchFact, researchFactsFor } from './research-facts.js';

/** Environment problem the user must fix (no git, not a repository, no accord/ folder); exit 2 in Phase 5. */
export class UsageError extends Error {
  readonly exitCode = 2;
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** Tracked plus untracked-but-not-ignored paths, forward slashes, sorted, de-duplicated (D-51). */
function gitTree(root: string): string[] {
  const maxBuffer = 64 * 1024 * 1024;
  let out: string;
  try {
    out = runGitSync(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer,
    });
  } catch (err) {
    // Phase 08.8 D-15: the same sentences `repoRoot` prints, from one function.
    if (err instanceof UsageError) throw err;
    throw gitStartFailure(err, root, undefined, undefined, undefined, maxBuffer);
  }
  return [...new Set(out.split('\0').filter((p) => p !== ''))].sort();
}

/** ST-LN-81: the paths git tracks (`git ls-files -z`, the index only, no untracked file), posix, sorted by code point. */
export function gitTracked(root: string): string[] {
  let out: string;
  try {
    out = execFileSync('git', ['ls-files', '-z'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    throw new UsageError('git ls-files failed in ' + root);
  }
  return out.split('\0').filter((p) => p !== '').sort();
}

/**
 * The loader's skip of the system map. The walk runs before the config is read, so it keeps accord/map/ unread for every value of the map setting: no file under it is ever read as accord text,
 * however large. The folder of any other map tool lies outside accord/, which is all the walk reads. Leaving a file unread hides nothing from a reviewer or a gate: those follow the configured tool,
 * and with none no path is the map, so a change under accord/map/ is reviewed and stales a review like code.
 */
const unreadMap = (path: string): boolean => path.startsWith(MAP_LAYOUTS.none.folder);

/**
 * The loader's skip of the archive. A finished ticket moved to accord/archive/ is read only by the readers that name it, and those ask for it by id when they need it: no walk opens a file under the folder, however large or
 * however broken, so every other command pays nothing for it and answers as without it. Git's tree still names each path, which is all the shared id lookup reads. The slash is part of the prefix, so a sibling such as
 * `accord/archived/` stays read.
 */
const unreadArchive = (path: string): boolean => path.startsWith(ARCHIVE_DIR);

/** Every regular file under `accord/`, keyed by its posix path relative to the root (D-30). */
function accordFiles(root: string): Record<string, string> {
  const accordDir = join(root, 'accord');
  if (!statSync(accordDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new UsageError('no accord/ folder in ' + root);
  }
  const files: Record<string, string> = {};
  for (const d of readdirSync(accordDir, { recursive: true, withFileTypes: true })) {
    if (!d.isFile()) continue;
    const abs = join(d.parentPath, d.name);
    const rel = relative(root, abs).split(sep).join('/');
    // the committed system map is for the person: it is never read as accord text, however large
    if (unreadMap(rel)) continue;
    if (unreadArchive(rel)) continue;
    files[rel] = readFileSync(abs, 'utf8');
  }
  return files;
}

/**
 * Phase 08.9.2 Ruling-narrow: `accordFiles` split in two. Every file under `accord/` outside `accord/tickets/` is read as `accordFiles` reads it (config, product files, research records, assets, tests-baseline); of
 * `accord/tickets/` only the listing is taken: `ticketIds` are the names of `accord/tickets/<id>.md`, `records` the paths under `accord/tickets/<id>/`, and none of them is opened. A file directly in `accord/tickets/`
 * that is no `<id>.md` is read by nothing (core ignores it, D-37).
 */
function accordListing(root: string): { files: Record<string, string>; ticketIds: string[]; records: Map<string, string[]> } {
  const accordDir = join(root, 'accord');
  if (!statSync(accordDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new UsageError('no accord/ folder in ' + root);
  }
  const files: Record<string, string> = {};
  const ticketIds: string[] = [];
  const records = new Map<string, string[]>();
  for (const d of readdirSync(accordDir, { recursive: true, withFileTypes: true })) {
    if (!d.isFile()) continue;
    const abs = join(d.parentPath, d.name);
    const rel = relative(root, abs).split(sep).join('/');
    const ticket = /^accord\/tickets\/([^/]+)\.md$/.exec(rel);
    if (ticket !== null) {
      ticketIds.push(ticket[1] as string);
      continue;
    }
    const record = /^accord\/tickets\/([^/]+)\/.+$/.exec(rel);
    if (record !== null) {
      const id = record[1] as string;
      records.set(id, [...(records.get(id) ?? []), rel]);
      continue;
    }
    if (rel.startsWith('accord/tickets/')) continue;
    if (unreadMap(rel)) continue;
    if (unreadArchive(rel)) continue;
    files[rel] = readFileSync(abs, 'utf8');
  }
  return { files, ticketIds: ticketIds.sort(), records };
}

/** A configured path relative to the root, or undefined when unset, missing, or outside the root (T-02-20, T-03-02). */
function containedPath(root: string, rel: string | undefined): string | undefined {
  if (!rel) return undefined;
  rel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  const abs = resolve(root, rel);
  const back = relative(root, abs);
  if (back === '' || back.startsWith('..') || isAbsolute(back)) return undefined;
  if (!existsSync(abs) || !statSync(abs).isFile()) return undefined;
  return back.split(sep).join('/');
}

/**
 * D-78 host facts: the gated commit with its author, plus the author of every file under
 * `accord/tickets`. Two `git` invocations, spawned by name with a literal argument array — never a
 * Windows batch shim, never a package manager, and never through a shell (STACK "What NOT to Use",
 * D-51). Nothing beyond the author identity is read: no diff, no message body, no remote.
 *
 * Returns undefined when the repository has no commit, so `loadFromFs` omits the key rather than emit
 * `undefined` and move the D-54 goldens; Done then fails cleanly with `gate.commit-missing`.
 */
function gitFacts(
  root: string,
  headRead: { commit: string; author: string } | 'unborn' | undefined,
): { commit: string; authors: Record<string, string>; activity: Record<string, number>; planSubjects: Record<string, string> } | undefined {
  const git = (args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  // ST-LN-63: the HEAD commit and its author come from the object `gitDefaultBranch` already read; `git show` runs only when that read could not say.
  if (headRead === 'unborn') return undefined;
  let commit: string | undefined;
  let commitAuthor: string | undefined;
  if (headRead !== undefined) ({ commit, author: commitAuthor } = headRead);
  else {
    let head: string;
    try {
      head = git(['-c', 'log.showSignature=false', 'show', '--no-show-signature', '-s', '--format=%H%x00%ae', 'HEAD']);
    } catch {
      // `gitTree` runs first, so a missing binary has already thrown the ENOENT UsageError; a failure
      // here means an unborn HEAD and nothing else.
      return undefined;
    }
    [commit, commitAuthor] = head.trim().split('\0');
  }
  if (commit === undefined || commitAuthor === undefined) return undefined;
  const authors: Record<string, string> = {};
  // Ticket id -> newest committer time over its records; empty when the log fails, so nothing is idle.
  const activity: Record<string, number> = {};
  // Ticket id -> subject of the newest commit that touched its plan.md (BUG-LN-2).
  const planSubjects: Record<string, string> = {};
  let log: string;
  try {
    // One bounded walk over one subtree in one spawn (T-04-23).
    log = git(['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--format=%x01%ae%x00%ct%x00%s', '--name-only', '--', 'accord/tickets']);
  } catch {
    log = '';
  }
  let author: string | undefined;
  let time = 0;
  let subject = '';
  for (const line of log.split('\n')) {
    const text = line.trim();
    if (text === '') continue;
    if (text.startsWith('\x01')) {
      // The subject is read from the untrimmed line: a trailing space must not make a subject match.
      const [email, ct, ...rest] = line.slice(line.indexOf(text[0] as string) + 1).split('\0');
      author = email;
      time = Number(ct);
      subject = rest.join('\0');
    }
    // git log emits the most recent commit first, so the first author seen for a path is the latest.
    else if (author !== undefined) {
      const key = text.split(sep).join('/');
      if (!Object.hasOwn(authors, key)) authors[key] = author;
      const planId = /^accord\/tickets\/([^/]+)\/plan\.md$/.exec(key)?.[1];
      if (planId !== undefined && !Object.hasOwn(planSubjects, planId)) planSubjects[planId] = subject;
      const id = /^accord\/tickets\/([^/]+?)(?:\.md$|\/)/.exec(key)?.[1];
      if (id !== undefined && time > (activity[id] ?? 0)) activity[id] = time;
    }
  }
  // D-78: the gated commit's author rides under a key equal to the sha, which cannot collide with a path.
  authors[commit] = commitAuthor;
  return { commit, authors, activity, planSubjects };
}

/** BUG-LN-2: the paths under accord/tickets with an uncommitted change: staged, unstaged or untracked. Phase 08.8.1 D-05: `untracked` is the part git lists as `??`, the same read, no more spawn. */
function gitDirty(root: string): { dirty: Set<string>; untracked: Set<string> } {
  let out: string;
  try {
    out = execFileSync('git', ['--no-optional-locks', 'status', '--porcelain', '-z', '-uall', '--', 'accord/tickets'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
    throw new UsageError('git status failed reading the plan files' + (stderr === '' ? '' : '\n' + stderr));
  }
  const dirty = new Set<string>();
  const untracked = new Set<string>();
  for (const token of out.split('\0')) {
    if (token === '') continue;
    const path = /^.. /.test(token) ? token.slice(3) : token; // a rename's source is a bare path
    dirty.add(path);
    if (token.startsWith('?? ')) untracked.add(path);
  }
  return { dirty, untracked };
}

/** Whether commit `a` is an ancestor of commit `b`: exit 0 is true, every other outcome (1, an object this clone lacks, a spawn failure) is false. */
function isAncestor(root: string, a: string, b: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: root, stdio: 'ignore', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
    return true;
  } catch {
    return false;
  }
}

/**
 * The subject of each commit that each of `tips` reaches and `ref` does not, from one `git log`: a tip that is on `ref` maps to none. A branch that accord pushed as a draft or a drop is
 * told from a claim by one of these subjects, not by its tip alone, because a reviewer's change request on the draft's pull request is answered with a commit on top of it.
 * Empty when `ref` is undefined, a tip is no object name, or git fails: the caller then judges by the tip's own subject.
 */
export function addedSubjects(root: string, ref: string | undefined, tips: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const shas = [...new Set(tips)];
  if (ref === undefined || shas.length === 0 || shas.some((sha) => !/^[0-9a-f]{40,64}$/i.test(sha))) return out;
  let raw: string;
  try {
    raw = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--stdin', '--format=%H%x00%P%x00%s'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      input: shas.join('\n') + '\n^' + ref + '\n',
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
  } catch {
    return out;
  }
  const commits = new Map<string, { parents: string[]; subject: string }>();
  for (const line of raw.split('\n')) {
    const [sha, parents, subject] = line.split('\0');
    if (sha !== undefined && sha !== '') commits.set(sha, { parents: (parents ?? '').split(' ').filter((p) => p !== ''), subject: subject ?? '' });
  }
  for (const tip of shas) {
    const subjects: string[] = [];
    const seen = new Set<string>();
    for (const todo = [tip.toLowerCase()]; todo.length > 0; ) {
      const sha = todo.pop() as string;
      const commit = commits.get(sha);
      if (commit === undefined || seen.has(sha)) continue;
      seen.add(sha);
      subjects.push(commit.subject);
      todo.push(...commit.parents);
    }
    out.set(tip, subjects);
  }
  return out;
}

/** Phase 15 D-15: where accord keeps the copy of origin's `refs/accord/<id>`, the progress ref; fetchOrigin writes it, nothing else does. */
export const PROGRESS_PREFIX = 'refs/remotes/origin-accord/';

/**
 * Spec §5: a branch named by a template in force (`t/{id}` always), local or on any remote, claims its ticket for
 * the author of its tip. One spawn, literal arguments, one narrow pattern pair per template. Per ticket the winner is
 * a pushed ref over a local one (the one teammates see), then the newest tip.
 *
 * A failure throws: `gitTree` has already proved git and the repository, so a failed for-each-ref is a
 * broken ref store, and silently dropping claims would offer held tickets as free. No match exits 0.
 */
function gitClaims(
  root: string,
  templates: readonly string[],
  known: (id: string) => boolean,
  config?: AccordConfig,
): {
  claims: Record<string, string>;
  branches: Record<string, string>;
  refs: Record<string, string>;
  activity: Record<string, number>;
  /** Every ref the listing printed, with its sha. */
  listed: Map<string, string>;
  /** Ticket id -> whether the branch its work is on (the newest slice branch, else the claim branch) is on a remote; from the remote-tracking refs the listing printed, so no git call is added. */
  onRemote: Record<string, boolean>;
} {
  // Issue #341 D-07: `{id}` and `{slug}` become `*` (one segment); `{type}` was already written out per listed word (D-11).
  const patterns = templates.flatMap((t) => (t.split('{id}').length === 2 ? ['refs/heads/' + branchGlob(t), 'refs/remotes/*/' + branchGlob(t)] : []));
  // Phase 15 D-15: the progress refs are listed with the claim branches, as a source of records only (below); a template `{id}` alone would match them as branches, so the loop skips them.
  if (patterns.length > 0) patterns.push(PROGRESS_PREFIX + '*');
  // Phase 15 D-31: the slice branches of a ticket are listed with its claim branches, as a source of records only (below): `slice/<id>/<n>` matches no template, so it is never a claim
  if (patterns.length > 0) patterns.push('refs/heads/slice/*/*', 'refs/remotes/*/slice/*/*');
  let out: string;
  try {
    // for-each-ref globs with WM_PATHNAME, so `*` stays within one segment.
    // shortcut: a remote whose name contains `/` is not matched; widen the pattern if one ever must be.
    // WR-06: a {type} template matches every conventional branch on every remote, so the listing can pass Node's 1 MiB default; 64 MiB, as conventions.md asks of git reads
    out = execFileSync('git', ['for-each-ref', '--format=%(refname)%00%(authoremail)%00%(committerdate:unix)%00%(objectname)%00%(contents:subject)', ...patterns], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
    throw new UsageError('git for-each-ref failed reading the claim branches' + (stderr === '' ? '' : '\n' + stderr));
  }
  // A Map, so an inherited key such as `constructor` never counts as an earlier winner.
  const rows = out.split('\n').map((line) => line.split('\0'));
  // The commits a branch adds over the default ref, read once and only when a branch under a team template has to be told from a queued draft or a drop by more than its tip: `t/` names are claims only.
  let added: Map<string, string[]> | undefined;
  const addsSideCommit = (name: string, sha: string | undefined, id: string): boolean => {
    if (sha === undefined || name.startsWith('t/')) return false;
    added ??= addedSubjects(root, defaultRefOf(root), rows.flatMap(([r, , , s]) => (r === undefined || s === undefined || r.startsWith(PROGRESS_PREFIX) || /^refs\/(?:heads|remotes\/[^/]+)\/t\//.test(r) ? [] : [s])));
    return (added.get(sha) ?? []).some((subject) => isSideBranchTip(subject, id, config));
  };
  const winners = new Map<string, { email: string; short: string; ref: string; pushed: boolean; when: number }>();
  const activity: Record<string, number> = {};
  const listed = new Map<string, string>();
  const progressWhen = new Map<string, number>();
  // the branch names some remote holds, whatever the remote is called
  const remoteBranches = new Set<string>();
  // D-31: per ticket, the newest slice branch: the highest number, a pushed copy over a local one, then the newest tip
  const slices = new Map<string, { n: number; ref: string; pushed: boolean; when: number }>();
  for (const [ref, email, whenText, sha, subject] of rows) {
    if (ref !== undefined && sha !== undefined) listed.set(ref, sha);
    if (ref?.startsWith(PROGRESS_PREFIX) === true) {
      progressWhen.set(ref, Number(whenText)); // D-15, T-15-23: a progress ref never claims a ticket and never decides who holds it
      continue;
    }
    const m = /^refs\/(?:(heads)|remotes\/[^/]+)\/(.+)$/.exec(ref ?? '');
    if (m === null || email === undefined) continue;
    if (m[1] === undefined) remoteBranches.add(m[2]);
    // D-31, T-15-33: a slice branch of a known ticket is a source of records for that ticket, never a claim and never the claimant
    const slice = sliceOfBranch(m[2]);
    if (slice !== undefined) {
      if (known(slice.id)) {
        const mine = { n: slice.n, ref: ref as string, pushed: m[1] === undefined, when: Number(whenText) };
        const seen = slices.get(slice.id);
        if (seen === undefined || mine.n > seen.n || (mine.n === seen.n && ((mine.pushed && !seen.pushed) || (mine.pushed === seen.pushed && mine.when > seen.when)))) slices.set(slice.id, mine);
      }
      continue;
    }
    const id = claimOfBranch(m[2], templates, known, config);
    if (id === undefined) continue;
    // a queued draft or a drop pushed under a claim template is no claim: its tip, or a commit it adds over the default branch, is the queue or the drop subject of the id its name carries
    if (isSideBranchTip(subject ?? '', id, config) || addsSideCommit(m[2], sha, id)) continue;
    const when = Number(whenText);
    // Local and remote-tracking tips both count towards activity.
    if (when > (activity[id] ?? 0)) activity[id] = when;
    const cur = { email: email.replace(/^<|>$/g, ''), short: m[2], ref: ref as string, pushed: m[1] === undefined, when };
    const prev = winners.get(id);
    if (prev === undefined || (cur.pushed && !prev.pushed) || (cur.pushed === prev.pushed && cur.when > prev.when)) winners.set(id, cur);
  }
  const claims: Record<string, string> = Object.create(null);
  const branches: Record<string, string> = Object.create(null);
  const refs: Record<string, string> = Object.create(null);
  const onRemote: Record<string, boolean> = Object.create(null);
  for (const [id, w] of winners) {
    claims[id] = w.email;
    branches[id] = w.short;
    refs[id] = w.ref;
    // Phase 15 D-15: for a ticket some claim branch already holds, its records come from the progress ref when that ref is ahead of the claim tip (descends from it); the claimant stays the claim branch's author.
    // A progress ref that diverged from the claim tip is not read: the claim branch wins a divergence.
    // D-31: a ticket with a slice branch is read from its newest one (a later slice's records hold the earlier slices' too); the claim branch stays the claimant and the branch `branches` names
    const slice = slices.get(id);
    if (slice !== undefined) {
      refs[id] = slice.ref;
      if (slice.when > (activity[id] ?? 0)) activity[id] = slice.when;
    }
    // a pull request is opened from the newest slice branch when the ticket has one, else from the claim branch
    onRemote[id] = remoteBranches.has(slice === undefined ? w.short : (/^refs\/(?:heads|remotes\/[^/]+)\/(.+)$/.exec(slice.ref)?.[1] ?? w.short));
    const progress = PROGRESS_PREFIX + id;
    const tip = listed.get(refs[id]);
    const ahead = listed.get(progress);
    if (tip !== undefined && ahead !== undefined && ahead !== tip && isAncestor(root, tip, ahead)) {
      refs[id] = progress;
      const when = progressWhen.get(progress);
      if (when !== undefined && when > (activity[id] ?? 0)) activity[id] = when;
    }
  }
  return { claims, branches, refs, activity, listed, onRemote };
}
/**
 * Spec §7: is each lane plan's baseline an ancestor of HEAD? Per sha, `git merge-base --is-ancestor`:
 * exit 0 is true and every other outcome is false (an unknown sha exits 128, a spawn failure throws).
 * Never a UsageError: this runs for every command, so a typo'd baseline must not break `status` or
 * `lint`; false fails `gate plan` closed. `isSha` runs first, so a value cannot read as an option.
 */
function gitAncestors(root: string, shas: string[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const sha of shas) {
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: root, stdio: 'ignore' });
      out[sha] = true;
    } catch {
      out[sha] = false;
    }
  }
  return out;
}

/**
 * Spec §7: which of the plans' non-new `files:` paths exist at each baseline that is an ancestor of HEAD.
 * One `git ls-tree` per baseline; `--literal-pathspecs` keeps a path from reading as pathspec magic, `isSha`
 * keeps the sha from reading as an option. A git failure is an environment error, not a verdict.
 */
function gitBaselineFiles(root: string, wanted: Record<string, string[]>, ancestors: Record<string, boolean>, repo?: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [sha, paths] of Object.entries(wanted)) {
    if (!ancestors[sha]) continue;
    // An absolute or escaping path cannot exist at the baseline, and git exits 128 on it: never pass it, so
    // it stays absent and gate.task-file-unknown reports it as a finding.
    const safe = paths.filter((p) => !/^([/\\]|[A-Za-z]:)/.test(p) && !p.split(/[/\\]/).includes('..'));
    if (safe.length === 0) {
      out[sha] = [];
      continue;
    }
    try {
      const raw = execFileSync('git', ['--literal-pathspecs', 'ls-tree', '--name-only', '-z', sha, '--', ...safe], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
      });
      const listed = raw.split('\0').filter((p) => p !== '');
      // ls-tree lists a directory's children, not the directory: a token is present when git names it or anything under it.
      out[sha] = safe.filter((t) => {
        const bare = t.replace(/\/+$/, '');
        return listed.some((l) => l === bare || l.startsWith(bare + '/'));
      });
    } catch (err) {
      const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
      // Phase 08.9.3 D-05: in another repository's clone the error names the repository and keeps git's first line only.
      if (repo !== undefined) throw new UsageError(`repository ${repo}: git ls-tree failed at baseline ${sha}` + (stderr === '' ? '' : ': ' + stderr.split('\n')[0]));
      throw new UsageError(`git ls-tree failed at baseline ${sha}` + (stderr === '' ? '' : '\n' + stderr));
    }
  }
  return out;
}

/**
 * Spec §11: for each recorded commit that is an ancestor of HEAD, the paths changed from it to HEAD. The shas are
 * `isSha`-guarded so a value cannot read as an option; a non-ancestor is left out, and any other git failure is an
 * environment error naming the sha.
 */
function gitRecordsSince(root: string, shas: string[]): { recordsSince: Record<string, string[]>; oddModesSince: Record<string, string[]> } {
  const ancestors = gitAncestors(root, shas);
  const out: Record<string, string[]> = {};
  const odd: Record<string, string[]> = {};
  for (const sha of shas) {
    if (!ancestors[sha]) continue;
    try {
      const raw = execFileSync('git', ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', sha, 'HEAD', '--'], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
      });
      const entries = rawEntries(raw);
      out[sha] = entries.map((e) => e.path);
      const notPlain = entries.filter((e) => e.odd).map((e) => e.path);
      if (notPlain.length > 0) odd[sha] = notPlain;
      // #466 R18: an exact marked append to the tests baseline is not a change the tick must be made again for.
      if (out[sha].includes(TESTS_BASELINE) && baselineAppendOnly(root, sha, 'HEAD')) out[sha] = out[sha].filter((p) => p !== TESTS_BASELINE);
    } catch (err) {
      const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
      throw new UsageError(`git diff failed from recorded commit ${sha}` + (stderr === '' ? '' : '\n' + stderr));
    }
  }
  return { recordsSince: out, oddModesSince: odd };
}

/** One entry of `git diff --raw` or `git log --raw`: its path, and whether either of its modes is one no committed map file may have (`plainMapMode`). */
export interface RawEntry {
  path: string;
  odd: boolean;
}

/**
 * The entries of `--raw -z` output read from `tokens` at `from`: each is a `:<mode> <mode> <sha> <sha> <status>` token, after any newlines git puts before a commit's first entry, then the path
 * token. Reading stops at a `\x01` commit header; `next` is the index after the last token read.
 */
export function rawEntriesAt(tokens: readonly string[], from: number): { entries: RawEntry[]; next: number } {
  const entries: RawEntry[] = [];
  let i = from;
  while (i < tokens.length && !tokens[i].startsWith('\x01')) {
    const meta = tokens[i].replace(/^\n+/, '');
    if (meta.startsWith(':') && i + 1 < tokens.length) {
      const [before = '', after = ''] = meta.slice(1).split(' ');
      entries.push({ path: tokens[i + 1], odd: !plainMapMode(before) || !plainMapMode(after) });
      i += 2;
    } else i += 1;
  }
  return { entries, next: i };
}

/** The entries of a whole `--raw -z` output that holds no commit header. */
export const rawEntries = (raw: string): RawEntry[] => rawEntriesAt(raw.split('\0'), 0).entries;

/**
 * ST-LN-63: the history `gate plan` reads for the gated ticket alone, never for every ticket at load: whether its plan's
 * baseline is an ancestor of HEAD, and which of its plan's non-new `files:` paths exist at that baseline. A baseline that is
 * not a sha gives `{}`, as the plan gate's own rule reports it.
 */
export function gitPlanHistory(
  root: string,
  snapshot: RepoSnapshot,
  id: string,
  note?: (line: string) => void,
): { ancestors?: Record<string, boolean>; baselineFiles?: Record<string, string[]>; planPins?: Record<string, { pin?: string; basePin?: string }> } {
  const plan = workOf(snapshot, id)?.plan;
  const sha = plan?.baseline;
  if (plan === undefined || sha === undefined || !isSha(sha)) return {};
  const ancestors = gitAncestors(root, [sha]);
  // ST-LN-10: the model file of each new path is asked of git too, so baselineFiles answers for it (gate.task-model-unknown).
  const wanted = {
    [sha]: [
      ...new Set(
        plan.tasks.flatMap((t) => [
          ...t.files.filter((f) => !t.newFiles.includes(f)),
          ...t.models.flatMap((m) => (m.like === undefined ? [] : [m.like])),
        ]),
      ),
    ],
  };
  const baselineFiles = gitBaselineFiles(root, wanted, ancestors);
  const pins = gitPlanPins(root, sha, note);
  return {
    ancestors,
    ...(Object.keys(baselineFiles).length === 0 ? {} : { baselineFiles }),
    ...(Object.keys(pins).length === 0 ? {} : { planPins: { [id]: pins } }),
  };
}

/** git's first stderr line of a failed call, or its message when it never started. */
const gitWhy = (err: unknown): string => {
  const stderr = String((err as { stderr?: unknown }).stderr ?? '').trim();
  return stderr === '' ? (err instanceof Error ? err.message : String(err)) : stderr.split('\n')[0];
};

/**
 * Phase 08.9.3 D-04, D-05: what `accord gate plan` reads of every other repository the plan names with a commit `baseline_<name>`, keyed by repository name: that baseline, whether it is on the history of that clone's default ref
 * (never its HEAD: the person's checkout may be on any branch), and which of the plan's paths in that repository exist at it. git runs in the resolved clone (`cwd`), with `isSha` checked first, `-z` and `--literal-pathspecs` as
 * gitBaselineFiles has them and its escaping filter kept. Only `gate plan` calls this, so no other command and no CI run starts a process in another clone. A repository with no usable clone ends the command with the refusal
 * `resolveRepo` words (exit 2); a baseline the clone does not hold ends it with one line naming the repository and the fetch, never a finding per path. A repository the config does not declare, or with no commit baseline, is left out:
 * the plan rules report it. `{}` when no repository qualifies, so a plan that names none gets exactly today's facts.
 */
export function gitRepoFacts(root: string, snapshot: RepoSnapshot, id: string): { repoFacts?: Record<string, { baseline: string; onDefault: boolean; files: string[] }> } {
  const plan = workOf(snapshot, id)?.plan;
  const baselines = plan?.repoBaselines;
  if (plan === undefined || baselines === undefined) return {};
  const asked = new Map<string, Set<string>>();
  const want = (repo: string): Set<string> => asked.get(repo) ?? asked.set(repo, new Set()).get(repo)!;
  for (const t of plan.tasks) {
    const made = t.repoNewFiles ?? [];
    for (const f of t.repoFiles ?? []) if (!made.some((n) => n.repo === f.repo && n.path === f.path)) want(f.repo).add(f.path);
    for (const m of t.repoModels ?? []) {
      // a model in the same repository as its new file; one in another repository is gate.task-repo-mixed's
      const model = m.like === undefined ? undefined : splitRepoPath(m.like);
      if (model?.repo === m.repo) want(m.repo).add(model.path);
    }
  }
  for (const s of plan.slices ?? []) if (s.repo !== undefined) want(s.repo);
  const out: Record<string, { baseline: string; onDefault: boolean; files: string[] }> = {};
  for (const [repo, paths] of asked) {
    const sha = Object.hasOwn(baselines, repo) ? baselines[repo] : undefined;
    if (sha === undefined || !isSha(sha) || snapshot.config?.repos === undefined || !Object.hasOwn(snapshot.config.repos, repo)) continue;
    const resolved = resolveRepo(root, snapshot.config, repo);
    if ('refused' in resolved) throw new UsageError(resolved.refused);
    const clone = resolved.path;
    try {
      execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: clone, ...GIT_QUIET });
    } catch (err) {
      if (typeof (err as { status?: unknown }).status !== 'number') throw new UsageError(`repository ${repo}: could not run git in ${clone}: ${gitWhy(err)}`);
      throw new UsageError(`repository ${repo} has no commit ${sha}: fetch it (accord repos baseline ${repo} --id ${id} fetches) and run accord gate plan ${id} again`);
    }
    // ancestry is judged against the clone's default ref, never its HEAD
    const def = defaultRefOf(clone);
    let onDefault = false;
    if (def !== undefined && !def.startsWith('-')) {
      try {
        execFileSync('git', ['merge-base', '--is-ancestor', sha, def], { cwd: clone, ...GIT_QUIET });
        onDefault = true;
      } catch (err) {
        if ((err as { status?: unknown }).status !== 1) throw new UsageError(`repository ${repo}: git merge-base failed for ${sha}: ${gitWhy(err)}`);
      }
    }
    const files = paths.size === 0 ? [] : (gitBaselineFiles(clone, { [sha]: [...paths] }, { [sha]: true }, repo)[sha] ?? []);
    out[repo] = { baseline: sha, onDefault, files };
  }
  return Object.keys(out).length === 0 ? {} : { repoFacts: out };
}

/**
 * Phase 08.9.3 D-07, Pitfall 9: the commit slice branch `branch` is at in `clone`: the local branch, else origin's copy of it (a push made from another machine, or a worktree and branch since removed), as a lower-case sha;
 * undefined when neither resolves or git could not run. `branch` is a `slice/<id>/<n>` name (core's `sliceHome` built it), and `--end-of-options` keeps any other text from reading as an option.
 */
export function gitSliceTip(clone: string, branch: string): string | undefined {
  for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    try {
      const out = execFileSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}'], { cwd: clone, ...GIT_QUIET }).trim();
      if (isSha(out)) return out.toLowerCase();
    } catch {
      // not there (exit 1) or git could not run: try the next ref
    }
  }
  return undefined;
}

/**
 * Phase 08.9.3 Pitfall 9, D-07, Decision 9: what `accord gate done` reads of every other repository the plan has a slice in, on a machine that has the clone: repository name -> slice number (as a string) -> the tip of that
 * slice's branch there (`gitSliceTip`), for `gate.repo-head-moved` to hold against the record's `Verified head`. The clone is the STORED path only (`resolveRepo` with `scan: false`, `store: false`): the parent folder is never
 * searched and nothing is written. A repository with no usable clone is not an error here: `note` is called once with `note: repository <name> was not checked on this machine: <reason>` and the repository is left out, so the
 * record is what is trusted (as in CI, where the caller does not ask at all). A slice whose branch cannot be read is left out the same way. `{}` when nothing was read.
 */
export function gitRepoHeads(root: string, snapshot: RepoSnapshot, id: string, note?: (line: string) => void): { repoHeads?: Record<string, Record<string, string>> } {
  const slices = workOf(snapshot, id)?.plan?.slices ?? [];
  const repos = [...new Set(slices.flatMap((s) => (s.repo === undefined ? [] : [s.repo])))].sort();
  const out: Record<string, Record<string, string>> = {};
  for (const repo of repos) {
    if (snapshot.config?.repos === undefined || !Object.hasOwn(snapshot.config.repos, repo)) continue;
    const resolved = resolveRepo(root, snapshot.config, repo, { scan: false, store: false });
    if ('refused' in resolved) {
      const reason = resolved.refused.startsWith(repo + ': ') ? resolved.refused.slice(repo.length + 2) : resolved.refused;
      note?.(`note: repository ${repo} was not checked on this machine: ${reason}`);
      continue;
    }
    const tips: Record<string, string> = {};
    for (const s of slices) {
      if (s.repo !== repo) continue;
      const branch = sliceBranchName(id, s.n);
      const tip = branch === undefined ? undefined : gitSliceTip(resolved.path, branch);
      // a branch of that name that does not start at the slice's recorded start is another ticket's with the same id in that clone, never this ticket's head
      if (tip !== undefined && branchIsSlice(resolved.path, tip, recordedStart(root, snapshot, id, s.n, repo, resolved.path)) !== 'no') tips[String(s.n)] = tip;
    }
    if (Object.keys(tips).length > 0) out[repo] = tips;
  }
  return Object.keys(out).length === 0 ? {} : { repoHeads: out };
}

/**
 * ST-LN-93 D-08: the `accord:` pin of accord/config.yml at the plan's baseline commit, and at that commit's merge base with the
 * default ref (`basePin`, so a branch that lowers the pin and baselines on it is still caught). A key is left out when it cannot
 * be read: no default ref, no common commit, an unknown commit or no config at that commit. The working-tree pin is never read
 * here, since the CLI refuses unless it equals its own version.
 * Exit 1 of `git merge-base` is no common commit and says nothing. Any other failure also leaves `basePin` out and keeps the own pin,
 * so no answer changes, but a pin lowered on the branch then stays unseen: when the own pin was read, `note` gets one warning line.
 */
function gitPlanPins(root: string, sha: string, note?: (line: string) => void): { pin?: string; basePin?: string } {
  const ref = defaultRefOf(root);
  let base: string | undefined;
  let failed: string | undefined;
  if (ref !== undefined) {
    try {
      base = execFileSync('git', ['merge-base', sha, ref], { cwd: root, ...GIT_QUIET, maxBuffer: 64 * 1024 * 1024 }).trim().toLowerCase();
    } catch (e) {
      if ((e as { status?: number }).status !== 1) failed = shown(gitWhy(e).replace(/^fatal: /, '').trim());
    }
  }
  const specs = [sha + ':accord/config.yml', ...(base === undefined || base === '' ? [] : [base + ':accord/config.yml'])];
  let texts: (string | undefined)[];
  try {
    texts = catBatch(root, specs, 'the plan baseline pin');
  } catch {
    return {};
  }
  const pin = texts[0] === undefined ? undefined : pinOf(texts[0]);
  const basePin = texts[1] === undefined ? undefined : pinOf(texts[1]);
  if (failed !== undefined && pin !== undefined) note?.(`warning: git could not compute the common commit of plan baseline ${sha} and ${ref}: ${failed}; a pin lowered on this branch could not be ruled out`);
  return { ...(pin === undefined ? {} : { pin }), ...(basePin === undefined ? {} : { basePin }) };
}

/**
 * ST-LN-63: the paths changed from each commit the gated ticket's ticks and review were made against to HEAD, read for
 * `gate done` and the gated ticket alone. A recorded sha equal to HEAD is included: its diff is empty and the rule never reads it.
 */
export function gitRecordsSinceFor(root: string, snapshot: RepoSnapshot, id: string): { recordsSince?: Record<string, string[]>; oddModesSince?: Record<string, string[]> } {
  const recorded = [
    ...new Set(
      [
        Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.verified_commit : undefined,
        Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id].frontmatter?.commit : undefined,
      ].filter((c): c is string => c !== undefined && isSha(c)),
    ),
  ];
  if (recorded.length === 0) return {};
  const { recordsSince, oddModesSince } = gitRecordsSince(root, recorded);
  return Object.keys(recordsSince).length === 0 ? {} : { recordsSince, ...(Object.keys(oddModesSince).length === 0 ? {} : { oddModesSince }) };
}

/**
 * ST-LN-72 review round 2: for `accord anchor`, the paths changed from the commit an unfinished verification.md began on to HEAD, so the anchor can tell a HEAD that moved only inside the ticket's own
 * folder (the partial file committed before `accord worktree sync`) from one that moved with product code. Read only when the ticket's verification.md carries the marker and `commit:` is not HEAD; a
 * commit that is not an ancestor of HEAD, or any git failure, leaves the fact out, and the anchor then says start over.
 */
export function gitVerifySince(root: string, snapshot: RepoSnapshot, id: string): { recordsSince?: Record<string, string[]> } {
  const v = Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id] : undefined;
  const written = v?.frontmatter?.commit;
  if (v?.unfinished === undefined || written === undefined || !isSha(written)) return {};
  if (snapshot.git !== undefined && shaEqual(written, snapshot.git.commit)) return {};
  try {
    const { recordsSince } = gitRecordsSince(root, [written]);
    return Object.keys(recordsSince).length === 0 ? {} : { recordsSince };
  } catch {
    return {};
  }
}

/** The paths `git diff --name-only` reports between two commits (or a commit and HEAD), NUL-separated, never through a shell. */
function diffNames(root: string, args: string[]): string[] {
  const raw = execFileSync('git', ['diff', '--name-only', '-z', '--no-renames', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  return raw.split('\0').filter((p) => p !== '');
}

/** Paths per `git diff` command line: a long list is cut into batches, never handed over unbounded. */
const CONTENT_BATCH = 200;

/** The merge base of `ref` with the default ref `def`; throws when git cannot say (Phase 15: gitBaseRecords reads it too). */
export function mergeBaseOf(root: string, def: string, ref: string): string {
  return execFileSync('git', ['merge-base', def, ref], { cwd: root, ...GIT_QUIET, maxBuffer: 64 * 1024 * 1024 }).trim();
}

/** The paths the branch at `tip` changes against the default ref `def`: the ticket's own work, as far as git can tell. */
function branchPaths(root: string, def: string, tip: string): string[] {
  return diffNames(root, [mergeBaseOf(root, def, tip), tip, '--']);
}

/**
 * ST-LN-96 D-04, D-16 Option A: the ticket's files whose contents differ between the commit `sha` and `tip`, sorted by code point. The ticket's files are `own`
 * (the paths its branch changes at `tip`) together with the paths it changed at `sha` (from that commit's merge base), less the ticket's own records. Only
 * those paths are compared, so a change main brought to an unrelated file is never counted. An empty path set is no change: no pathspec would mean every path.
 * One code for gate done (`gitContentSince`) and the stage trace (`rewrittenAfter`), so the two cannot disagree. `odd` holds the changed map paths a side gives a mode that is not a regular
 * non-executable file, which the stage trace hands on as the commit's `oddModes` so its reading of the map is the gate's.
 */
function changedSince(root: string, id: string, def: string, tip: string, sha: string, own: string[], isMapPath: (path: string) => boolean): { changed: string[]; odd: string[] } {
  // the map paths are compared too, by mode: one that stayed a regular non-executable file is the map and is dropped below, one that became a symlink, an executable or a submodule is not
  const paths = [...new Set([...own, ...branchPaths(root, def, sha)])].filter((p) => isMapPath(p) || !ownRecordsOnly(id, [p], isMapPath));
  const changed = new Set<string>();
  const odd = new Set<string>();
  for (let i = 0; i < paths.length; i += CONTENT_BATCH) {
    const raw = execFileSync('git', ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', sha, tip, '--', ...paths.slice(i, i + CONTENT_BATCH).map((q) => ':(literal)' + q)], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
    for (const e of rawEntries(raw)) {
      if (e.odd || !isMapPath(e.path)) changed.add(e.path);
      if (e.odd && isMapPath(e.path)) odd.add(e.path);
    }
  }
  return { changed: [...changed].sort(byCodePoint), odd: [...odd].sort(byCodePoint) };
}

/**
 * ST-LN-96 D-04, D-16 Option A: for each commit the gated ticket's ticks and review were made against that is not an ancestor of HEAD (a rebase or
 * a team script rewrote it), what the contents of the ticket's files did since, read for `gate done` and the gated ticket alone.
 *
 * The ticket's files are the paths its branch changes at HEAD (from the merge base with the default ref) together with the paths it changed at the
 * recorded commit (from that commit's merge base), less the ticket's own records. Only those paths are compared, so a change main brought to an unrelated
 * file is never counted. A commit that is not in this clone is `{ absent: true }`; a commit that is an ancestor of HEAD, and any git failure, leave no entry,
 * so today's sha rule and reason stand. An empty path set is `{ changed: [] }`: no pathspec would mean every path, not none.
 */
export function gitContentSince(root: string, snapshot: RepoSnapshot, id: string): { contentSince?: Record<string, ContentSince> } {
  const host = snapshot.git?.commit;
  if (host === undefined || !isSha(host)) return {};
  const recorded = [
    ...new Set(
      [
        Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.verified_commit : undefined,
        Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id].frontmatter?.commit : undefined,
      ]
        .filter((c): c is string => c !== undefined && isSha(c) && !shaEqual(c, host))
        .map((c) => c.toLowerCase()),
    ),
  ];
  const out: Record<string, ContentSince> = {};
  const memo: ContentMemo = recorded.length === 0 ? {} : { def: defaultRefOf(root), defRead: true };
  for (const sha of recorded) {
    const verdict = contentSinceOf(root, id, sha, mapPathOf(mapLayoutOf(snapshot)), memo);
    if (verdict !== undefined) out[sha] = verdict;
  }
  return Object.keys(out).length === 0 ? {} : { contentSince: out };
}

/** What one run of gitContentSince reads once for all the commits it compares: the default ref and the ticket's own paths at HEAD. */
export interface ContentMemo {
  def?: string;
  defRead?: true;
  own?: string[];
}

/**
 * ST-LN-96 D-04, D-16 Option A and E: the verdict gitContentSince gives one recorded commit `sha`, for the ticket `id` against HEAD of `root`. `{ absent: true }` when the
 * commit is not in this clone; `{ changed }` (empty: none) when it exists and is not an ancestor of HEAD; undefined when it is an ancestor of HEAD (today's sha rule stands),
 * when there is no default ref, and on any git failure. `accord worktree sync` asks it after its own rebase, with the pre-rebase sha, before it re-binds a verification.
 * `memo` carries the default ref and the ticket's own paths between calls of one run.
 */
export function contentSinceOf(root: string, id: string, sha: string, isMapPath: (path: string) => boolean, memo: ContentMemo = {}): ContentSince | undefined {
  try {
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: root, stdio: 'ignore' });
      return undefined; // an ancestor: today's rule, a merge after verify still asks again
    } catch (err) {
      if ((err as { status?: number }).status !== 1) {
        // Not a verdict of "not an ancestor": either the object is missing or git failed.
        try {
          execFileSync('git', ['cat-file', '-e', sha + '^{commit}'], { cwd: root, stdio: 'ignore' });
        } catch (missing) {
          if ((missing as { status?: number }).status === 128 || (missing as { status?: number }).status === 1) return { absent: true };
        }
        return undefined;
      }
    }
    if (memo.defRead !== true) {
      memo.def = defaultRefOf(root);
      memo.defRead = true;
    }
    if (memo.def === undefined) return undefined;
    memo.own ??= branchPaths(root, memo.def, 'HEAD');
    return { changed: changedSince(root, id, memo.def, 'HEAD', sha, memo.own, isMapPath).changed };
  } catch {
    // Any git failure leaves no verdict: the sha comparison and its reason stand, which refuses.
    return undefined;
  }
}

type AfterVerify = NonNullable<SnapshotInput['afterVerify']>[string];

const GIT_QUIET = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'] };

/** The default ref: origin's (`gitDefaultRef`), else the first local `main` or `master` that resolves. */
export function defaultRefOf(root: string): string | undefined {
  const refs = defaultRefs(root, true);
  return refs.origin ?? refs.local;
}

const ORIGIN_DEFAULTS = ['refs/remotes/origin/main', 'refs/remotes/origin/master'];
const LOCAL_DEFAULTS = ['refs/heads/main', 'refs/heads/master'];

/**
 * The default refs in one `for-each-ref`: `origin` is origin/HEAD's target when origin/HEAD is symbolic and resolves, else
 * the first resolving origin/main or origin/master; `local` (only when asked for) is the first resolving local main or master.
 * A ref whose target does not resolve is left out by git or has no object name, so it never counts.
 * Nothing is kept between calls: a caller that fetched or pruned reads again.
 */
export interface DefaultRefs {
  origin?: string;
  local?: string;
}

function defaultRefs(root: string, local: boolean): DefaultRefs {
  const patterns = ['refs/remotes/origin/HEAD', ...ORIGIN_DEFAULTS, ...(local ? LOCAL_DEFAULTS : [])];
  let raw: string;
  try {
    raw = execFileSync('git', ['for-each-ref', '--format=%(refname)%00%(symref)%00%(objectname)', ...patterns], { cwd: root, ...GIT_QUIET });
  } catch {
    return {};
  }
  // A pattern also matches the refs below it (`refs/remotes/origin/main/x`), so only an exact name counts.
  const found = new Map<string, string>();
  for (const line of raw.split('\n')) {
    const [name, symref, object] = line.split('\0');
    if (name !== undefined && patterns.includes(name) && object !== undefined && object.trim() !== '') found.set(name, symref ?? '');
  }
  const head = found.get('refs/remotes/origin/HEAD');
  // A plain origin/HEAD has no symref: `symbolic-ref -q` fails on it, so it is not used.
  const origin = head !== undefined && head !== '' ? head : ORIGIN_DEFAULTS.find((ref) => found.has(ref));
  return { origin, local: LOCAL_DEFAULTS.find((ref) => found.has(ref)) };
}

/** What `log -z --format=%x01%H%x00%P --name-only` printed: `\x01sha NUL parents NUL`, then `\n` + first path NUL and the other paths NUL-ended when the commit has any. */
export function parseAfterLog(raw: string, remerged: boolean): AfterVerify {
  const tokens = raw.split('\0');
  const commits: AfterVerify = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i].startsWith('\x01')) continue;
    const sha = tokens[i].slice(1);
    const parents = (tokens[i + 1] ?? '').split(' ').filter((p) => p !== '');
    const files: string[] = [];
    i += 2;
    if ((tokens[i] ?? '').startsWith('\n')) {
      files.push(tokens[i].slice(1));
      while (i + 1 < tokens.length && tokens[i + 1] !== '' && !tokens[i + 1].startsWith('\x01')) files.push(tokens[++i]);
    } else i -= 1; // no paths: the loop's own increment lands on the next commit
    commits.push({ sha, parents, ...(parents.length > 1 && !remerged ? {} : { files }) });
  }
  return commits;
}

/** What `log -z --format=%x01%H%x00%P --raw` printed: as `parseAfterLog` reads the `--name-only` form, with each commit's paths read from its raw entries and those whose mode no committed map file may have kept in `oddModes`. */
export function parseAfterRaw(raw: string, remerged: boolean): AfterVerify {
  const tokens = raw.split('\0');
  const commits: AfterVerify = [];
  let i = 0;
  while (i < tokens.length) {
    if (!tokens[i].startsWith('\x01')) {
      i += 1;
      continue;
    }
    const sha = tokens[i].slice(1);
    const parents = (tokens[i + 1] ?? '').split(' ').filter((p) => p !== '');
    const { entries, next } = rawEntriesAt(tokens, i + 2);
    i = next;
    const files = entries.map((e) => e.path);
    const odd = entries.filter((e) => e.odd).map((e) => e.path);
    commits.push({ sha, parents, ...(parents.length > 1 && !remerged ? {} : { files, ...(odd.length === 0 ? {} : { oddModes: odd }) }) });
  }
  return commits;
}

/** Whether the object `sha` names a commit in this clone. `cat-file -e` exits 1 or 128 for one that is not there; any other failure counts as present. */
function commitPresent(root: string, sha: string): boolean {
  try {
    execFileSync('git', ['cat-file', '-e', sha + '^{commit}'], { cwd: root, stdio: 'ignore' });
    return true;
  } catch (err) {
    const status = (err as { status?: number }).status;
    return !(status === 1 || status === 128);
  }
}

/** Whether `git merge-base --is-ancestor sha ref` says yes (true), no (false) or cannot say (undefined). */
export function isAncestorOf(root: string, sha: string, ref: string): boolean | undefined {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, ref], { cwd: root, stdio: 'ignore' });
    return true;
  } catch (err) {
    return (err as { status?: number }).status === 1 ? false : undefined;
  }
}

/**
 * ST-LN-96 D-04, D-16 Option A, t1-ac-4: what the after-verify readers give a ticket whose start commit (the commit its ticks or its verification
 * were made against) is in no tip's history, because a rebase or a team script rewrote it. The stage trace answers as gate done does (`gitContentSince`),
 * from the same path set and batched diff (`changedSince`): `[]` when no ticket file changed; one entry `{ sha: <tip commit>, parents: [], files: <changed> }` when
 * some did, with `oddModes` naming the changed map paths that are not a regular non-executable file, which `progressOf` reads as a hand-made commit with no parent, so verify again with no review base; the same entry with no `files` when the start
 * is not in this clone or git cannot compare. `undefined` when the rule does not apply and today's reading stands: the start is an ancestor of a tip (a merge of
 * main after verify still asks again), it is an ancestor of the default ref (the work is already there), or git cannot say. A git failure after that reads as verify.
 */
function rewrittenAfter(root: string, id: string, start: string, tips: string[], def: string | undefined, isMapPath: (path: string) => boolean): AfterVerify | undefined {
  if (!isSha(start) || tips.length === 0) return undefined;
  const sha = start.toLowerCase();
  let present = true;
  for (const tip of tips) {
    const ancestor = isAncestorOf(root, sha, tip);
    if (ancestor === true) return undefined;
    if (ancestor === false) continue;
    // Not a verdict of "not an ancestor": either the object is missing, which is the rewrite this reads, or git failed for another reason.
    if (commitPresent(root, sha)) return undefined;
    present = false;
    break;
  }
  if (present && def !== undefined && isAncestorOf(root, sha, def) === true) return undefined;
  let head: string;
  try {
    head = execFileSync('git', ['rev-parse', '--verify', tips[0] as string], { cwd: root, ...GIT_QUIET }).trim().toLowerCase();
  } catch {
    return undefined;
  }
  const unknown: AfterVerify = [{ sha: head, parents: [] }];
  if (!present || def === undefined) return unknown;
  try {
    const { changed, odd } = changedSince(root, id, def, tips[0] as string, sha, branchPaths(root, def, tips[0] as string), isMapPath);
    return changed.length === 0 ? [] : [{ sha: head, parents: [], files: changed, ...(odd.length === 0 ? {} : { oddModes: odd }) }];
  } catch {
    return unknown;
  }
}

/**
 * ST-LN-26: one ticket's commits reachable from its tips and not from its start commit nor the default ref, oldest first in
 * graph order, with the paths each changes. ST-LN-63: the body of the former per-ticket loop, one log with `--remerge-diff`
 * and once more without it when that fails; undefined when both fail.
 */
function ownAfterVerify(root: string, id: string, def: string | undefined, want: { commit: string; tips: string[] }, isMapPath: (path: string) => boolean): AfterVerify | undefined {
  const rewritten = rewrittenAfter(root, id, want.commit, want.tips, def, isMapPath);
  if (rewritten !== undefined) return rewritten;
  const opts = { cwd: root, ...GIT_QUIET, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } };
  // BUG-LN-19: no --reverse, since git 2.36 to 2.47 list a clean merge's files wrong when it meets --remerge-diff (fixed in git
  // 2.48); the list is put oldest first below instead, which is all --reverse does.
  const args = (remerge: boolean) => [
    '-c', 'core.quotePath=false', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '-z', '--topo-order', '--format=%x01%H%x00%P', '--raw', '--no-abbrev', '--no-renames',
    ...(remerge ? ['--remerge-diff'] : []), ...want.tips, '^' + want.commit, ...(def === undefined ? [] : ['^' + def]), '--',
  ];
  let raw: string;
  let remerged = def !== undefined;
  try {
    raw = execFileSync('git', args(true), opts);
  } catch {
    remerged = false; // git before 2.36 has no --remerge-diff: a merge then counts as a change
    try {
      raw = execFileSync('git', args(false), opts);
    } catch {
      return undefined;
    }
  }
  return dropBaselineAppends(root, parseAfterRaw(raw, remerged)).reverse(); // #466 R18
}

/**
 * ST-LN-26: per ticket, the commits reachable from its tips and not from its start commit nor the default ref, oldest
 * first in graph order, with the paths each changes. A git failure drops the entry; it is never an environment error.
 */
function gitAfterVerify(root: string, wanted: Record<string, { commit: string; tips: string[]; id?: string }>, isMapPath: (path: string) => boolean): Record<string, AfterVerify> {
  const out: Record<string, AfterVerify> = {};
  let entries = Object.entries(wanted);
  if (entries.length === 0) return out;
  const opts = { cwd: root, ...GIT_QUIET, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } };
  const def = defaultRefOf(root);
  if (def !== undefined) {
    let listed: string[];
    try {
      listed = execFileSync('git', ['rev-list', '--ignore-missing', ...entries.map(([, w]) => w.commit), '^' + def, '--'], opts)
        .split('\n')
        .filter((l) => l !== '')
        .map((l) => l.toLowerCase());
    } catch {
      return out;
    }
    const unlisted = entries.filter(([, w]) => !listed.some((sha) => sha.startsWith(w.commit.toLowerCase())));
    entries = entries.filter(([, w]) => listed.some((sha) => sha.startsWith(w.commit.toLowerCase())));
    // A start commit rev-list drops may be missing from this clone, a rewrite the stage trace reads; one on the default ref stays dropped.
    for (const [key, w] of unlisted) {
      const id = w.id ?? key;
      const lost = rewrittenAfter(root, id, w.commit, w.tips, def, isMapPath);
      if (lost !== undefined) out[key] = lost;
    }
  }
  for (const [key, w] of entries) {
    const commits = ownAfterVerify(root, w.id ?? key, def, w, isMapPath);
    if (commits !== undefined) out[key] = commits;
  }
  return out;
}

type WalkCommit = { parents: string[]; files: string[]; subject: string; oddModes?: string[] };
type Walk = Map<string, WalkCommit>;

/** ST-LN-96: the positives `walkOver` found missing from this repository for a walk it had to retry; never set for a walk that went through the first time. */
const MISSING_STARTS = new WeakMap<Walk, ReadonlySet<string>>();

/**
 * ST-LN-63: false only for a ticket with a lane other than `S` and an open task. Core reads `afterVerify` for a lane S
 * ticket and for a ticket with no open task, so such a ticket gets neither a review start nor an after-verify read.
 */
function readsAfter(snapshot: RepoSnapshot, id: string): boolean {
  const lane = snapshot.tickets[id]?.frontmatter?.lane;
  return lane === undefined || lane === 'S' || !hasOpenTask(snapshot, id);
}

/** A task of the ticket's plan whose number is not a key of its ledger's `done` (stage.ts: `open`). */
function hasOpenTask(snapshot: RepoSnapshot, id: string): boolean {
  const work = workOf(snapshot, id);
  const done = work?.ledger?.done ?? {};
  return (work?.plan?.tasks ?? []).some((t) => !Object.hasOwn(done, String(t.n)));
}

/** ST-LN-63: true only for a ticket with a lane other than `S` and an open task, the one state core reads a plan subject in. */
function readsSubject(snapshot: RepoSnapshot, id: string): boolean {
  const lane = snapshot.tickets[id]?.frontmatter?.lane;
  return lane !== undefined && lane !== 'S' && hasOpenTask(snapshot, id);
}

/**
 * ST-LN-63: one `git log --stdin` over every positive and, when there is a default ref, `^<def>`: each commit reachable
 * from a positive and not from the default ref, keyed by its lower-case sha, with its parents, its subject and, for a
 * non-merge, its paths against its parent. A merge's paths are never read (D-10), so its `files` is empty. Any failure
 * (exit code, ENOBUFS, an option an old git rejects) gives undefined.
 */
function gitWalk(root: string, def: string | undefined, positives: string[]): Walk | undefined {
  let raw: string;
  try {
    raw = execFileSync(
      'git',
      ['-c', 'core.quotePath=false', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--stdin', '--ignore-missing', '-z', '--format=%x01%H%x00%P%x00%s', '--raw', '--no-abbrev', '--no-renames', '--'],
      {
        cwd: root,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
        input: [...positives, ...(def === undefined ? [] : ['^' + def])].map((l) => l + '\n').join(''),
      },
    );
  } catch {
    return undefined;
  }
  const walk: Walk = new Map();
  const tokens = raw.split('\0');
  let i = 0;
  while (i < tokens.length) {
    if (!tokens[i].startsWith('\x01')) {
      i += 1;
      continue;
    }
    const sha = tokens[i].slice(1).toLowerCase();
    const parents = (tokens[i + 1] ?? '').split(' ').filter((p) => p !== '').map((p) => p.toLowerCase());
    const subject = tokens[i + 2] ?? '';
    const { entries, next } = rawEntriesAt(tokens, i + 3);
    i = next;
    const odd = entries.filter((e) => e.odd).map((e) => e.path);
    walk.set(sha, { parents, files: parents.length > 1 ? [] : entries.map((e) => e.path), subject, ...(parents.length > 1 || odd.length === 0 ? {} : { oddModes: odd }) });
  }
  return walk;
}

/**
 * ST-LN-63: what `ownAfterVerify` gives a ticket whose history after `start` is a chain of single-parent commits. `'drop'`:
 * the start is not in the walk, so it is on the default ref or missing, as the former `rev-list` filter drops it. `'own'`:
 * a merge, a root, the walk's edge or a tip off the chain stands between a tip and the start, so git answers (D-10).
 */
function walkAfter(walk: Walk, start: string, tips: string[]): AfterVerify | 'drop' | 'own' {
  const wanted = start.toLowerCase();
  const found = [...walk.keys()].filter((k) => k.startsWith(wanted));
  if (found.length === 0) return 'drop';
  if (found.length > 1) return 'own';
  const s = found[0] as string;
  const inside = [...new Set(tips.map((t) => t.toLowerCase()))].filter((t) => walk.has(t));
  if (inside.length === 0) return [];
  for (const top of inside) {
    const chain: string[] = [];
    let at = top;
    while (at !== s) {
      const c = walk.get(at);
      if (c === undefined || c.parents.length !== 1) break;
      chain.push(at);
      at = c.parents[0] as string;
    }
    if (at !== s) continue;
    const met = new Set([...chain, s]);
    if (!inside.every((t) => met.has(t))) continue;
    return chain.reverse().map((sha) => {
      const c = walk.get(sha) as WalkCommit;
      return { sha, parents: [...c.parents], files: [...c.files], ...(c.oddModes === undefined ? {} : { oddModes: [...c.oddModes] }) };
    });
  }
  return 'own';
}

/**
 * ST-LN-63: what `git log -1 <tip> -- <path>` names, answered only on a chain of single-parent commits: the first commit
 * from the tip whose paths hold `path`, null when a root is reached without one, `'own'` when the chain leaves the walk or
 * meets a merge, since accord never steps through a merge (D-10).
 */
function walkPath(walk: Walk, tip: string, path: string): string | null | 'own' {
  let at = tip.toLowerCase();
  for (;;) {
    const c = walk.get(at);
    if (c === undefined || c.parents.length > 1) return 'own';
    if (c.files.includes(path)) return at;
    if (c.parents.length === 0) return null;
    at = c.parents[0] as string;
  }
}

/** X's start commit: its `verified_commit`, else the `commit:` of its verification.md, each kept only when a sha. */
function startOf(snapshot: { tickets: RepoSnapshot['tickets']; verifications: RepoSnapshot['verifications'] }, id: string): string | undefined {
  const own = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id]?.frontmatter?.verified_commit : undefined;
  const recorded = Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id]?.frontmatter?.commit : undefined;
  return [own, recorded].find((c): c is string => typeof c === 'string' && isSha(c));
}

/** A ticket not yet verified starts at the last commit on the tip that touched its review.md; undefined when none. */
function reviewStartOf(root: string, id: string, tips: string[]): string | undefined {
  try {
    const sha = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%H', ...tips, '--', `accord/tickets/${id}/review.md`], { cwd: root, ...GIT_QUIET, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } }).trim();
    return isSha(sha) ? sha : undefined;
  } catch {
    return undefined;
  }
}

const REVIEW_OPTS = (root: string) => ({ cwd: root, encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

/** ST-LN-31: the last commit on HEAD whose change to the ticket's review.md adds or removes a `## Round ` line. */
export function gitReviewCommit(root: string, id: string): string | undefined {
  try {
    const sha = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '-G', '^## Round ', '--format=%H', 'HEAD', '--', `:(literal)accord/tickets/${id}/review.md`], REVIEW_OPTS(root)).trim();
    return isSha(sha) ? sha : undefined;
  } catch {
    return undefined;
  }
}

/**
 * ST-LN-31: whether review.md is committed and unchanged, and the paths its review commit changes; a git failure is `clean: false`, so the gate fails closed.
 * ST-LN-63: `sha` is the review commit the caller read once (`gitReviewCommit`); none means no review commit, so `clean: false` with no git process.
 */
export function gitReviewFact(root: string, id: string, sha: string | undefined): { clean: boolean; files?: string[] } {
  if (sha === undefined) return { clean: false };
  try {
    const o = REVIEW_OPTS(root);
    const dirty = execFileSync('git', ['status', '--porcelain', '-z', '--untracked-files=all', '--', `:(literal)accord/tickets/${id}/review.md`], o) !== '';
    const raw = execFileSync('git', ['-c', 'log.showSignature=false', 'show', '--no-show-signature', '-z', '--format=', '--name-only', '--no-renames', sha], o);
    const files = raw.split('\0').map((t) => (t.startsWith('\n') ? t.slice(1) : t)).filter((t) => t !== '');
    return { clean: !dirty, files };
  } catch {
    return { clean: false };
  }
}

/** ST-LN-31: the commits on HEAD after the ticket's review commit `commit` (read once by the caller); undefined when there is none, so the gate fails closed. */
export function gitAfterReview(root: string, id: string, commit: string | undefined, isMapPath: (path: string) => boolean): AfterVerify | undefined {
  if (commit === undefined) return undefined;
  const r = gitAfterVerify(root, { [id]: { commit, tips: ['HEAD'] } }, isMapPath);
  return Object.hasOwn(r, id) ? r[id] : undefined;
}

/** ST-LN-17: each ## Return from verify sha of the ticket's review.md -> confirmed by git (the preamble Ruling on the marker). */
export function gitReturnFacts(root: string, id: string, shas: readonly string[]): Record<string, boolean> {
  const ancestor = gitAncestors(root, [...shas]);
  const path = 'accord/tickets/' + id + '/review.md';
  const out: Record<string, boolean> = {};
  for (const sha of shas) {
    out[sha] = false;
    if (!ancestor[sha]) continue;
    let text: string | undefined;
    try {
      text = gitFilesAt(root, sha, [path])[path];
    } catch {
      text = undefined;
    }
    if (text === undefined) continue;
    const last = normaliseText(text).split('\n').filter((l) => l.trim() !== '').pop() ?? '';
    out[sha] = /^verdict:\s*(converged|accepted-by-owner)(\s|$)/.test(last.trim());
  }
  return out;
}

/** `snapshot` with returnFacts[id] set when its review.md holds a marker; `snapshot` itself otherwise. */
export function withReturnFacts(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  const shas = (snapshot.work?.[id]?.rounds?.cycles ?? []).flatMap((c) => (c.marker === undefined ? [] : [c.marker]));
  if (shas.length === 0) return snapshot;
  return { ...snapshot, returnFacts: { ...snapshot.returnFacts, [id]: gitReturnFacts(root, id, shas) } };
}

/**
 * A claim's tip: its ref, plus the local branch when that is another ref, since `gitClaims` prefers the pushed one.
 * ST-LN-63: the local branch is there when the claim listing printed it, so no git process runs here.
 */
function claimTips(id: string, ref: string, claimBranches: Record<string, string>, listed: ReadonlyMap<string, string>): string[] {
  const local = Object.hasOwn(claimBranches, id) ? 'refs/heads/' + claimBranches[id] : undefined;
  return local === undefined || local === ref || !listed.has(local) ? [ref] : [ref, local];
}

/** A ticket the walk may answer: its start commit or, with none, its review.md, its tips and the sha of each (undefined when git named one of them no sha). */
type AfterEntry = { id: string; start: string | undefined; tips: string[]; shas: string[] | undefined };

/** The shas one walk starts from: every claim tip, HEAD's commit when the branch names a ticket, and every start commit. */
function claimPositives(
  claimRefs: Record<string, string>,
  claimBranches: Record<string, string>,
  listed: ReadonlyMap<string, string>,
  headCommit: string | undefined,
  entries: readonly AfterEntry[],
): string[] {
  const positives = new Set<string>();
  for (const id of Object.keys(claimRefs)) for (const t of claimTips(id, claimRefs[id], claimBranches, listed)) positives.add(listed.get(t) ?? '');
  if (headCommit !== undefined) positives.add(headCommit);
  for (const e of entries) if (e.start !== undefined) positives.add(e.start);
  positives.delete('');
  return [...positives];
}

/**
 * ST-LN-63: the positives no object of this repository holds, from one `cat-file --batch-check`; none when git failed. `git log
 * --stdin --ignore-missing` still exits 128 on a missing sha, so one start rewritten away or never fetched would fail the whole walk.
 */
function missingShas(root: string, positives: readonly string[]): string[] {
  try {
    const out = execFileSync('git', ['cat-file', '--batch-check'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      input: positives.map((p) => p + '\n').join(''),
    });
    const lines = out.split('\n');
    return positives.filter((_, i) => lines[i]?.endsWith(' missing') === true);
  } catch {
    return [];
  }
}

/**
 * The default ref and the walk over `positives`; neither when there is nothing to walk. A failed walk is tried once more
 * without the positives that are missing here, so a missing start costs two more git processes, not one read per ticket; its
 * ticket is dropped from the walk, as `rev-list --ignore-missing` drops it.
 */
function walkOver(root: string, positives: readonly string[]): { walk: Walk | undefined; def: string | undefined; refs?: DefaultRefs } {
  if (positives.length === 0) return { walk: undefined, def: undefined };
  const refs = defaultRefs(root, true);
  const def = refs.origin ?? refs.local;
  const walk = gitWalk(root, def, [...positives]);
  if (walk !== undefined) return { walk, def, refs };
  const missing = new Set(missingShas(root, positives));
  const rest = positives.filter((p) => !missing.has(p));
  const retried = missing.size === 0 || rest.length === 0 ? undefined : gitWalk(root, def, rest);
  if (retried !== undefined) MISSING_STARTS.set(retried, missing);
  return { walk: retried, def, refs };
}

/**
 * ST-LN-63: each entry's commits after its start, answered from the walk for a straight history and by git alone for a merge,
 * an unresolvable start, a tip git named no sha for, or when the walk failed (D-08, D-10). Entries of one id with the same
 * start and tips are read once. The result is aligned with `entries`; undefined where the ticket has none.
 */
function resolveAfter(root: string, entries: readonly AfterEntry[], walk: Walk | undefined, def: string | undefined, isMapPath: (path: string) => boolean): (AfterVerify | undefined)[] {
  const unique: AfterEntry[] = [];
  const seen = new Map<string, number>();
  const slot = entries.map((e) => {
    const key = [e.id, e.start ?? '', ...e.tips].join('\0');
    let at = seen.get(key);
    if (at === undefined) {
      at = unique.length;
      unique.push(e);
      seen.set(key, at);
    }
    return at;
  });
  const resolved = new Map<number, AfterVerify>();
  const viaGit: Record<string, { commit: string; tips: string[]; id: string }> = {};
  const reviewPath = (id: string) => `accord/tickets/${id}/review.md`;
  unique.forEach((e, i) => {
    // Without a walk, or with a tip git has no sha for, the ticket is read by git alone, as before (D-08).
    if (walk === undefined || e.shas === undefined) {
      const commit = e.start ?? reviewStartOf(root, e.id, e.tips);
      if (commit !== undefined) viaGit[String(i)] = { commit, tips: e.tips, id: e.id };
      return;
    }
    let commit = e.start;
    if (commit === undefined) {
      // Every tip outside the walk is on the default ref, where a review commit is dropped.
      if (!e.shas.some((s) => walk.has(s.toLowerCase()))) return;
      const one = new Set(e.shas.map((s) => s.toLowerCase())).size === 1 && e.shas.every((s) => walk.has(s.toLowerCase()));
      const named = one ? walkPath(walk, e.shas[0] as string, reviewPath(e.id)) : 'own';
      if (named === null) return;
      commit = named === 'own' ? reviewStartOf(root, e.id, e.tips) : named;
      if (commit === undefined || !walk.has(commit.toLowerCase())) return; // a sha not in the walk is on the default ref
    }
    const after = walkAfter(walk, commit, e.shas);
    if (after === 'drop') {
      // The start is on the default ref or missing from this clone: only a missing one is a rewrite the stage trace reads (ST-LN-96), and the
      // walk already knows which: a start on the default ref made the first walk go through, so no process runs here.
      if (MISSING_STARTS.get(walk)?.has(commit) === true) resolved.set(i, [{ sha: (e.shas[0] as string).toLowerCase(), parents: [] }]);
      return;
    }
    const list = after === 'own' ? ownAfterVerify(root, e.id, def, { commit, tips: e.tips }, isMapPath) : after;
    if (list !== undefined) resolved.set(i, list);
  });
  const fromGit = gitAfterVerify(root, viaGit, isMapPath);
  return slot.map((i) => resolved.get(i) ?? (Object.hasOwn(fromGit, String(i)) ? fromGit[String(i)] : undefined));
}

/**
 * The ticket id a branch name carries under the templates in force, or undefined. A `t/` name is matched only by
 * `t/{id}`. The templates are the expanded ones (`{type}` already one template per listed word, D-11). The candidates of every
 * template come in template order, shortest first within one (a `{slug}` makes the id ambiguous), and issue #341 D-07a/D-07b choose
 * (branchIdOf): the first `known` id, else the first of the repository's id shape under `config`, else the one id of a template
 * without `{slug}`, else the shortest id that starts with a letter and ends in a digit run, else none.
 */
export function ticketOfBranch(name: string, templates: readonly string[], known: (id: string) => boolean, config?: Parameters<typeof branchIdOf>[3], sliceKnown?: (id: string, n: number) => boolean): string | undefined {
  const own = branchIdOf(name, templates, known, config)?.id;
  if (own !== undefined) return own;
  // Phase 15 D-31: `slice/<id>/<n>` names ticket `<id>` for every reader that maps a branch to its ticket, when `<id>` is a known ticket; it matches no claim template, so `claimOfBranch` never reads it.
  // With `sliceKnown` the ticket must also have a slice `<n>` of this repository: a branch of that name that is not one is another ticket's with the same id.
  const slice = sliceOfBranch(name);
  return slice !== undefined && known(slice.id) && (sliceKnown === undefined || sliceKnown(slice.id, slice.n)) ? slice.id : undefined;
}

/**
 * The `sliceKnown` of `ticketOfBranch` for a reader that holds the snapshot: a ticket has slice `n` of THIS repository when its plan lists one (built here, with no `repo:`). A plan that cannot be read, or one with no
 * `## Slice` section, says nothing against any number, so a branch is read as before there.
 */
export function sliceKnownIn(snapshot: RepoSnapshot): (id: string, n: number) => boolean {
  return (id, n) => {
    const slices = workOf(snapshot, id)?.plan?.slices;
    return slices === undefined || slices.length === 0 || slices.some((s) => s.n === n && s.repo === undefined);
  };
}

/** The ticket a branch CLAIMS under the templates in force: `ticketOfBranch` without the slice branches of Phase 15 D-31, which name a ticket but never claim it. */
function claimOfBranch(name: string, templates: readonly string[], known: (id: string) => boolean, config?: Parameters<typeof branchIdOf>[3]): string | undefined {
  return branchIdOf(name, templates, known, config)?.id;
}

/** The author email of a commit object's headers; undefined with an `encoding` header or no author line, where `git show` decides. */
function headAuthorOf(body: string): string | undefined {
  const headers = body.split('\n\n', 1)[0] ?? '';
  const lines = headers.split('\n');
  if (lines.some((l) => l.startsWith('encoding '))) return undefined;
  const line = lines.find((l) => l.startsWith('author '));
  if (line === undefined) return undefined;
  const open = line.lastIndexOf('<');
  const close = line.indexOf('>', open);
  return open < 0 || close < 0 ? undefined : line.slice(open + 1, close);
}

/** `noConfig`: issue #341 D-01a, the default branch exists and holds no accord/config.yml at all (a local-only install); left out when it holds one or git could not say. */
type DefaultBranch = { exists: boolean; template?: string; noConfig?: true; head?: { commit: string; author: string } | 'unborn' };

/**
 * ST-LN-63: what the light load read (the tracked tree, the files under `accord/` with the tokens and the test report, and the default
 * branch), handed back to `loadFromFs` so finishing the full load reads none of them again. Callers outside this file only pass it back.
 */
export type LightLoad = { tree: string[]; files: Record<string, string>; defaultBranch: DefaultBranch };

/**
 * D-07: the default branch is the first of origin/HEAD, origin/main, origin/master naming a commit; its valid `branch` is a template in force.
 * ST-LN-63: the same `cat-file --batch` also reads HEAD, whose commit and author `head` carries ('unborn' when HEAD names nothing,
 * undefined when the batch failed or the commit needs `git show`).
 */
function gitDefaultBranch(root: string): DefaultBranch {
  const refs = ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master'];
  let out: Buffer;
  try {
    out = catFileBatch(root, [...refs.flatMap((r) => [r, r + ':accord/config.yml']), 'HEAD'], {
      pre: ['-c', 'credential.interactive=never'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    });
  } catch {
    return { exists: true };
  }
  let at = 0;
  const next = (): { type: string; body: string; sha?: string } | undefined => {
    const nl = out.indexOf(10, at);
    if (nl < 0) return undefined;
    const m = /^([0-9a-f]+) (\w+) (\d+)$/.exec(out.toString('utf8', at, nl));
    if (m === null) {
      at = nl + 1; // `<name> missing`
      return { type: 'missing', body: '' };
    }
    const size = Number(m[3]);
    const body = out.toString('utf8', nl + 1, nl + 1 + size);
    at = nl + 1 + size + 1;
    return { type: m[2] as string, body, sha: m[1] as string };
  };
  // All seven objects are read before deciding: the default branch is the first of the three refs, and HEAD comes last.
  const objects = Array.from({ length: refs.length * 2 + 1 }, next);
  const tip = objects[refs.length * 2];
  const author = tip?.type === 'commit' ? headAuthorOf(tip.body) : undefined;
  const head: { commit: string; author: string } | 'unborn' | undefined =
    tip === undefined ? undefined : tip.type === 'missing' ? 'unborn' : tip.sha === undefined || author === undefined ? undefined : { commit: tip.sha, author };
  for (let i = 0; i < refs.length; i++) {
    const commit = objects[i * 2];
    const config = objects[i * 2 + 1];
    if (commit === undefined || config === undefined) break;
    if (commit.type === 'commit') {
      return {
        exists: true,
        ...(config.type === 'blob' && branchTemplateOf(config.body) !== undefined ? { template: branchTemplateOf(config.body) as string } : {}),
        ...(config.type === 'missing' ? { noConfig: true as const } : {}),
        ...(head === undefined ? {} : { head }),
      };
    }
  }
  return { exists: false, ...(head === undefined ? {} : { head }) };
}

/** The branch name; '' for a detached HEAD; undefined when git could not say. */
export function currentBranch(root: string): string | undefined {
  try {
    // symbolic-ref answers on an unborn branch too, where rev-parse fails.
    return execFileSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (e) {
    const { status, stdout } = e as { status?: number | null; stdout?: string };
    return status === 1 && (stdout ?? '').trim() === '' ? '' : undefined;
  }
}

/** Phase 08.9.2 Ruling-narrow: the ticket a narrow load is for, or the one the current branch names (an object, so a ticket whose id is a word never reads as the branch's). */
export type NarrowTarget = string | { active: true };

function loadParts(root: string, stage = false, light = false, defer = false, from?: LightLoad, narrow?: NarrowTarget, named = false): {
  input: SnapshotInput;
  /** With `narrow` only: the ticket the load is for (undefined when the branch names none), every ticket id of the folder listing, and the parse memo the neighbourhood was read with. */
  narrowed?: { id: string | undefined; ids: string[]; memo: Map<string, unknown>; reach: ReadonlySet<string> };
  /** In light mode only: what was read, for `loadFromFs(root, { from })` to finish the load with. */
  lightLoad?: LightLoad;
  claimRefs: Record<string, string>;
  listed: ReadonlyMap<string, string>;
  /** The current branch, read once outside light mode (ST-LN-63). */
  branch?: { name: string | undefined };
  /** With `defer` only: the entries no walk has answered yet, the HEAD commit when the branch names a ticket, and that ticket. */
  deferred?: { entries: AfterEntry[]; headCommit: string | undefined; own: string | undefined };
  templates: string[];
  known: (id: string) => boolean;
  statusOf: (id: string) => string | undefined;
} {
  // ST-LN-63: with `from`, the light load's reads are taken as they are: no ls-files, no file read, no default-branch read.
  const tree = from?.tree ?? gitTree(root);
  const listing = narrow === undefined ? undefined : accordListing(root);
  const files = from === undefined ? (listing?.files ?? accordFiles(root)) : { ...from.files };
  // First pass reads the config; the tokens file and the test report are read the same way,
  // and a missing one is lint's concern (LINT-04, FMT-11).
  let first = loadSnapshot({ files, tree });
  const config = first.config;
  if (from === undefined) {
    for (const value of [config?.design.tokens, config?.tests?.report]) {
      const key = containedPath(root, value);
      if (key !== undefined) files[key] = readFileSync(join(root, key), 'utf8');
    }
  }
  const defaultBranch = from?.defaultBranch ?? gitDefaultBranch(root);
  // Issue #341 D-11: a template with `{type}` is read once per word of the checkout's branch_types (R-11), so a name is a claim only under a listed word.
  const branchTemplates = expandBranchTypes(
    [...new Set([DEFAULT_BRANCH_TEMPLATE, defaultBranch.template, config?.branch].filter((t): t is string => t !== undefined))],
    branchTypesOf(config),
  );
  // Phase 08.9.2 Ruling-narrow: the target's file and folder, its parent and, transitively, every id its depends_on names are read now; any other ticket is known by its file name only.
  let branchRead: { name: string | undefined } | undefined;
  let narrowed: { id: string | undefined; ids: string[]; memo: Map<string, unknown>; reach: ReadonlySet<string> } | undefined;
  let namedElsewhere: string[] | undefined;
  if (narrow !== undefined && listing !== undefined) {
    const listed = new Set(listing.ticketIds);
    let target: string | undefined;
    if (typeof narrow === 'string') target = narrow;
    else {
      branchRead = { name: currentBranch(root) };
      target = branchRead.name === undefined || branchRead.name === '' ? undefined : ticketOfBranch(branchRead.name, branchTemplates, (id) => listed.has(id), config);
    }
    const memo = new Map<string, unknown>();
    const seen = new Set<string>();
    const queue = target === undefined ? [] : [target];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (listed.has(id)) {
        const path = 'accord/tickets/' + id + '.md';
        const text = readFileSync(join(root, path), 'utf8');
        files[path] = text;
        const t = loadSnapshot({ files: { [path]: text }, tree: [] }, { memo }).tickets[id]?.frontmatter;
        const next = [...(t?.parent === undefined ? [] : [t.parent]), ...(t?.depends_on ?? [])];
        for (const n of next) if (typeof n === 'string') queue.push(n);
      }
      for (const rel of listing.records.get(id) ?? []) files[rel] = readFileSync(join(root, rel), 'utf8');
    }
    narrowed = { id: target, ids: listing.ticketIds, memo, reach: seen };
    first = loadSnapshot({ files, tree }, { memo });
    // Done holds each report case against the `@test:` tags of every ticket. With a report that was read, each ticket left out gives its tags, read by the same parser and reader as a loaded one; its records are not opened,
    // and a file whose text holds no `@test:` can name no case.
    const report = containedPath(root, config?.tests?.report);
    if (named && target !== undefined && first.tickets[target]?.frontmatter?.lane !== undefined && report !== undefined) {
      const tags = new Set<string>();
      for (const id of listing.ticketIds) {
        if (seen.has(id)) continue;
        const path = 'accord/tickets/' + id + '.md';
        const text = readFileSync(join(root, path), 'utf8');
        if (!text.includes('@test:')) continue;
        for (const tag of namedTestIds(loadSnapshot({ files: { [path]: text }, tree: [] }, { memo }))) tags.add(tag);
      }
      namedElsewhere = [...tags];
    }
  }
  const listedIds = narrowed === undefined ? undefined : new Set(narrowed.ids);
  const known = listedIds === undefined ? (id: string) => Object.hasOwn(first.tickets, id) : (id: string) => listedIds.has(id);
  const statusOf = (id: string) => first.tickets[id]?.frontmatter?.status;
  // The prompt-expansion hook reads only the tickets, the config and the branch templates; each git spawn it skips is ~50 ms on Windows.
  if (light) {
    return {
      input: { files, tree, ...(branchTemplates.length === 1 ? {} : { branchTemplates }) },
      lightLoad: { tree, files: { ...files }, defaultBranch },
      claimRefs: {},
      listed: new Map(),
      templates: branchTemplates,
      known,
      statusOf,
    };
  }
  const facts = gitFacts(root, defaultBranch.head);
  const git = facts === undefined ? undefined : { commit: facts.commit, authors: facts.authors };
  const { claims, branches: claimBranches, refs: claimRefs, activity: branchActivity, listed, onRemote: claimOnRemote } = gitClaims(root, branchTemplates, known, config);
  // D-09: a new claim is named by the default branch's template whenever it holds a readable one. Issue #341 D-01, D-01a: only when the default branch holds no
  // accord/config.yml at all (a local-only install), or there is no default branch, does the working tree's `branch` name it; a default-branch config without a
  // `branch` (or with one this version refuses) means the team uses t/{id}, so one person's unmerged `branch` never renames only their own claims.
  const claimTemplate = defaultBranch.template ?? (!defaultBranch.exists || defaultBranch.noConfig === true ? config?.branch : undefined) ?? DEFAULT_BRANCH_TEMPLATE;
  const lastActivity: Record<string, number> = { ...facts?.activity };
  for (const [id, t] of Object.entries(branchActivity)) if (t > (lastActivity[id] ?? 0)) lastActivity[id] = t;
  // ST-LN-26: the commits after verify, for the ticket on this branch (HEAD) and for each claimed ticket (its tips).
  // ST-LN-63: the branch is read once, here, and handed on.
  const branch = branchRead ?? { name: currentBranch(root) };
  const own = branch.name === undefined || branch.name === '' ? undefined : ticketOfBranch(branch.name, branchTemplates, known, config);
  // An entry: a ticket with a start commit or a review.md, with tips, that core reads `afterVerify` for.
  const entries: AfterEntry[] = [];
  for (const id of Object.keys(first.tickets)) {
    const start = startOf(first, id);
    if (start === undefined && !Object.hasOwn(files, `accord/tickets/${id}/review.md`)) continue;
    if (!readsAfter(first, id)) continue;
    const tips = id === own ? ['HEAD'] : Object.hasOwn(claimRefs, id) ? claimTips(id, claimRefs[id], claimBranches, listed) : undefined;
    if (tips === undefined) continue;
    const shas = tips.map((t) => (t === 'HEAD' ? facts?.commit : listed.get(t)));
    entries.push({ id, start, tips, shas: shas.every((s): s is string => s !== undefined) ? shas : undefined });
  }
  const headCommit = own !== undefined && facts !== undefined ? facts.commit : undefined;
  const afterVerify: Record<string, AfterVerify> = {};
  if (!defer) {
    const { walk, def } = walkOver(root, claimPositives(claimRefs, claimBranches, listed, headCommit, entries));
    const lists = resolveAfter(root, entries, walk, def, mapPathOf(mapLayoutOf(first)));
    entries.forEach((e, i) => {
      if (lists[i] !== undefined) afterVerify[e.id] = lists[i] as AfterVerify;
    });
  }
  let planFacts: Record<string, { subject?: string; clean: boolean }> | undefined;
  // Phase 08.8.1 D-05: for a ticket whose plan.md is on disk, the first of its plan.md and ledger.md that git's tree lacks (git ignores it), else its plan.md when git status lists it untracked. A ledger.md that is
  // untracked is the normal state after `accord task-done`, which leaves the line uncommitted, and its done lines are read from disk, so only an ignored ledger.md is named. The listing and the status are
  // the ones this load already reads, so `show` and `anchor` spawn nothing more.
  const trackFacts: Record<string, { state: 'ignored' | 'untracked'; path: string }> = {};
  if (stage) {
    const { dirty, untracked } = gitDirty(root);
    const held = new Set(tree);
    planFacts = {};
    for (const path of Object.keys(files)) {
      const id = /^accord\/tickets\/([^/]+)\/plan\.md$/.exec(path)?.[1];
      if (id === undefined) continue;
      const subject = facts?.planSubjects[id];
      planFacts[id] = { ...(subject === undefined ? {} : { subject }), clean: !dirty.has(path) };
      const records = [path, `accord/tickets/${id}/ledger.md`].filter((r) => Object.hasOwn(files, r));
      const ignored = records.find((r) => !held.has(r));
      if (ignored !== undefined) trackFacts[id] = { state: 'ignored', path: ignored };
      else if (untracked.has(path)) trackFacts[id] = { state: 'untracked', path };
    }
  }
  // ST-LN-94 CR-01: a lane R ticket is done only on a record its branch changed since the claim, which git says; none of this runs without one.
  const researchFacts = facts === undefined ? undefined : researchFactsFor(root, first.tickets, { ref: researchRef(root, first.tickets), ...(config === undefined ? {} : { config }) });
  const input: SnapshotInput = {
    files,
    tree,
    ...(researchFacts === undefined ? {} : { researchFacts }),
    ...(planFacts === undefined ? {} : { planFacts }),
    ...(Object.keys(trackFacts).length === 0 ? {} : { trackFacts }),
    ...(branchTemplates.length === 1 ? {} : { branchTemplates }),
    ...(git === undefined ? {} : { git }),
    // Omitted when empty, so a repository with no ticket branch loads exactly as before.
    ...(Object.keys(claims).length === 0 ? {} : { claims, claimBranches }),
    ...(claimTemplate === DEFAULT_BRANCH_TEMPLATE ? {} : { claimTemplate }),
    ...(Object.keys(lastActivity).length === 0 ? {} : { lastActivity }),
    ...(Object.keys(claimOnRemote).length === 0 ? {} : { claimOnOrigin: claimOnRemote }),
    ...(Object.keys(afterVerify).length === 0 ? {} : { afterVerify }),
    ...(narrowed === undefined ? {} : { ticketIds: narrowed.ids }),
    ...(namedElsewhere === undefined ? {} : { namedElsewhere }),
  };
  return { input, claimRefs, listed, templates: branchTemplates, known, statusOf, branch, ...(narrowed === undefined ? {} : { narrowed }), ...(defer ? { deferred: { entries, headCommit, own } } : {}) };
}

export function loadFromFs(root: string, options: { stage?: boolean; light?: boolean; from?: LightLoad } = {}): SnapshotInput {
  return loadWithBranch(root, options).input;
}

/** ST-LN-63: the load and the current branch it read (none in light mode), so a command asks git for the branch once. */
export function loadWithBranch(
  root: string,
  options: { stage?: boolean; light?: boolean; from?: LightLoad } = {},
): { input: SnapshotInput; branch?: { name: string | undefined } } {
  const { input, branch } = loadParts(root, options.stage === true, options.light === true, false, options.from);
  return { input, ...(branch === undefined ? {} : { branch }) };
}

/**
 * Phase 08.9.2 Ruling-narrow, L-04: the load of a command for one ticket. Every file under `accord/` outside `accord/tickets/`, as `loadFromFs` reads them, then only the files of `target` (a ticket id, or `{ active: true }` for the ticket the
 * current branch names), of its `parent:` and of every id reached through `depends_on`, transitively; each id of `accord/tickets/` is known by its file name (`ids`, which a default-ref read takes whole) and its file is not opened. The git facts,
 * the claim branches and the stage facts are read as the full load reads them. `memo` holds the parse of the neighbourhood, for the command's own `loadSnapshot` to reuse. The input names every ticket id (`ticketIds`);
 * with `named`, which `gate done` alone sets, a repository whose report was read also opens each other ticket's own file for the report case ids it names (`namedElsewhere`).
 */
export function loadNarrow(
  root: string,
  target: NarrowTarget,
  options: { stage?: boolean; named?: boolean } = {},
): { input: SnapshotInput; branch: { name: string | undefined }; id: string | undefined; ids: string[]; memo: Map<string, unknown> } {
  const parts = loadParts(root, options.stage === true, false, false, undefined, target, options.named === true);
  const narrowed = parts.narrowed as NonNullable<typeof parts.narrowed>;
  return { input: parts.input, branch: parts.branch as { name: string | undefined }, id: narrowed.id, ids: narrowed.ids, memo: narrowed.memo };
}

/** ST-LN-63: the light load (what the prompt hook reads) and the parts it read, for `from` to finish a full load without reading them again. */
export function loadLight(root: string): { input: SnapshotInput; parts: LightLoad } {
  const { input, lightLoad } = loadParts(root, false, true);
  return { input, parts: lightLoad as LightLoad };
}

/** How many whole answers a `cat-file --batch` output starts with, and where they end: `<oid> <type> <size>` and its content, or one `<spec> missing` line. */
function batchAnswers(out: Buffer): { count: number; end: number } {
  let count = 0;
  let at = 0;
  for (;;) {
    const nl = out.indexOf(10, at);
    if (nl < 0) return { count, end: at };
    const m = /^[0-9a-f]+ [a-z]+ (\d+)$/.exec(out.toString('utf8', at, nl));
    const end = m === null ? nl + 1 : nl + 1 + Number(m[1]) + 1;
    if (end > out.length) return { count, end: at };
    count++;
    at = end;
  }
}

/**
 * The output of one `git cat-file --batch` over `specs`, run with `options` and no lazy fetch, as git 2.45 and newer give it.
 * BUG-LN-19: before git 2.45, a blob a partial clone lacks stops the whole batch ("could not fetch … from promisor remote",
 * exit 128) where newer git prints `<spec> missing`; the answers before it stand, it reads as missing, and the rest are asked
 * again, so one more git process per such blob, on that git only. Any other failure is thrown as git gave it.
 */
function catFileBatch(root: string, specs: readonly string[], options: { pre?: string[]; env?: NodeJS.ProcessEnv; maxBuffer?: number } = {}): Buffer {
  const parts: Buffer[] = [];
  let rest = specs;
  for (;;) {
    try {
      parts.push(
        execFileSync('git', [...(options.pre ?? []), 'cat-file', '--batch'], {
          cwd: root,
          stdio: ['pipe', 'pipe', 'pipe'],
          maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
          env: options.env ?? { ...process.env, GIT_NO_LAZY_FETCH: '1' },
          input: rest.map((s) => s + '\n').join(''),
        }),
      );
      return Buffer.concat(parts);
    } catch (err) {
      const { stdout, stderr } = err as { stdout?: unknown; stderr?: unknown };
      if (!Buffer.isBuffer(stdout) || !/ from promisor remote/.test(String(stderr ?? ''))) throw err;
      const { count, end } = batchAnswers(stdout);
      if (count >= rest.length) throw err;
      parts.push(stdout.subarray(0, end), Buffer.from(rest[count] + ' missing\n'));
      rest = rest.slice(count + 1);
      if (rest.length === 0) return Buffer.concat(parts);
    }
  }
}

/**
 * BUG-LN-2: the claim view. `checkout` is the working tree alone; `view` overlays, for each claimed ticket that is not
 * the current branch's own and whose claim ref is not merged into HEAD, the ticket's five records as that ref holds them.
 * One `git cat-file --batch`, no network (`GIT_NO_LAZY_FETCH`). A blob not present locally reads as absent.
 * Phase 08.9.2 Ruling-narrow: with `only`, the checkout holds the narrow set of that target (its file, its parent and its `depends_on` closure, as `loadNarrow` reads them) and the overlay takes only those
 * tickets' claim-branch copies; `ids` (every id of accord/tickets/) and `memo` (the parse of the narrow set) are returned for the command's own loads. The claim branch list is read whole, as before. A claim copy that names a parent or dependency outside the narrow set makes the call the full claim view (R-F, for that one case).
 * BUG-LN-27: `claimRefs` is the ref each claimed ticket's records are read from (the ref `gitClaims` picked), merged or not, for the commands that read a claim at its tip.
 * Phase 15 D-17, D-21, D-29: with `picture: 'repository'` (the dashboard only; ignored with `only`) the base of every ticket but the checkout's own is the default ref `doneRef` names: a record that ref has and HEAD lacks or holds
 * otherwise is read from the ref, so a worktree cut before a merge shows what the main checkout shows; a ticket file only this checkout holds keeps showing from it (Ruling R3, an unpublished draft). A claim is merged when its tip is
 * in the default ref (by ancestry, or by equal record blobs after a squash or rebase merge): it is not overlaid, and its id is returned on the input as `mergedClaims`. With no default ref the call is the one it was without the option.
 */
export function loadClaimView(
  root: string,
  options: { only?: NarrowTarget; picture?: 'repository' } = {},
): { checkout: SnapshotInput; view: SnapshotInput; branch: { name: string | undefined }; refs?: DefaultRefs; ids?: string[]; memo?: Map<string, unknown>; claimRefs: Record<string, string> } {
  // ST-LN-63: the branch is read once in loadParts, and the commits after each start come from one walk made here, over the
  // checkout's entries and the candidates' together.
  const parts = loadParts(root, true, false, true, undefined, options.only);
  const narrowed = parts.narrowed === undefined ? {} : { ids: parts.narrowed.ids, memo: parts.narrowed.memo };
  /** Narrow only: a ticket outside the neighbourhood the load reached (its own id included, even when the checkout holds no file of it) has no copy to overlay. */
  const inSet = (id: string): boolean => parts.narrowed === undefined || parts.narrowed.reach.has(id);
  const { input: bare, claimRefs, listed, statusOf } = parts;
  // the configured map's committed files, from the config text already in memory: a parse, no file read and no git process
  const mapConfig = bare.files['accord/config.yml'] === undefined ? undefined : loadConfig('accord/config.yml', bare.files['accord/config.yml']).config;
  const isMapPath = mapPathOf(mapLayout(mapConfig?.map?.tool));
  const branch = parts.branch as NonNullable<typeof parts.branch>;
  const { entries: checkoutEntries, headCommit, own } = parts.deferred as NonNullable<typeof parts.deferred>;
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
  /** The input with the `afterVerify` of the lists, aligned with `entries`. */
  const withAfter = (entries: readonly AfterEntry[], lists: readonly (AfterVerify | undefined)[], only?: (id: string) => boolean): Record<string, AfterVerify> => {
    const out: Record<string, AfterVerify> = {};
    entries.forEach((e, i) => {
      const list = lists[i];
      if (list !== undefined && (only === undefined || only(e.id))) out[e.id] = list;
    });
    return out;
  };
  const walked = (entries: readonly AfterEntry[]) => walkOver(root, claimPositives(claimRefs, bare.claimBranches ?? {}, listed, headCommit, entries));
  // Phase 15 D-17: the repository picture reads every ticket but the checkout's own from the default ref; the records HEAD and the ref differ on are read here, once.
  let picture: { ref: string; texts: Record<string, string>; ids: Set<string>; deleted: string[] } | undefined;
  if (options.picture === 'repository' && options.only === undefined) {
    const ref = doneRef(root, defaultRefs(root, true));
    if (ref !== undefined) {
      // A-WR-02: what the ref changed since the fork: added and changed records are read from it, the ones it deleted are dropped from the checkout's copy
      const changed = changedOnRef(root, ref).filter((c) => c.id !== own);
      picture = { ref, texts: gitFilesAt(root, ref, changed.filter((c) => c.status !== 'D').map((c) => c.path), env), ids: new Set(changed.map((c) => c.id)), deleted: changed.filter((c) => c.status === 'D').map((c) => c.path) };
    }
  }
  // One spawn for the merged set; a failure (an unborn HEAD) leaves it empty, as a non-ancestor.
  let merged = new Set<string>();
  let mergedIds: string[] = [];
  const refNames = Object.entries(claimRefs).filter(([id]) => inSet(id)).map(([, ref]) => ref);
  if (picture !== undefined) {
    // D-29: merged is judged against the default ref, not HEAD, so the answer is the same in every worktree.
    mergedIds = [...mergedClaims(root, Object.fromEntries(Object.entries(claimRefs).filter(([id]) => inSet(id))), picture.ref)];
    merged = new Set(mergedIds.map((id) => claimRefs[id]));
  } else if (refNames.length > 0) {
    try {
      const mergedOut = execFileSync('git', ['for-each-ref', '--merged', 'HEAD', '--format=%(refname)', ...refNames], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        env,
      });
      merged = new Set(mergedOut.split('\n').filter((l) => l !== ''));
    } catch {
      // unborn HEAD or git failure: nothing is merged
    }
  }
  // A squash or rebase merge leaves the claim tip unmerged: a terminal checkout copy is never superseded.
  const terminal = (id: string) => isTerminalStatus(statusOf(id));
  const candidates = Object.entries(claimRefs).filter(([id, ref]) => inSet(id) && id !== own && !merged.has(ref) && !terminal(id));
  if (candidates.length === 0 && (picture === undefined || (picture.ids.size === 0 && mergedIds.length === 0))) {
    const { walk, def, refs } = walked(checkoutEntries);
    const afterVerify = withAfter(checkoutEntries, resolveAfter(root, checkoutEntries, walk, def, isMapPath));
    const checkout: SnapshotInput = { ...bare, ...(Object.keys(afterVerify).length === 0 ? {} : { afterVerify }) };
    return { checkout, view: checkout, branch, claimRefs, ...(refs === undefined ? {} : { refs }), ...narrowed };
  }
  const wanted = candidates.flatMap(([id, ref]) => recordPaths(id).map((path) => ref + ':' + path));
  let out: Buffer = Buffer.alloc(0);
  try {
    if (wanted.length > 0) out = catFileBatch(root, wanted, { env });
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
    throw new UsageError('git cat-file failed reading the claim branches' + (stderr === '' ? '' : '\n' + stderr));
  }
  let at = 0;
  const read = new Map<string, string | undefined>();
  for (const spec of wanted) {
    const nl = out.indexOf(10, at);
    if (nl < 0) break;
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(out.toString('utf8', at, nl));
    if (m === null) {
      at = nl + 1; // `<name> missing`
      continue;
    }
    const size = Number(m[2]);
    // A tree or commit prints its header and content too: skip it whole, or every later answer shifts by one.
    if (m[1] === 'blob') read.set(spec, out.toString('utf8', nl + 1, nl + 1 + size));
    at = nl + 1 + size + 1;
  }
  const files = { ...bare.files };
  const planFacts = { ...bare.planFacts };
  // Phase 08.8.1 D-05: the checkout's track facts stay for the checkout's own tickets; a ticket read from its claim branch holds its records in git, so it has none.
  const trackFacts = { ...bare.trackFacts };
  // Phase 15 D-17: the default ref's records go in first, so a claim branch that is not merged overlays them below as it always did.
  if (picture !== undefined) {
    Object.assign(files, picture.texts);
    for (const path of picture.deleted) delete files[path];
    for (const id of picture.ids) delete trackFacts[id];
  }
  const planJobs: { id: string; ref: string; planPath: string }[] = [];
  const overlaid = new Set<string>();
  for (const [id, ref] of candidates) {
    if (read.get(ref + ':' + recordPaths(id)[0]) === undefined) continue;
    overlaid.add(id);
    delete trackFacts[id];
    const planPath = 'accord/tickets/' + id + '/plan.md';
    if (read.get(ref + ':' + planPath) === undefined) delete planFacts[id];
    else {
      planFacts[id] = { clean: true }; // the subject is filled in below, for the tickets whose state core reads it in
      planJobs.push({ id, ref, planPath });
    }
    for (const path of recordPaths(id)) {
      const text = read.get(ref + ':' + path);
      if (text === undefined) delete files[path];
      else files[path] = text;
    }
  }
  // Phase 15 D-17: a ticket read from the default ref has the plan facts that ref gives: a plan.md it holds, clean, and the subject of the last commit that changed it where core reads one.
  if (picture !== undefined) {
    for (const id of picture.ids) {
      if (overlaid.has(id)) continue;
      const planPath = 'accord/tickets/' + id + '/plan.md';
      if (files[planPath] === undefined) {
        delete planFacts[id];
        continue;
      }
      const present: Record<string, string> = {};
      for (const p of recordPaths(id)) if (files[p] !== undefined) present[p] = files[p];
      let subject = '';
      if (files[recordPaths(id)[0]] !== undefined && readsSubject(loadSnapshot({ files: present, tree: [] }), id)) {
        try {
          subject = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%s', picture.ref, '--', planPath], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, env }).replace(/\r?\n$/, '');
        } catch {
          // a commit not present locally reads as no subject, so the plan is not ready
        }
      }
      planFacts[id] = { ...(subject === '' ? {} : { subject }), clean: true };
    }
  }
  // Phase 08.9.2 Ruling-narrow, R-F (this one case): the neighbourhood was read from the checkout's copies. A claim copy that names a parent or a dependency the narrow set does not hold, and that exists, is a
  // relation `show` would read through the full load; the claim view is then the full one, as before this change.
  if (parts.narrowed !== undefined) {
    const { reach, ids: listedIds } = parts.narrowed;
    const listedSet = new Set(listedIds);
    for (const id of overlaid) {
      const path = recordPaths(id)[0];
      const fm = loadSnapshot({ files: { [path]: files[path] }, tree: [] }, { memo: parts.narrowed.memo }).tickets[id]?.frontmatter;
      for (const r of [...(fm?.parent === undefined ? [] : [fm.parent]), ...(fm?.depends_on ?? [])]) {
        if (typeof r === 'string' && !reach.has(r) && (listedSet.has(r) || Object.hasOwn(claimRefs, r))) return loadClaimView(root);
      }
    }
  }
  // A candidate is read from its overlaid texts: the start commit is the one its own branch records, and core reads its
  // `afterVerify` and its plan subject only in the states `readsAfter` and `readsSubject` name.
  const candidateEntries: AfterEntry[] = [];
  const subjectOf = new Set<string>();
  for (const [id, ref] of candidates) {
    const paths = recordPaths(id);
    if (files[paths[0]] === undefined) continue;
    const present: Record<string, string> = {};
    for (const p of paths) if (files[p] !== undefined) present[p] = files[p];
    const snap = loadSnapshot({ files: present, tree: [] });
    if (overlaid.has(id) && readsSubject(snap, id)) subjectOf.add(id);
    const start = startOf(snap, id);
    if (start === undefined && files[paths[3]] === undefined) continue;
    if (!readsAfter(snap, id)) continue;
    const tips = claimTips(id, ref, bare.claimBranches ?? {}, listed);
    const shas = tips.map((t) => listed.get(t));
    candidateEntries.push({ id, start, tips, shas: shas.every((s): s is string => s !== undefined) ? shas : undefined });
  }
  const all = [...checkoutEntries, ...candidateEntries];
  const { walk, def, refs } = walked(all);
  const lists = resolveAfter(root, all, walk, def, isMapPath);
  const fromCheckout = lists.slice(0, checkoutEntries.length);
  const checkoutAfter = withAfter(checkoutEntries, fromCheckout);
  const checkout: SnapshotInput = { ...bare, ...(Object.keys(checkoutAfter).length === 0 ? {} : { afterVerify: checkoutAfter }) };
  for (const { id, ref, planPath } of planJobs) {
    if (!subjectOf.has(id)) continue;
    const sha = listed.get(ref);
    const named = walk === undefined || sha === undefined ? 'own' : walkPath(walk, sha, planPath);
    let subject = '';
    if (named === 'own') {
      try {
        subject = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%s', ref, '--', planPath], {
          cwd: root,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 64 * 1024 * 1024,
          env,
        }).replace(/\r?\n$/, '');
      } catch {
        // a commit not present locally reads as no subject, so the plan is not ready
      }
    } else if (named !== null) subject = walk?.get(named)?.subject ?? '';
    planFacts[id] = { ...(subject === '' ? {} : { subject }), clean: true };
  }
  // ST-LN-13: a record the claim branch adds is read from that ref; a record the checkout or an earlier ref holds is kept.
  for (const [id, ref] of candidates) {
    const text = read.get(ref + ':' + recordPaths(id)[0]);
    if (text === undefined) continue;
    const mine = researchListed({ [recordPaths(id)[0]]: text }, []).filter((p) => !Object.hasOwn(checkout.files, p) && !Object.hasOwn(files, p));
    Object.assign(files, gitFilesAt(root, ref, mine));
  }
  // ST-LN-94 REVIEW2 WR-01: a lane R ticket read from its claimed branch has its research fact read at that branch's tip, where its claim is.
  const researchFacts: Record<string, ResearchFact> = { ...bare.researchFacts };
  let defaultRef: { ref: string | undefined } | undefined;
  const config = bare.files['accord/config.yml'] === undefined ? undefined : loadConfig('accord/config.yml', bare.files['accord/config.yml']).config; // ST-LN-50 D-06: the claim subjects to look for
  for (const [id, ref] of candidates) {
    const text = read.get(ref + ':' + recordPaths(id)[0]);
    if (text === undefined) continue;
    const t = loadSnapshot({ files: { [recordPaths(id)[0]]: text }, tree: [] }).tickets[id];
    if (t?.frontmatter?.lane !== 'R' || (t.frontmatter.research ?? []).length === 0) continue;
    defaultRef ??= { ref: defaultRefOf(root) };
    researchFacts[id] = gitResearchFact(root, t, { ref: defaultRef.ref, rev: ref, now: Math.floor(Date.now() / 1000), ...(config === undefined ? {} : { config }) });
  }
  const afterVerify: Record<string, AfterVerify> = {
    ...withAfter(checkoutEntries, fromCheckout, (id) => !candidates.some(([c]) => c === id) && picture?.ids.has(id) !== true),
    ...withAfter(candidateEntries, lists.slice(checkoutEntries.length)),
  };
  const view: SnapshotInput = { ...bare, files, planFacts, ...(mergedIds.length === 0 ? {} : { mergedClaims: mergedIds }), ...(Object.keys(researchFacts).length === 0 ? {} : { researchFacts }), ...(Object.keys(afterVerify).length === 0 ? {} : { afterVerify }) };
  if (Object.keys(trackFacts).length === 0) delete view.trackFacts;
  else view.trackFacts = trackFacts;
  return { checkout, view, branch, claimRefs, ...(refs === undefined ? {} : { refs }), ...narrowed };
}

/** IDS-1: `git config user.email`, trimmed; '' when unset (git exits 1). */
export function gitUserEmail(root: string): string {
  try {
    return execFileSync('git', ['config', 'user.email'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return '';
  }
}

/** IDS-1 D-11: a shallow clone hides deleted tickets behind its boundary commit, so used numbers cannot be seen. */
export function gitIsShallow(root: string): boolean {
  try {
    return execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() === 'true';
  } catch {
    return false;
  }
}

/**
 * IDS-1 D-10/D-11: every ticket id that ever appeared under accord/tickets or accord/archive in any ref already in the clone (an archived ticket keeps its id).
 * No fetch. --full-history keeps a side branch that added and deleted a ticket visible after a --no-ff merge.
 * Known limit: a treeless clone lacks the trees --name-only needs, so this throws.
 */
export function gitTicketIdsInHistory(root: string): string[] {
  const opts = { cwd: root, encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } };
  if (execFileSync('git', ['for-each-ref', '--count=1', '--format=%(refname)'], opts).trim() === '') return [];
  let raw: string;
  try {
    raw = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--all', '--full-history', '--no-renames', '--format=', '--name-only', '--', 'accord/tickets', 'accord/archive'], opts);
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
    throw new UsageError('git log failed reading ticket ids' + (stderr === '' ? '' : '\n' + stderr));
  }
  const ids = new Set<string>();
  for (const line of raw.split('\n')) {
    const id = /^accord\/(?:tickets|archive)\/([^/]+?)(?:\.md$|\/)/.exec(line.trim())?.[1];
    if (id !== undefined) ids.add(id);
  }
  return [...ids];
}

/** D-15: origin/HEAD's target when it resolves, else origin/main or origin/master; never fetched, never the local main. */
export function gitDefaultRef(root: string): string | undefined {
  return defaultRefs(root, false).origin;
}

/**
 * The utf8 text of each `<ref>:<path>` spec, in order, read with one `git cat-file --batch`; a missing one is `undefined`.
 * `what` names the ref in the error.
 */
export function catBatch(root: string, specs: readonly string[], what: string, maxBuffer = 64 * 1024 * 1024, env?: NodeJS.ProcessEnv): (string | undefined)[] {
  let out: Buffer;
  try {
    out = catFileBatch(root, specs, { maxBuffer, ...(env === undefined ? {} : { env }) });
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
    throw new UsageError('git cat-file failed reading ' + what + (stderr === '' ? '' : '\n' + stderr));
  }
  const texts: (string | undefined)[] = [];
  let at = 0;
  for (let i = 0; i < specs.length; i++) {
    const nl = out.indexOf(10, at);
    if (nl < 0) break;
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(out.toString('utf8', at, nl));
    if (m === null) {
      at = nl + 1; // `<name> missing`
      continue;
    }
    const size = Number(m[2]);
    // A tree or commit prints its header and content too: skip it whole, or every later answer shifts by one.
    if (m[1] === 'blob') texts[i] = out.toString('utf8', nl + 1, nl + 1 + size);
    at = nl + 1 + size + 1;
  }
  return texts;
}

/**
 * #466 R18: whether accord/tests-baseline.txt at `to` is exactly its text at `from` followed by marked blocks (core's `appendedBlocks`), the lines
 * `accord tests baseline --from-default-branch --yes` writes. False when either text is missing or git cannot read them: the path then counts as a change.
 */
export function baselineAppendOnly(root: string, from: string, to: string): boolean {
  try {
    const texts = catBatch(root, [from + ':' + TESTS_BASELINE, to + ':' + TESTS_BASELINE], 'the tests baseline');
    return texts[1] !== undefined && appendedBlocks(texts[0], texts[1]) !== undefined;
  } catch {
    return false;
  }
}

/**
 * #522 N1: whether every single-parent commit in `from..to` that touches accord/tests-baseline.txt makes an exact marked append of it (`dropBaselineAppends`, the per-commit check the tick rule uses), so a
 * hand-added id after a marked block is not hidden by a net change that reads as one marked append. False when git cannot list the commits. A merge is not judged here: the net check covers its text.
 */
export function baselineAppendsEach(root: string, from: string, to: string): boolean {
  try {
    const raw = execFileSync(
      'git',
      ['-c', 'core.quotePath=false', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '-z', '--full-history', '--format=%x01%H%x00%P', '--raw', '--no-abbrev', '--no-renames', from + '..' + to, '--', ':(literal)' + TESTS_BASELINE],
      { cwd: root, ...GIT_QUIET, maxBuffer: 64 * 1024 * 1024 },
    );
    const commits = parseAfterRaw(raw, true);
    return !dropBaselineAppends(root, commits).some((c) => c.parents.length === 1 && c.files?.includes(TESTS_BASELINE) === true);
  } catch {
    return false;
  }
}

/**
 * #466 R18, R14: `commits` with accord/tests-baseline.txt left out of the `files` of each single-parent commit whose change of it is an exact marked append. One
 * `cat-file --batch` reads every candidate's two texts; no git process starts when no commit lists the file. A merge, a commit with no `files`, and any commit on a read error stay as they are.
 */
export function dropBaselineAppends<T extends { sha: string; parents: string[]; files?: string[] }>(root: string, commits: T[]): T[] {
  const candidates = commits.filter((c) => c.parents.length === 1 && c.files?.includes(TESTS_BASELINE) === true);
  if (candidates.length === 0) return commits;
  let texts: (string | undefined)[];
  try {
    texts = catBatch(root, candidates.flatMap((c) => [c.parents[0] + ':' + TESTS_BASELINE, c.sha + ':' + TESTS_BASELINE]), 'the tests baseline');
  } catch {
    return commits;
  }
  const exempt = new Set<string>();
  candidates.forEach((c, i) => {
    const after = texts[2 * i + 1];
    if (after !== undefined && appendedBlocks(texts[2 * i], after) !== undefined) exempt.add(c.sha);
  });
  return exempt.size === 0 ? commits : commits.map((c) => (exempt.has(c.sha) ? { ...c, files: (c.files ?? []).filter((p) => p !== TESTS_BASELINE) } : c));
}

/** The utf8 text of each existing `<ref>:<path>`, read with one `git cat-file --batch`; a missing path is left out. */
export function gitFilesAt(root: string, ref: string, paths: readonly string[], env?: NodeJS.ProcessEnv): Record<string, string> {
  if (paths.length === 0) return {};
  const texts = catBatch(root, paths.map((p) => ref + ':' + p), ref, undefined, env);
  const files: Record<string, string> = {};
  paths.forEach((path, i) => {
    const text = texts[i];
    if (text !== undefined) files[path] = text;
  });
  return files;
}

/**
 * The text of accord/config.yml at the merge base of HEAD with the default ref, which is where the gates read the base `sensitive:` list; undefined when there is no default ref, no merge base or no such file at it.
 * Callers that only use the text to widen a check (a trigger) read this as "the base lists nothing more".
 */
export function baseConfigOf(root: string): string | undefined {
  try {
    const def = defaultRefOf(root);
    return def === undefined ? undefined : gitFilesAt(root, mergeBaseOf(root, def, 'HEAD'), ['accord/config.yml'])['accord/config.yml'];
  } catch {
    return undefined;
  }
}

/** ST-LN-81: every blob of `commit` with its size, from one `git ls-tree -r -z -l`; a submodule is skipped. */
export function gitTreeAt(root: string, commit: string): { path: string; sha: string; size: number }[] {
  let out: string;
  try {
    out = execFileSync('git', ['ls-tree', '-r', '-z', '-l', commit], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
  } catch {
    throw new UsageError('git ls-tree failed reading ' + commit);
  }
  const blobs: { path: string; sha: string; size: number }[] = [];
  for (const record of out.split('\0')) {
    const m = /^\d+ blob ([0-9a-f]+) +(\d+)\t([\s\S]+)$/.exec(record);
    if (m !== null) blobs.push({ path: m[3], sha: m[1], size: Number(m[2]) });
  }
  return blobs;
}

/** Indexes of `sizes` grouped in order, each group summing to at most `limit`; a size above `limit` is a group of its own. */
export function blobBatches(sizes: readonly number[], limit: number): number[][] {
  const groups: number[][] = [];
  let current: number[] = [];
  let total = 0;
  sizes.forEach((size, i) => {
    if (size > limit) {
      if (current.length > 0) groups.push(current);
      groups.push([i]);
      current = [];
      total = 0;
      return;
    }
    if (current.length > 0 && total + size > limit) {
      groups.push(current);
      current = [];
      total = 0;
    }
    current.push(i);
    total += size;
  });
  if (current.length > 0) groups.push(current);
  return groups;
}

/** The utf8 text of each blob, in the order of `blobs`, read in `git cat-file --batch` calls of at most `limit` bytes of blobs each. */
export function readBlobs(root: string, blobs: readonly { sha: string; size: number }[], what: string, limit = 32 * 1024 * 1024): (string | undefined)[] {
  const texts: (string | undefined)[] = new Array<string | undefined>(blobs.length).fill(undefined);
  for (const group of blobBatches(blobs.map((b) => b.size), limit)) {
    const total = group.reduce((sum, i) => sum + blobs[i].size, 0) + 128 * group.length + 1024 * 1024;
    const read = catBatch(root, group.map((i) => blobs[i].sha), what, total);
    group.forEach((blobIndex, k) => {
      texts[blobIndex] = read[k];
    });
  }
  return texts;
}

/** ST-LN-81: the commit that last changed `path`, or undefined when none did or git fails. */
export function lastCommitOf(root: string, path: string): string | undefined {
  try {
    const out = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-1', '--format=%H', '--', ':(literal)' + path], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    }).trim();
    return out === '' ? undefined : out;
  } catch {
    return undefined;
  }
}

/** ST-LN-81: whether `path` has an uncommitted change: staged, unstaged or untracked. */
export function hasLocalChanges(root: string, path: string): boolean {
  try {
    const out = execFileSync('git', ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all', '--', ':(literal)' + path], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
    return out !== '';
  } catch {
    throw new UsageError('git status failed in ' + root);
  }
}

const firstLine = (text: string): string => text.trim().split('\n')[0];
const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A path as `git diff` prints it: a value wrapped in `"` has C-style escapes and three-digit octal bytes; any other is returned as is. */
export function unquoteGitPath(v: string): string {
  if (v.length < 2 || !v.startsWith('"') || !v.endsWith('"')) return v;
  const escapes: Record<string, number> = { '\\': 92, '"': 34, a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
  const bytes: number[] = [];
  const inner = v.slice(1, -1);
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    const oct = /^[0-7]{3}/.exec(inner.slice(i + 1, i + 4));
    if (ch !== '\\') bytes.push(...Buffer.from(ch + (inner.codePointAt(i)! > 0xffff ? inner[++i] : ''), 'utf8'));
    else if (oct !== null) {
      bytes.push(parseInt(oct[0], 8));
      i += 3;
    } else if (inner[i + 1] in escapes) bytes.push(escapes[inner[++i]]);
    else bytes.push(92);
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * ST-LN-62: the branch diff of one lane ticket, from its merge base with the default branch to HEAD, for the Done gate.
 * Never throws: each failure is an `{ error }` the gate turns into a finding. `-w` is never used, since it hides
 * whitespace removed inside a line; `--no-renames` makes a rename a deleted and an added path.
 */
export function gitBranchFact(
  root: string,
  id: string,
  opts: {
    rendered: readonly { path: string; text: string }[];
    scope: boolean;
    settings?: { path: string; expected: (base: string | undefined) => string | undefined };
    /** The default ref the caller just read, so it is not read again; absent means read it here. */
    known?: { defaultRef: string | undefined };
  },
): BranchFact {
  const git = (what: string, args: string[]): string => {
    try {
      return execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      });
    } catch (err) {
      if ((err as { code?: unknown }).code === 'ENOBUFS') throw new Error('the branch diff is larger than 64 MiB', { cause: err });
      const stderr = String((err as { stderr?: unknown }).stderr ?? '');
      throw new Error(`git ${what} failed reading the branch diff: ${firstLine(stderr === '' ? (err as Error).message : stderr)}`, { cause: err });
    }
  };
  const readFilesAt = (ref: string, paths: readonly string[]): Record<string, string> => {
    try {
      return gitFilesAt(root, ref, paths);
    } catch (err) {
      const rest = (err as Error).message.split('\n').slice(1).join('\n');
      throw new Error(`git cat-file failed reading the branch diff: ${firstLine(rest === '' ? (err as Error).message : rest)}`, { cause: err });
    }
  };
  try {
    const def = opts.known === undefined ? defaultRefOf(root) : opts.known.defaultRef;
    if (def === undefined) {
      return { error: 'none of origin/HEAD, origin/main, origin/master, main or master resolves, so the branch diff cannot be read; run git fetch origin' };
    }
    const base = git('merge-base', ['merge-base', def, 'HEAD']).trim();
    const raw = git('diff', ['diff', '--raw', '-z', '--no-renames', '--no-ext-diff', base, 'HEAD', '--']).split('\0');
    const changes: BranchChange[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const meta = raw[i].replace(/^:/, '').split(' ');
      const status = meta[4] ?? '';
      const kind: BranchChange['kind'] =
        status === 'A' ? 'added' : status === 'D' ? 'deleted' : status === 'M' ? (meta[0] === meta[1] ? 'modified' : 'mode') : 'type';
      changes.push({ path: raw[i + 1], kind, lines: 0, ...(plainMapMode(meta[0] ?? '') && plainMapMode(meta[1] ?? '') ? {} : { oddMode: true as const }) });
    }
    const counts = git('diff', [
      'diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '-b', '--ignore-blank-lines', '--ignore-cr-at-eol', base, 'HEAD', '--',
    ]).split('\0');
    for (const token of counts) {
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(token);
      const change = m === null ? undefined : changes.find((c) => c.path === m[3]);
      if (m === null || change === undefined) continue;
      if (m[1] === '-') change.binary = true;
      else change.lines = Math.max(Number(m[1]), Number(m[2]));
    }
    changes.sort((a, b) => byCodePoint(a.path, b.path));

    const patch = git('diff', [
      '-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-b', '--ignore-blank-lines',
      '--ignore-cr-at-eol', '--src-prefix=a/', '--dst-prefix=b/', base, 'HEAD', '--',
    ]).split('\n');
    let current: BranchChange | undefined;
    let inHunk = false;
    for (const line of patch) {
      if (line.startsWith('diff --git ')) {
        current = undefined;
        inHunk = false;
      } else if (!inHunk && line.startsWith('+++ ')) {
        const rest = line.slice(4).replace(/\t$/, '');
        const path = unquoteGitPath(rest).replace(/^b\//, '');
        if (rest === '/dev/null') continue;
        current = changes.find((c) => c.path === path);
        if (current === undefined) return { error: `git diff -U0 named ${path}, which the raw listing of the branch diff does not hold` };
      } else if (line.startsWith('@@')) {
        inHunk = true;
      } else if (inHunk && current !== undefined && line.startsWith('+') && CALL_SIGN.test(line.slice(1).replace(/\r$/, ''))) {
        (current.calls ??= []).push(line.slice(1));
      }
    }
    const pkgPaths = changes.filter((c) => c.path === 'package.json' || c.path.endsWith('/package.json'));
    const live = changes.filter((c) => c.kind !== 'deleted').map((c) => c.path);
    const rendered = opts.rendered.filter((r) => live.includes(r.path));
    const settingsPath = opts.settings !== undefined && live.includes(opts.settings.path) ? opts.settings.path : undefined;
    const retired = changes.filter((c) => c.kind === 'deleted' && RETIRED_FILES.includes(c.path)).map((c) => c.path);
    const scopeFile = 'accord/tickets/' + id + '.md';
    const firstOf = (): string | undefined =>
      git('log -G ac_hash', [
        '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--reverse', '--format=%H', '-G', '^ac_hash:', 'HEAD', '--', ':(literal)' + scopeFile,
      ])
        .split('\n')
        .find((l) => l.trim() !== '')
        ?.trim();

    // ST-LN-63: the scope's commit and every blob read below come from one log and one cat-file. When either fails, the commit
    // stays unread or the cache stays empty, so each read below runs on its own as before and reports its own error.
    const cache = new Map<string, string | null>();
    let first: { value: string | undefined } | undefined;
    try {
      if (opts.scope) first = { value: firstOf() };
      const specs = new Map<string, [string, string]>();
      const want = (ref: string, path: string) => specs.set(ref + '\0' + path, [ref, path]);
      for (const c of pkgPaths) {
        if (c.kind !== 'added') want(base, c.path);
        if (c.kind !== 'deleted') want('HEAD', c.path);
      }
      if (first?.value !== undefined && isSha(first.value)) want(first.value, scopeFile);
      for (const r of rendered) want('HEAD', r.path);
      if (settingsPath !== undefined) {
        want('HEAD', settingsPath);
        want(base, settingsPath);
      }
      for (const p of retired) want(base, p);
      want(base, 'accord/config.yml');
      const keys = [...specs.keys()];
      const texts = catBatch(root, keys.map((k) => (specs.get(k) as [string, string]).join(':')), 'the branch diff');
      keys.forEach((k, i) => cache.set(k, texts[i] ?? null));
    } catch {
      cache.clear();
    }
    const filesAt = (ref: string, paths: readonly string[]): Record<string, string> => {
      if (!paths.every((p) => cache.has(ref + '\0' + p))) return readFilesAt(ref, paths);
      const files: Record<string, string> = {};
      for (const p of paths) {
        const text = cache.get(ref + '\0' + p);
        if (text !== null && text !== undefined) files[p] = text;
      }
      return files;
    };

    const pkgBase = filesAt(base, pkgPaths.filter((c) => c.kind !== 'added').map((c) => c.path));
    const pkgHead = filesAt('HEAD', pkgPaths.filter((c) => c.kind !== 'deleted').map((c) => c.path));
    for (const c of pkgPaths) {
      c.pkg = { ...(pkgBase[c.path] === undefined ? {} : { base: pkgBase[c.path] }), ...(pkgHead[c.path] === undefined ? {} : { head: pkgHead[c.path] }) };
    }

    let scope: { commit: string; paths: string[] } | undefined;
    if (opts.scope) {
      const found = first === undefined ? firstOf() : first.value;
      if (found !== undefined && isSha(found)) {
        const text = filesAt(found, [scopeFile])[scopeFile];
        scope = { commit: found, paths: text === undefined ? [] : (scopeLines(text) ?? []) };
      }
    }

    const head = filesAt('HEAD', [...rendered.map((r) => r.path), ...(settingsPath === undefined ? [] : [settingsPath])]);
    const synced = rendered.filter((r) => head[r.path] !== undefined && normaliseText(head[r.path]) === r.text).map((r) => r.path);
    if (opts.settings !== undefined && settingsPath !== undefined && head[settingsPath] !== undefined) {
      const want = opts.settings.expected(filesAt(base, [settingsPath])[settingsPath]);
      if (want !== undefined && normaliseText(head[settingsPath]) === normaliseText(want)) synced.push(settingsPath);
    }
    // ST-LN-80: a retired file that `skills sync` or `accord upgrade` removed is exempt as a synced copy is; a copy someone
    // edited is not, so deleting it stays a change the scope gates see.
    const gone = filesAt(base, retired);
    for (const p of retired) if (gone[p] !== undefined && isIntactRender(gone[p])) synced.push(p);
    synced.sort(byCodePoint);

    const baseConfig = filesAt(base, ['accord/config.yml'])['accord/config.yml'];
    return { base, changes, synced, ...(baseConfig === undefined ? {} : { baseConfig }), ...(scope === undefined ? {} : { scope }) };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

/** A SnapshotInput of `ref`'s config and tickets, read from the git tree with no checkout; `keep` leaves a ticket path out before any file is read, so a name the caller refuses is never handed to git. */
export function loadRefInput(root: string, ref: string, keep?: (path: string) => boolean): SnapshotInput {
  let listed: string;
  try {
    listed = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', ref, '--', 'accord/config.yml', 'accord/tickets'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    throw new UsageError('git ls-tree failed reading ' + ref);
  }
  const kept = listed.split('\0').filter((p) => (p === 'accord/config.yml' || /^accord\/tickets\/[^/]+\.md$/.test(p)) && (keep === undefined || keep(p)));
  const files = gitFilesAt(root, ref, kept);
  // ST-LN-13: lint reads the text of each research record a ticket lists, so they are read from the same ref.
  const records = researchListed(files, kept);
  if (records.length === 0) return { files, tree: kept };
  const texts = gitFilesAt(root, ref, records);
  return { files: { ...files, ...texts }, tree: [...kept, ...Object.keys(texts)] };
}

/** ST-LN-13: the unique research paths the tickets of `files` list, in code-point order. */
function researchListed(files: Record<string, string>, tree: string[]): string[] {
  const { tickets } = loadSnapshot({ files, tree });
  const listed = new Set<string>();
  for (const t of Object.values(tickets)) for (const p of t.frontmatter?.research ?? []) if (isResearchPath(p)) listed.add(p);
  return [...listed].sort(byCodePoint);
}

/** The ids of `ids` whose ticket file on `ref` has status dropped. */
export function droppedOn(root: string, ref: string, ids: readonly string[]): Set<string> {
  const files = gitFilesAt(root, ref, ids.map((i) => 'accord/tickets/' + i + '.md'));
  const { tickets } = loadSnapshot({ files, tree: [] });
  return new Set(ids.filter((id) => Object.hasOwn(tickets, id) && tickets[id]?.frontmatter?.status === 'dropped'));
}

/**
 * ST-LN-25: a snapshot of `ref`'s config and the records of `ids`, read from the git tree with no checkout. ST-LN-94 CR-01: a lane R ticket's
 * listed research records are read from `ref` too, with its research fact at `ref`, so a merged R ticket reads done there.
 */
export function snapshotAt(root: string, ref: string, ids: readonly string[], memo?: Map<string, unknown>, frontmatterOnly?: readonly string[]): RepoSnapshot {
  // Phase 08.9.2 D-08: the command's parse memo, when its caller has one, so the ref's records that equal the view's are parsed once; `frontmatterOnly` is the status and dashboard load path's, the same as the view's.
  const options = { ...(memo === undefined ? {} : { memo }), ...(frontmatterOnly === undefined ? {} : { frontmatterOnly }) };
  // the business rules ride in the same batch: the after-merge check of a done ticket compares its recorded rules with the text the ref holds; the glossary and the conventions ride with them for the size cap
  const paths = ['accord/config.yml', BUSINESS_RULES_FILE, GLOSSARY_FILE, CONVENTIONS_FILE, ...ids.flatMap((i) => ['accord/tickets/' + i + '.md', 'accord/tickets/' + i + '/plan.md', 'accord/tickets/' + i + '/ledger.md', 'accord/tickets/' + i + '/review.md'])];
  const files = gitFilesAt(root, ref, paths);
  const first = loadSnapshot({ files, tree: [] }, options);
  const records = [...new Set(Object.values(first.tickets).filter((t) => t.frontmatter?.lane === 'R').flatMap((t) => (t.frontmatter?.research ?? []).filter(isResearchRecord)))];
  if (records.length === 0) return first;
  const researchFacts = researchFactsFor(root, first.tickets, { ref, rev: ref, ...(first.config === undefined ? {} : { config: first.config }) });
  return loadSnapshot({ files: { ...files, ...gitFilesAt(root, ref, records) }, tree: [], ...(researchFacts === undefined ? {} : { researchFacts }) }, options);
}

/** CR-01: the default ref, read only when some lane R ticket lists research (the one git spawn a repository without one never pays). */
function researchRef(root: string, tickets: RepoSnapshot['tickets']): string | undefined {
  return Object.values(tickets).some((t) => t.frontmatter?.lane === 'R' && (t.frontmatter.research ?? []).length > 0) ? defaultRefOf(root) : undefined;
}

/** BUG-LN-13 D-01: origin's default ref (gitDefaultRef); in a clone with no `origin` remote, the first of refs/heads/main and refs/heads/master that resolves; else undefined. Never fetches. */
export function doneRef(root: string, known?: DefaultRefs): string | undefined {
  // ST-LN-63: `known` is the one for-each-ref of the same command (`origin` is gitDefaultRef's answer, `local` the first resolving local main or master); without it the refs are read here.
  const found = known === undefined ? gitDefaultRef(root) : known.origin;
  if (found !== undefined) return found;
  try {
    execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, ...GIT_QUIET });
    return undefined; // an origin exists whose default branch this clone has not fetched
  } catch {
    // no origin remote
  }
  if (known !== undefined) return known.local;
  return ['refs/heads/main', 'refs/heads/master'].find((ref) => {
    try {
      execFileSync('git', ['rev-parse', '--verify', '-q', ref], { cwd: root, ...GIT_QUIET });
      return true;
    } catch {
      return false;
    }
  });
}

/** BUG-LN-13: `snapshot` with `defaultRef` read by snapshotAt at doneRef, over the view's ticket ids and every depends_on entry; `snapshot` itself when no default ref resolves. */
export function withDefaultRef(root: string, snapshot: RepoSnapshot, known?: DefaultRefs, memo?: Map<string, unknown>, frontmatterOnly?: readonly string[], listedIds?: readonly string[]): RepoSnapshot {
  const ref = doneRef(root, known);
  if (ref === undefined) return snapshot;
  // Phase 08.9.2 Ruling-narrow: a narrow load holds a few tickets; `listedIds` are all the ids of accord/tickets/, so the default branch's copies are read in one batch as the full load reads them.
  const ids = new Set(listedIds ?? Object.keys(snapshot.tickets));
  for (const t of Object.values(snapshot.tickets)) for (const dep of t.frontmatter?.depends_on ?? []) ids.add(dep);
  return { ...snapshot, defaultRef: { ref, snapshot: snapshotAt(root, ref, [...ids], memo, frontmatterOnly) } };
}

/** The ticket id shape every id of accord/tickets/ has: core's one id shape (Phase 08.8 D-17 IN-04). */
const QUEUED_ID = SAFE_ID;

/** ST-LN-16: every remote-tracking ref with its sha, one line each; a change between two reads means a fetch moved something. undefined when git could not say. */
export function remoteRefs(root: string): string | undefined {
  try {
    return execFileSync('git', ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

/** Where the draft scans look besides `backlog/*`: the claim templates in force (each `{type}` already written out) and the config, whose subject templates tell a draft's tip. */
export interface SideScan {
  templates: readonly string[];
  config?: AccordConfig;
}

/** The refs a draft can sit on under a claim template, local and origin's; the built-in `t/{id}` is never one, so a repository with no `branch:` lists exactly what it did. */
export const sidePatterns = (side: SideScan | undefined): string[] =>
  (side?.templates ?? []).filter((t) => t !== DEFAULT_BRANCH_TEMPLATE && t.split('{id}').length === 2).flatMap((t) => ['refs/heads/' + branchGlob(t), 'refs/remotes/origin/' + branchGlob(t)]);

/** Every id a branch `name` can carry under the claim templates of `side`. */
const sideIdsOf = (name: string, side: SideScan | undefined): string[] => (side?.templates ?? []).flatMap((t) => branchIdCandidates(name, t));

/**
 * The branches whose ticket file a draft scan reads, name to tip: the `backlog/*` ones and the ones under a claim template (`side`) that are a queued draft. The local one wins over origin's copy
 * of a name. A branch under a claim template is a draft when its tip or any commit it adds over `ref` is the queue subject of an id its name carries, so a follow-up commit on the draft
 * does not turn it into a claim.
 */
function queuedTips(root: string, ref: string, side: SideScan | undefined, run: (args: string[]) => string): Map<string, string> {
  const rows: { where: string; name: string; sha: string; subject: string }[] = [];
  for (const row of run(['for-each-ref', '--no-merged', ref, '--format=%(refname)%00%(objectname)%00%(contents:subject)', 'refs/heads/backlog', 'refs/remotes/origin/backlog', ...sidePatterns(side)]).split('\n')) {
    const [refName, sha, subject] = row.split('\0');
    const m = /^refs\/(heads|remotes\/origin)\/(.+)$/.exec(refName ?? '');
    if (m === null || sha === undefined || sha === '') continue;
    rows.push({ where: m[1], name: m[2], sha, subject: subject ?? '' });
  }
  const ids = (name: string): string[] => sideIdsOf(name, side);
  const named = rows.filter((r) => !r.name.startsWith('backlog/') && !ids(r.name).some((id) => isSideBranchTip(r.subject, id, side?.config, 'queue')));
  const added = named.length === 0 ? new Map<string, string[]>() : addedSubjects(root, ref, named.map((r) => r.sha));
  const tips = new Map<string, string>();
  for (const r of rows) {
    if (named.includes(r) && !ids(r.name).some((id) => (added.get(r.sha) ?? []).some((s) => isSideBranchTip(s, id, side?.config, 'queue')))) continue;
    if (r.where === 'heads' && tips.has(r.name)) continue;
    tips.set(r.name, r.sha);
  }
  return tips;
}

/**
 * ST-LN-16 D-19: the ticket files that `backlog/*` branches add over `ref`, the default ref, whose ids `known` does not hold and the tree of `ref` does not either, each read
 * from the tip of the branch that adds it. The branches are the local ones and origin's that `ref` does not already hold; origin's copy of a name wins over the local one, and the
 * branches go in code-point order, so the first of two that queue one id is the answer. With `side`, a branch the team's claim template names is read the same way when its tip commit is the queue
 * subject of an id its name carries. A failed git call gives no drafts: they are a side view that never stops a command.
 */
export function gitQueued(root: string, ref: string, known: (id: string) => boolean, side?: SideScan): Record<string, { branch: string; text: string }> {
  // a partial clone never fetches a blob here: the one fetch of the dashboard is its only network read
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
  const run = (args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env });
  const found: Record<string, { branch: string; text: string }> = {};
  try {
    const tips = queuedTips(root, ref, side, run);
    if (tips.size === 0) return found;
    const onDefault = new Set<string>();
    for (const f of run(['ls-tree', '-z', '--name-only', ref, '--', 'accord/tickets/']).split('\0')) {
      const id = /^accord\/tickets\/([^/]+)\.md$/.exec(f)?.[1];
      if (id !== undefined) onDefault.add(id);
    }
    for (const [name, sha] of [...tips].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
      const added = run(['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', `${ref}...${sha}`, '--', 'accord/tickets/']).split('\0');
      const paths = added.flatMap((p) => {
        const id = /^accord\/tickets\/([^/]+)\.md$/.exec(p)?.[1];
        return id !== undefined && QUEUED_ID.test(id) && !known(id) && !onDefault.has(id) && !Object.hasOwn(found, id) ? [{ id, path: p }] : [];
      });
      const texts = gitFilesAt(root, sha, paths.map((p) => p.path), env);
      for (const { id, path } of paths) if (Object.hasOwn(texts, path)) found[id] = { branch: name, text: texts[path] };
    }
  } catch {
    return {};
  }
  return found;
}

/**
 * Phase 08.9 D-02, D-03, D-04: `gitQueued`'s answer for any number of backlog branches from a fixed number of git processes (`for-each-ref`, `ls-tree`, one `rev-list`, one `diff-tree`, one `cat-file --batch`);
 * `gitQueued` stays as it is, the oracle: queued-batch.test.ts requires the same entries in the same order on ten fixtures. The Rulings that make it equal:
 * - merge bases from the branch graph: `git diff <ref>...<tip>` diffs the tip against the merge base of `ref` and the tip. One `rev-list --parents --stdin` fed every tip and `^<ref>` lists every commit a tip reaches
 *   and `ref` does not; the parents of those commits that are not listed are on `ref` (the boundary). Every common ancestor of a tip and `ref` lies at or below a boundary commit the tip reaches, so the merge bases are the
 *   boundary commits no other one of that tip descends from; a tip that reaches exactly one has it as its only merge base.
 * - a tip with two or more boundary commits: which descends from another is read from one `git rev-list --parents <ref>`, started only when such a tip exists; a tip left with one merge base joins the batch.
 * - a tip with two or more merge bases (a criss-cross), or none, is read by `gitQueued`'s own per-tip `git diff`: with several merge bases git picks one by its internal order and warns, which no batched read reproduces, and with none it fails as today.
 * - every branch-and-path pair that passes the static filters is read in one `cat-file --batch`; walking the branches in code-point order and each branch's paths in diff order, an id takes the first text that exists, as `gitQueued`'s per-tip filter gives.
 * Any failure of a shared step returns `gitQueued`'s own answer, and so does a tip that is no object name (T-08.9-21). Every value lives in this call's locals (D-04).
 */
export function gitQueuedBatched(root: string, ref: string, known: (id: string) => boolean, side?: SideScan): Record<string, { branch: string; text: string }> {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
  const run = (args: string[], input?: string): string =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env, ...(input === undefined ? {} : { input }) });
  const found: Record<string, { branch: string; text: string }> = {};
  try {
    const tips = queuedTips(root, ref, side, run);
    if (tips.size === 0) return found;
    if ([...tips.values()].some((sha) => !FULL_SHA.test(sha))) return gitQueued(root, ref, known, side);
    const onDefault = new Set<string>();
    for (const f of run(['ls-tree', '-z', '--name-only', ref, '--', 'accord/tickets/']).split('\0')) {
      const id = /^accord\/tickets\/([^/]+)\.md$/.exec(f)?.[1];
      if (id !== undefined) onDefault.add(id);
    }
    const names = [...tips].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    // the commits the tips reach and ref does not, with their parents
    const listed = new Map<string, string[]>();
    for (const line of run(['rev-list', '--parents', '--stdin'], [...new Set(tips.values())].map((sha) => sha + '\n').join('') + '^' + ref + '\n').split('\n')) {
      const [sha, ...parents] = line.trim().split(' ');
      if (sha !== '') listed.set(sha, parents);
    }
    // per tip: the boundary commits it reaches (on ref, a parent of a listed commit); undefined for a tip rev-list did not list
    const boundaryOf = (tip: string): string[] | undefined => {
      if (!listed.has(tip)) return undefined;
      const seen = new Set<string>();
      const boundary = new Set<string>();
      for (let todo = [tip]; todo.length > 0; ) {
        const commit = todo.pop() as string;
        if (seen.has(commit)) continue;
        seen.add(commit);
        for (const parent of listed.get(commit) ?? []) {
          if (listed.has(parent)) todo.push(parent);
          else boundary.add(parent);
        }
      }
      return [...boundary];
    };
    const boundaries = new Map<string, string[] | undefined>();
    for (const [, sha] of names) if (!boundaries.has(sha)) boundaries.set(sha, boundaryOf(sha));
    // the history of ref, read once and only when a tip has two or more boundary commits
    let history: Map<string, string[]> | undefined;
    const independent = (boundary: string[]): string[] => {
      if (history === undefined) {
        history = new Map();
        for (const line of run(['rev-list', '--parents', ref]).split('\n')) {
          const [sha, ...parents] = line.trim().split(' ');
          if (sha !== '') history.set(sha, parents);
        }
      }
      const graph = history;
      const reached = new Set<string>();
      for (let todo = boundary.flatMap((b) => graph.get(b) ?? []); todo.length > 0; ) {
        const commit = todo.pop() as string;
        if (reached.has(commit)) continue;
        reached.add(commit);
        todo.push(...(graph.get(commit) ?? []));
      }
      return boundary.filter((b) => !reached.has(b));
    };
    const bases = new Map<string, string>();
    for (const [sha, boundary] of boundaries) {
      if (boundary === undefined || boundary.length === 0) continue;
      const roots = boundary.length === 1 ? boundary : independent(boundary);
      if (roots.length === 1) bases.set(sha, roots[0]);
    }
    // the files each branch adds over its merge base, in diff order
    const added = new Map<string, string[]>();
    const batch = names.filter(([, sha]) => bases.has(sha));
    if (batch.length > 0) {
      const sections: string[][] = [];
      for (const token of run(['diff-tree', '--stdin', '-r', '-z', '--name-only', '--no-renames', '--diff-filter=A', '--always', '--', 'accord/tickets/'], batch.map(([, sha]) => sha + ' ' + bases.get(sha) + '\n').join('')).split('\0')) {
        if (FULL_SHA.test(token)) sections.push([token]);
        else if (token !== '' && sections.length > 0) sections[sections.length - 1].push(token);
      }
      if (sections.length !== batch.length) throw new Error('diff-tree answered ' + sections.length + ' of ' + batch.length + ' tips');
      batch.forEach(([name, sha], i) => {
        if (sections[i][0] !== sha) throw new Error('diff-tree answered another tip');
        added.set(name, sections[i].slice(1));
      });
    }
    for (const [name, sha] of names) {
      if (!added.has(name)) added.set(name, run(['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', ref + '...' + sha, '--', 'accord/tickets/']).split('\0'));
    }
    const candidates: { name: string; sha: string; id: string; path: string }[] = [];
    for (const [name, sha] of names) {
      for (const path of added.get(name) ?? []) {
        const id = /^accord\/tickets\/([^/]+)\.md$/.exec(path)?.[1];
        if (id !== undefined && QUEUED_ID.test(id) && !known(id) && !onDefault.has(id)) candidates.push({ name, sha, id, path });
      }
    }
    const texts = candidates.length === 0 ? [] : catBatch(root, candidates.map((c) => c.sha + ':' + c.path), 'the backlog branches', undefined, env);
    candidates.forEach((c, i) => {
      const text = texts[i];
      if (text !== undefined && !Object.hasOwn(found, c.id)) found[c.id] = { branch: c.name, text };
    });
  } catch {
    return gitQueued(root, ref, known, side);
  }
  return found;
}

/**
 * ST-LN-16 D-19: `snapshot` with the drafts `gitQueuedBatched` finds (what `gitQueued` finds, Phase 08.9 D-02) added as tickets of their own, and `queued` naming the branch of each. They are read with the default ref's config,
 * and only their own loader findings are kept, so a queued draft that fails the schema counts as any other ticket does. The snapshot itself when there is none.
 */
export function withQueued(root: string, snapshot: RepoSnapshot): RepoSnapshot {
  const ref = snapshot.defaultRef?.ref ?? doneRef(root);
  if (ref === undefined) return snapshot;
  const found = gitQueuedBatched(root, ref, (id) => Object.hasOwn(snapshot.tickets, id), { templates: snapshot.branchTemplates ?? [DEFAULT_BRANCH_TEMPLATE], config: snapshot.config });
  const ids = Object.keys(found);
  if (ids.length === 0) return snapshot;
  const files = { ...gitFilesAt(root, ref, ['accord/config.yml']), ...Object.fromEntries(ids.map((id) => ['accord/tickets/' + id + '.md', found[id].text])) };
  const read = loadSnapshot({ files, tree: [] });
  const mine = new Set(ids.map((id) => 'accord/tickets/' + id + '.md'));
  return {
    ...snapshot,
    // D-26: a copy keeps the null prototype, so a lookup of `constructor` or `__proto__` finds no ticket.
    tickets: Object.assign(Object.create(null) as typeof snapshot.tickets, snapshot.tickets, Object.fromEntries(ids.filter((id) => Object.hasOwn(read.tickets, id)).map((id) => [id, read.tickets[id]]))),
    errors: [...snapshot.errors, ...read.errors.filter((e) => mine.has(e.file))],
    queued: Object.fromEntries(ids.map((id) => [id, { branch: found[id].branch }])),
  };
}

/**
 * ST-LN-8 D-02: the first-parent commits of HEAD that are neither on the default ref nor reachable from `since`.
 * A `since` that does not resolve is left out, so the range falls back to the default ref alone.
 */
export function gitBranchCommits(root: string, since?: string): { sha: string; message: string; merge?: boolean }[] {
  const ref = gitDefaultRef(root);
  if (ref === undefined) {
    // Phase 8.1 D-07: commits.message reads the same range as commits.trailers, so either key can be the one that needs the default ref
    throw new UsageError('commits.trailers is forbid or commits.message is set in accord/config.yml, but none of origin/HEAD, origin/main and origin/master exists here; run `git fetch origin`');
  }
  const stop = ['^' + ref];
  if (since !== undefined && isSha(since)) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '-q', since + '^{commit}'], { cwd: root, stdio: 'ignore' });
      stop.push('^' + since);
    } catch {
      // unresolved: default ref alone
    }
  }
  return logCommits(root, ['--first-parent', 'HEAD', ...stop]);
}

/** The commits `git log` prints for `args`, newest first, each with its full message; `merge` is true for a commit with two or more parents (Phase 8.1 D-06: a merge commit is outside the commit rule). */
function logCommits(root: string, args: string[]): { sha: string; message: string; merge?: boolean }[] {
  let raw: string;
  try {
    raw = execFileSync('git', ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--format=%H%x00%P%x00%B%x01', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
    throw new UsageError('git log failed reading the commits of this branch' + (stderr === '' ? '' : '\n' + stderr));
  }
  return raw
    .split('\x01')
    .map((r) => r.replace(/^\n+/, ''))
    .map((r) => {
      const first = r.indexOf('\0');
      const second = first < 0 ? -1 : r.indexOf('\0', first + 1);
      return second < 0 ? undefined : { sha: r.slice(0, first), message: r.slice(second + 1), merge: r.slice(first + 1, second).trim().split(/\s+/).filter((p) => p !== '').length >= 2 };
    })
    .filter((c): c is { sha: string; message: string; merge: boolean } => c !== undefined);
}

/**
 * BUG-LN-11: the commits `git push` would send for `branch`: those neither on origin's branch as this clone last saw it nor on the default ref.
 * With neither ref to stop at, the range would be the whole history, so it throws instead.
 */
export function gitUnpushedCommits(root: string, branch: string): { sha: string; message: string }[] {
  const resolves = (ref: string): boolean => {
    try {
      execFileSync('git', ['rev-parse', '--verify', '-q', ref], { cwd: root, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  const stop = ['refs/remotes/origin/' + branch, gitDefaultRef(root)].filter((r): r is string => r !== undefined && resolves(r)).map((r) => '^' + r);
  if (stop.length === 0) {
    throw new UsageError(`commits.trailers is forbid in accord/config.yml, but none of origin/${branch}, origin/HEAD, origin/main and origin/master exists here; run \`git fetch origin\``);
  }
  return logCommits(root, ['refs/heads/' + branch, ...stop]);
}

/**
 * IDS-1 D-17/D-18: `people` from accord/config.yml on every local and fetched branch, read without the network.
 * `defaultRef` is origin/HEAD's target, else origin/main or origin/master, whichever exists.
 */
export function gitPeopleOnRefs(root: string): { byRef: Record<string, Record<string, string>>; defaultRef?: string } {
  const opts = { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } };
  const fail = (what: string, err: unknown): never => {
    const stderr = String((err as { stderr?: string }).stderr ?? '').trim();
    throw new UsageError('git failed ' + what + (stderr === '' ? '' : '\n' + stderr));
  };
  let refs: string[] = [];
  try {
    refs = execFileSync('git', ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], { ...opts, encoding: 'utf8' })
      .split('\n')
      .filter((r) => r !== '' && !r.endsWith('/HEAD') && !r.startsWith(PROGRESS_PREFIX)); // B-WR-08: a progress copy is no branch and holds no people
  } catch (err) {
    fail('listing refs to read people', err);
  }
  const byRef: Record<string, Record<string, string>> = {};
  if (refs.length === 0) return { byRef };
  let out: Buffer;
  try {
    out = catFileBatch(root, refs.map((r) => r + ':accord/config.yml'), { env: opts.env });
  } catch (err) {
    return fail('reading accord/config.yml on every ref', err);
  }
  let at = 0;
  for (const ref of refs) {
    const nl = out.indexOf(10, at);
    if (nl < 0) break;
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(out.toString('utf8', at, nl));
    if (m === null) {
      at = nl + 1; // `<name> missing`
      continue;
    }
    const size = Number(m[2]);
    // A tree or commit prints its header and content too: skip it whole, or every later answer shifts by one.
    const people = m[1] === 'blob' ? peopleOf(out.toString('utf8', nl + 1, nl + 1 + size)) : undefined;
    if (people !== undefined) byRef[ref] = people;
    at = nl + 1 + size + 1;
  }
  const found = gitDefaultRef(root);
  const defaultRef = found !== undefined && refs.includes(found) ? found : undefined;
  return defaultRef === undefined ? { byRef } : { byRef, defaultRef };
}
