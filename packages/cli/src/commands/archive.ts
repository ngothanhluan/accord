// `accord archive`: move every finished ticket of origin's default branch, with its folder, into accord/archive/ on a branch of its own and push it, with no checkout touched.
// The commit is built in a temporary index from the default branch's tree: each moved path is removed and added again under its archive name with the same blob and mode, so
// no file is read as text, nothing is re-hashed and the change is renames only. The skill opens the pull request; nothing here runs on its own.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SUBJECTS, finishedWhy, lintSnapshot, loadSnapshot, prTitleProblem, renderSubject, SAFE_ID, selectArchive } from '@accord-dev/accord-core';
import type { ArchiveHeld } from '@accord-dev/accord-core';
import { defaultTicketsWithRecords } from '../load/archive-facts.js';
import { gitDefaultRef, loadRefInput, UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { NOTHING } from './branch-write.js';
import { initialsOfWriter } from './product-write.js';
import { existingBranchRefusal, utcDate } from './queue.js';
import { git, gitNoPrompt, gitOk } from './worktree.js';

const TICKETS = 'accord/tickets/';
const ARCHIVE = 'accord/archive/';
const firstLine = (err: unknown): string => String((err as { stderr?: string }).stderr ?? err).trim().split('\n')[0];

/** A name from the default branch on one line with no control or invisible character and no backslash, so it cannot rewrite the terminal or look like a Windows path. */
const plain = (text: string): string => shown(text.replace(/\\/g, '/'));

/** git's bytes out, or a refusal that names the command (never an id: the ids travel on stdin) and says nothing was created. */
function gitRaw(root: string, args: string[], extra: { env?: NodeJS.ProcessEnv; input?: Buffer } = {}): Buffer {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...extra });
  } catch (err) {
    throw new UsageError('git ' + args.join(' ') + ' failed\n' + String((err as { stderr?: Buffer | string }).stderr ?? '').trim() + NOTHING);
  }
}

interface Entry {
  mode: string;
  sha: string;
  /** The path as latin1 text, so any byte of a file name survives the round trip through git's NUL-separated output and back into the index lines. */
  path: string;
}

/** Every blob of `commit` under `prefix`, from one `ls-tree -r -z`; a name is never put on a command line. */
function entriesUnder(root: string, commit: string, prefix: string): Entry[] {
  const out = gitRaw(root, ['ls-tree', '-r', '-z', commit, '--', prefix.replace(/\/$/, '')]).toString('latin1');
  const entries: Entry[] = [];
  for (const record of out.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0) continue;
    const [mode, , sha] = record.slice(0, tab).split(' ');
    entries.push({ mode, sha, path: record.slice(tab + 1) });
  }
  return entries;
}

/** The id a path under accord/tickets/ belongs to: the file name of `<id>.md`, or the folder `<id>/` that holds the path. */
function ticketOf(path: string): string | undefined {
  if (!path.startsWith(TICKETS)) return undefined;
  const parts = path.slice(TICKETS.length).split('/');
  if (parts.length === 1) return parts[0].endsWith('.md') ? parts[0].slice(0, -3) : undefined;
  return parts[0];
}

/**
 * One commit over `parentSha` that renames every ticket file `accord/tickets/<id>.md` and every path under `accord/tickets/<id>/` of `ids` to `accord/archive/<id>...`, and returns its
 * sha. Every blob and mode is read from `parentSha`, never from another commit, so a caller that edited a ticket in an earlier commit moves that edit and no other. An id that fails
 * SAFE_ID, and a destination that already exists in `parentSha`, are refused before anything is written.
 */
export function archiveCommit(root: string, parentSha: string, ids: readonly string[], subject: string): string {
  if (!/^[0-9a-f]{40,64}$/.test(parentSha)) throw new UsageError('not a commit hash: ' + plain(parentSha) + NOTHING);
  for (const id of ids) if (!SAFE_ID.test(id)) throw new UsageError('not a safe ticket id: ' + plain(id) + NOTHING);
  const wanted = new Set(ids);
  const moves = entriesUnder(root, parentSha, TICKETS).filter((e) => {
    const id = ticketOf(e.path);
    return id !== undefined && wanted.has(id);
  });
  const there = new Set(entriesUnder(root, parentSha, ARCHIVE).map((e) => e.path));
  for (const e of moves) {
    const to = ARCHIVE + e.path.slice(TICKETS.length);
    if (there.has(to)) throw new UsageError(`${plain(Buffer.from(to, 'latin1').toString('utf8'))} already exists - the archive is never overwritten${NOTHING}`);
  }
  const folder = mkdtempSync(join(tmpdir(), 'accord-archive-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
    gitRaw(root, ['read-tree', parentSha], { env });
    // one line per entry for `update-index -z --index-info`: mode 0 and the null hash remove a path, any other mode and hash add it
    const lines = moves.flatMap((e) => [`0 ${'0'.repeat(e.sha.length)}\t${e.path}\0`, `${e.mode} ${e.sha}\t${ARCHIVE}${e.path.slice(TICKETS.length)}\0`]);
    gitRaw(root, ['update-index', '-z', '--index-info'], { env, input: Buffer.from(lines.join(''), 'latin1') });
    const tree = gitRaw(root, ['write-tree'], { env }).toString('utf8').trim();
    return gitRaw(root, ['commit-tree', tree, '-p', parentSha], { input: Buffer.from(subject + '\n', 'utf8') }).toString('utf8').trim();
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const UNSAFE = 'not a safe ticket id; rename the file to a ticket id';

/** The CI check lists a ticket folder through git's quoted output, which writes these characters as an escape, so a folder file named with one never matches its archived copy. */
const oddName = (name: string): boolean => [...name].some((ch) => ch === '"' || ch === '\\' || ch < ' ' || ch === '\x7f');

/**
 * The tickets of `ref` whose folder holds a file named with a quote, a backslash or a control character, each with the line that says why the ticket is held: the pull request check reads
 * such a name as another path and would refuse the move for good, so the ticket stays until the file is renamed. A caller passes this to `selectArchive` as its `stay` map.
 */
export function oddFolderNames(root: string, ref: string): Map<string, string> {
  const held = new Map<string, string>();
  for (const e of entriesUnder(root, ref, TICKETS)) {
    const id = ticketOf(e.path);
    const inFolder = e.path.slice(TICKETS.length).includes('/');
    if (id === undefined || !inFolder || !oddName(e.path.slice(TICKETS.length))) continue;
    held.set(id, `a file name under ${TICKETS}${id}/ holds a quote, a backslash or a control character, which the CI check reads as another path; rename the file`);
  }
  return held;
}

/** The archived ticket names of `ref` as accord/archive/<id>.md, so a live ticket that depends on an earlier archived ticket still reads a known one. */
function archivedNames(root: string, ref: string): string[] {
  return entriesUnder(root, ref, ARCHIVE)
    .map((e) => Buffer.from(e.path, 'latin1').toString('utf8'))
    .filter((path) => /^[^/]+\.md$/.test(path.slice(ARCHIVE.length)));
}

export interface ArchiveOptions {
  dryRun?: boolean;
  /** `--finished <id>`: say whether that ticket is finished at `base`, and do nothing else. */
  finished?: string;
  base?: string;
}

/**
 * `accord archive --finished=<id> --base <rev>`: whether ticket `id` was finished at `rev`, by the rule that picks the tickets to archive. It reads and writes nothing else, and no remote. The pull request check asks
 * it before it lets a protected ticket leave accord/tickets/, so an approved ticket that was never finished cannot be moved out of the gate. Exit 0 finished, 1 not, 2 an id or revision it cannot read.
 */
function archiveFinished(ctx: CommandContext, id: string, base: string | undefined): number {
  if (!SAFE_ID.test(id)) throw new UsageError('not a safe ticket id: ' + plain(id));
  if (base === undefined) throw new UsageError('--finished needs --base <revision>: the revision the ticket is judged at');
  if (base === '' || base.startsWith('-')) throw new UsageError('not a revision: ' + plain(base));
  let sha: string;
  try {
    sha = git(ctx.root, ['rev-parse', '--verify', '--quiet', base + '^{commit}']).trim();
  } catch {
    throw new UsageError('not a revision git can read: ' + plain(base));
  }
  const why = finishedWhy(defaultTicketsWithRecords(ctx.root, sha), id);
  if (why === undefined) {
    ctx.stdout.write(`not finished: ${id}\n`);
    return 1;
  }
  ctx.stdout.write(`finished: ${id} (${why})\n`);
  return 0;
}

export function archive(ctx: CommandContext, opts: ArchiveOptions = {}): number {
  if (opts.finished !== undefined) return archiveFinished(ctx, opts.finished, opts.base);
  const root = ctx.root;
  const { initials } = initialsOfWriter(root, ctx.snapshot.config?.people);
  const branch = `archive/${utcDate().replaceAll('-', '')}${initials === undefined ? '' : '-' + initials}`;
  // the skill passes this title to a quoted `gh pr create --title`, so it is judged as `accord pr` judges a title, before anything is fetched or written
  const subject = renderSubject(ctx.snapshot.config, 'archive', branch);
  const unfit = prTitleProblem(subject);
  if (unfit !== undefined) {
    throw new UsageError(
      `${unfit.split(' - fix:')[0]} (commits.subjects.archive renders ${shown(subject)}) - fix: change commits.subjects.archive in accord/config.yml to a template without it (accord config set commits.subjects.archive '${DEFAULT_SUBJECTS.archive}')${NOTHING}`,
    );
  }
  if (!gitOk(root, ['remote', 'get-url', 'origin'])) throw new UsageError('no origin remote - accord archive pushes its branch there' + NOTHING);
  try {
    gitNoPrompt(root, ['fetch', '--no-prune', 'origin'], undefined, ctx.ssh);
  } catch (err) {
    throw new UsageError('fetch from origin failed: ' + firstLine(err) + NOTHING);
  }
  const ref = gitDefaultRef(root);
  if (ref === undefined) throw new UsageError('no origin/main in this clone - run git fetch origin, then try again' + NOTHING);
  const short = ref.replace('refs/remotes/origin/', '');
  const base = git(root, ['rev-parse', ref]).trim();
  if (!gitOk(root, ['check-ref-format', '--branch', branch])) throw new UsageError(`${branch} is not a valid branch name` + NOTHING);
  let onOrigin: string;
  try {
    onOrigin = gitNoPrompt(root, ['ls-remote', 'origin', 'refs/heads/' + branch], undefined, ctx.ssh).trim();
  } catch (err) {
    throw new UsageError('could not read the branches of origin: ' + firstLine(err) + NOTHING);
  }
  if (onOrigin !== '') {
    throw new UsageError(`${branch} already exists on origin - merge or close that pull request first, or delete the branch with git push origin --delete ${branch}, then try again` + NOTHING);
  }
  const here = existingBranchRefusal(root, branch, NOTHING);
  if (here !== undefined) throw new UsageError(here);

  // the names of the ticket files on the default branch: only a name that passes SAFE_ID is ever read, put in a path or put in an index line, and any other is held
  const names = entriesUnder(root, base, TICKETS)
    .map((e) => /^accord\/tickets\/([^/]+)\.md$/.exec(e.path)?.[1])
    .filter((id): id is string => id !== undefined);
  const unsafe: ArchiveHeld[] = names
    .filter((id) => !SAFE_ID.test(id))
    .map((id) => ({ id: Buffer.from(id, 'latin1').toString('utf8'), reason: UNSAFE }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const picked = selectArchive(defaultTicketsWithRecords(root, base), oddFolderNames(root, base));
  const move = picked.move;
  const held = [...picked.held, ...unsafe];
  // said only once the run is certain: a refusal or a failed push never leaves a `moved:` line behind
  const said = [...move.map((m) => `moved: ${plain(m.id)} (${m.why})\n`), ...held.map((h) => `held: ${plain(h.id)} - ${plain(h.reason)}\n`)].join('');
  if (move.length === 0) {
    ctx.stdout.write(said + 'nothing to archive\n');
    return 0;
  }

  // the default branch as it would be once the move is merged: each moved ticket file gone from accord/tickets/ and named in accord/archive/, so an archived dependency reads as known
  const gone = new Set(move.map((m) => TICKETS + m.id + '.md'));
  const safeName = (path: string): boolean => {
    const id = /^accord\/tickets\/([^/]+)\.md$/.exec(path)?.[1];
    return id === undefined || SAFE_ID.test(id);
  };
  const input = loadRefInput(root, ref, safeName);
  for (const path of gone) delete input.files[path];
  input.tree = [...new Set([...input.tree.filter((p) => !gone.has(p)), ...archivedNames(root, base), ...move.map((m) => ARCHIVE + m.id + '.md')])];
  const errors = lintSnapshot(loadSnapshot(input)).findings.filter((f) => f.level === 'error');
  if (errors.length > 0) {
    throw new UsageError(
      `the default branch would fail lint after the move:\n` + errors.map((f) => plain(`${f.file}: ${f.rule}: ${f.reason}`)).join('\n') + `\nfix these on ${short} first` + NOTHING,
    );
  }
  if (opts.dryRun === true) {
    ctx.stdout.write(said + 'dry run: nothing was created, written or pushed\n');
    return 0;
  }

  const sha = archiveCommit(root, base, move.map((m) => m.id), subject);
  try {
    gitNoPrompt(root, ['push', 'origin', sha + ':refs/heads/' + branch], undefined, ctx.ssh);
  } catch (err) {
    throw new UsageError(`the archive commit ${sha} was made but the push failed: ${firstLine(err)} - push it with git push origin ${sha}:refs/heads/${branch}`);
  }
  ctx.stdout.write(said + `branch: ${branch}\nbase: ${short}\ntitle: ${subject}\n`);
  return 0;
}
