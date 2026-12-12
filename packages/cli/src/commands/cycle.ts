// `accord cycle close <name>`: close a cycle on a branch of its own, cycle/<name>-close, cut from origin's default branch with no checkout touched, and push it. Commit 1 holds the edits of the
// close (the goal epics answered done, the report in the cycle's file); when finished tickets move, commit 2 holds those renames only, built by the archive command's builder over commit 1.
// The skill opens the pull request; nothing here runs on its own.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeEdits, closeProblems, CYCLE_DIR, CYCLE_NAME, DEFAULT_SUBJECTS, parseCycle, prTitleProblem, renderSubject, SAFE_ID, selectArchive } from '@accord-dev/accord-core';
import type { CloseAnswers } from '@accord-dev/accord-core';
import { defaultTicketsWithRecords } from '../load/archive-facts.js';
import { gitDefaultRef, gitFilesAt, UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { archiveCommit } from './archive.js';
import { NOTHING } from './branch-write.js';
import { existingBranchRefusal, utcDate } from './queue.js';
import { git, gitNoPrompt, gitOk } from './worktree.js';

const TICKETS = 'accord/tickets/';
const firstLine = (err: unknown): string => String((err as { stderr?: string }).stderr ?? err).trim().split('\n')[0];

/** A value from the command line or the default branch on one line with no control or invisible character and no backslash, so it cannot rewrite the terminal or look like a Windows path. */
const plain = (text: string): string => shown(text.replace(/\\/g, '/'));

/** git's bytes out, or a refusal that names the command (never an id: ids and texts travel on stdin) and says nothing was created. */
function gitRaw(root: string, args: string[], extra: { env?: NodeJS.ProcessEnv; input?: Buffer } = {}): string {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...extra });
  } catch (err) {
    throw new UsageError('git ' + args.join(' ') + ' failed\n' + String((err as { stderr?: string }).stderr ?? '').trim() + NOTHING);
  }
}

/** The file mode `path` has in `commit`, so an edited file keeps it; a path the commit lacks is a new regular file. */
function modeAt(root: string, commit: string, path: string): string {
  const out = gitRaw(root, ['ls-tree', '-z', commit, '--', path]);
  return /^([0-7]{6}) /.exec(out)?.[1] ?? '100644';
}

/** One commit over `base` that sets each of `files` to its new text, every file keeping the mode it had, and returns its sha. Nothing is read from or written to a working tree or the real index. */
function editCommit(root: string, base: string, files: Record<string, string>, subject: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-cycle-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
    gitRaw(root, ['read-tree', base], { env });
    for (const [path, text] of Object.entries(files)) {
      const blob = gitRaw(root, ['hash-object', '-w', '--stdin'], { input: Buffer.from(text, 'utf8') }).trim();
      gitRaw(root, ['update-index', '--add', '--cacheinfo', `${modeAt(root, base, path)},${blob},${path}`], { env });
    }
    const tree = gitRaw(root, ['write-tree'], { env }).trim();
    return gitRaw(root, ['commit-tree', tree, '-p', base], { input: Buffer.from(subject + '\n', 'utf8') }).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

export interface CycleCloseOptions {
  /** The goal ids answered done. */
  done?: string[];
}

export function cycleClose(ctx: CommandContext, name: string, opts: CycleCloseOptions = {}): number {
  const root = ctx.root;
  // the name and every id become part of a path or a branch name: they are judged before any is built
  if (!CYCLE_NAME.test(name)) throw new UsageError(`not a cycle name: ${plain(name)} - a cycle name is lower-case letters, digits and dashes, starting with a letter or a digit${NOTHING}`);
  const done = opts.done ?? [];
  for (const id of done) if (!SAFE_ID.test(id)) throw new UsageError(`not a safe ticket id: ${plain(id)} - name a goal of the cycle by its id${NOTHING}`);
  const branch = `cycle/${name}-close`;
  // the skill passes this title to a quoted `gh pr create --title`, so it is judged as `accord pr` judges a title, before anything is fetched or written
  const subject = renderSubject(ctx.snapshot.config, 'cycle', branch);
  const unfit = prTitleProblem(subject);
  if (unfit !== undefined) {
    throw new UsageError(
      `${unfit.split(' - fix:')[0]} (commits.subjects.cycle renders ${shown(subject)}) - fix: change commits.subjects.cycle in accord/config.yml to a template without it (accord config set commits.subjects.cycle '${DEFAULT_SUBJECTS.cycle}')${NOTHING}`,
    );
  }
  if (!gitOk(root, ['remote', 'get-url', 'origin'])) throw new UsageError('no origin remote - accord cycle close pushes its branch there' + NOTHING);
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

  const path = CYCLE_DIR + name + '.md';
  const text = gitFilesAt(root, base, [path])[path];
  if (text === undefined) throw new UsageError(`no ${path} on ${short} - nothing to close${NOTHING}`);
  const cycle = parseCycle(path, text);
  if (cycle.problems.length > 0) {
    throw new UsageError(`${path} does not read:\n` + cycle.problems.map((p) => plain(p.reason)).join('\n') + `\nfix it on ${short} first` + NOTHING);
  }
  const def = defaultTicketsWithRecords(root, base);
  const answers: CloseAnswers = { done, carry: [], drop: {} };
  const problems = closeProblems(def, cycle, answers);
  if (problems.length > 0) throw new UsageError(problems.map(plain).join('\n') + NOTHING);
  const texts = gitFilesAt(root, base, [path, ...done.map((id) => TICKETS + id + '.md')]);
  const result = closeEdits(def, cycle, { ...answers, texts }, utcDate());

  const first = editCommit(root, base, result.files, subject);
  // The selection reads the state after this command's own edits: a goal epic closed here has no approved_hash, verified or ac_hash, so the check that guards protected tickets in CI
  // does not hold its edit and its move apart, and the epic leaves accord/tickets/ in this same pull request together with its finished children.
  const edited = Object.fromEntries(Object.entries(result.files).filter(([file]) => file.startsWith(TICKETS)));
  const picked = selectArchive(defaultTicketsWithRecords(root, base, edited));
  const tip = picked.move.length === 0 ? first : archiveCommit(root, first, picked.move.map((m) => m.id), subject);
  try {
    gitNoPrompt(root, ['push', 'origin', tip + ':refs/heads/' + branch], undefined, ctx.ssh);
  } catch (err) {
    throw new UsageError(`the close commits were made (the tip is ${tip}) but the push failed: ${firstLine(err)} - push them with git push origin ${tip}:refs/heads/${branch}`);
  }
  // said only once the push succeeded: a refusal or a failed push never leaves a `closed:` or `moved:` line behind
  ctx.stdout.write(
    [
      ...result.closed.map((id) => `closed: ${plain(id)}\n`),
      ...picked.move.map((m) => `moved: ${plain(m.id)} (${m.why})\n`),
      ...picked.held.map((h) => `held: ${plain(h.id)} - ${plain(h.reason)}\n`),
      `report: ${path}\n`,
      `branch: ${branch}\n`,
      `base: ${short}\n`,
      `title: ${subject}\n`,
    ].join(''),
  );
  return 0;
}
