// The cycle commands. `accord cycle start <name>` puts the one new cycle file on a branch of its own, cycle/<name>. `accord cycle close <name>` closes a cycle on a branch of its own, cycle/<name>-close,
// cut from origin's default branch with no checkout touched, and pushes it: commit 1 holds the edits of the close (the goal epics answered done, the report in the cycle's file); when finished tickets
// move, commit 2 holds those renames only, built by the archive command's builder over commit 1. The skill opens the pull request; nothing here runs on its own.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  archivedIds,
  claimedWithin,
  closeEdits,
  closeProblems,
  cycleFile,
  CYCLE_DIR,
  CYCLE_NAME,
  cyclesOf,
  DEFAULT_SUBJECTS,
  isClosedStatus,
  isCycleFile,
  leftAtClose,
  lintSnapshot,
  loadSnapshot,
  newCycleText,
  parseCycle,
  prTitleProblem,
  renderSubject,
  SAFE_ID,
  selectArchive,
  unfinishedChildren,
  withArchive,
} from '@accord-dev/accord-core';
import type { ClaimedWork, CloseAnswers, RepoSnapshot, SnapshotInput } from '@accord-dev/accord-core';
import { archivedOn, defaultTicketsWithRecords, oddFolderNames, readArchived } from '../load/archive-facts.js';
import { claimTimesAt } from '../load/cycle-facts.js';
import { gitDefaultRef, gitFilesAt, loadRefInput, UsageError } from '../load/fs.js';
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
  /** The goal ids carried to the next cycle. */
  carry?: string[];
  /** One `<id>=<reason>` per goal dropped, as typed. */
  drop?: string[];
  /** The cycle the carried goals go to, and the days it gets when it is a new one. */
  next?: string;
  nextStart?: string;
  nextEnd?: string;
  /** Print what would be written and pushed, and write and push nothing. */
  dryRun?: boolean;
}

const ARCHIVE = 'accord/archive/';
const TICKET_FILE = /^accord\/tickets\/([^/]+)\.md$/;

/** The default branch as the lint reads it: config, ticket files, every cycle file with its text and the names of the archived tickets, so a goal archived earlier reads as a known ticket. */
function branchInput(root: string, ref: string): SnapshotInput {
  const input = loadRefInput(root, ref, (path) => {
    const id = TICKET_FILE.exec(path)?.[1];
    return id === undefined || SAFE_ID.test(id);
  });
  const listed = gitRaw(root, ['ls-tree', '-r', '-z', '--name-only', ref, '--', 'accord/cycles', 'accord/archive']).split('\0').filter((p) => p !== '');
  Object.assign(input.files, gitFilesAt(root, ref, listed.filter(isCycleFile)));
  const named = listed.filter((p) => !p.startsWith(ARCHIVE) || /^accord\/archive\/[^/]+\.md$/.test(p));
  return { ...input, tree: [...new Set([...input.tree, ...named])] };
}

/** `input` as the default branch would be once the close is merged: the edited files in place, and each moved ticket file gone from accord/tickets/ and named in accord/archive/. */
function mergedInput(input: SnapshotInput, files: Record<string, string>, moved: readonly string[]): SnapshotInput {
  const gone = new Set(moved.map((id) => TICKETS + id + '.md'));
  const kept = { ...input.files, ...files };
  for (const path of gone) delete kept[path];
  const tree = [...new Set([...input.tree, ...Object.keys(files)])].filter((p) => !gone.has(p));
  return { ...input, files: kept, tree: [...tree, ...moved.map((id) => ARCHIVE + id + '.md')] };
}

/**
 * The work claimed on the default branch, for the report: every live ticket and every archived id with its claim time from git, and the `parent:` and `type:` of each one claimed within the cycle's
 * days, a live ticket's from the default branch's tickets and an archived one's from its archived text at that revision. The counts read the branch as it is before the close's own commits.
 */
function claimedWork(root: string, base: string, def: RepoSnapshot, cycle: ReturnType<typeof parseCycle>): Record<string, ClaimedWork> {
  const live = Object.keys(def.tickets);
  const archived = [...archivedIds(def)];
  const times = claimTimesAt(root, base, [...live, ...archived], def.config);
  const claims: Record<string, ClaimedWork> = Object.create(null);
  const within = (id: string): number | undefined => {
    const time = times.get(id);
    return time !== undefined && claimedWithin(cycle, time) ? time : undefined;
  };
  for (const id of live) {
    const time = within(id);
    if (time === undefined) continue;
    const fm = def.tickets[id].frontmatter;
    claims[id] = { time, ...(fm?.parent === undefined ? {} : { parent: fm.parent }), ...(fm?.type === undefined ? {} : { type: fm.type }) };
  }
  const old = archived.filter((id) => within(id) !== undefined);
  if (old.length > 0) {
    const tickets = withArchive(def, readArchived(root, old, { at: base })).archive?.tickets ?? {};
    for (const id of old) {
      const fm = Object.hasOwn(tickets, id) ? tickets[id].frontmatter : undefined;
      claims[id] = { time: within(id) as number, ...(fm?.parent === undefined ? {} : { parent: fm.parent }), ...(fm?.type === undefined ? {} : { type: fm.type }) };
    }
  }
  return claims;
}

/** Each `<id>=<reason>` split at its first `=`, with the ids given more than once; a value with no `=` or no id, or an id that is unsafe, is refused. */
function dropAnswers(values: readonly string[]): { drop: Record<string, string>; twice: string[] } {
  const drop = Object.create(null) as Record<string, string>;
  const twice: string[] = [];
  for (const value of values) {
    const at = value.indexOf('=');
    if (at <= 0) throw new UsageError(`not an answer: --drop ${plain(value)} - write it as --drop <id>="<one-line reason>"${NOTHING}`);
    const id = value.slice(0, at);
    if (!SAFE_ID.test(id)) throw new UsageError(`not a safe ticket id: ${plain(id)} - name a goal of the cycle by its id${NOTHING}`);
    if (Object.hasOwn(drop, id)) twice.push(id);
    drop[id] = value.slice(at + 1);
  }
  return { drop, twice };
}

/**
 * What both cycle commands settle before they read or write anything: the subject their commits carry must be fit for a quoted `gh pr create --title`, origin must be there and fetched, the default
 * branch must be known, and `branch` must be a valid branch name that exists neither on origin nor in this clone. Returns the default branch's short name, its commit and the subject; a refusal says
 * that nothing was written or pushed.
 */
function prepareBranch(ctx: CommandContext, command: string, branch: string): { short: string; base: string; subject: string } {
  const root = ctx.root;
  // the skill passes this title to a quoted `gh pr create --title`, so it is judged as `accord pr` judges a title, before anything is fetched or written
  const subject = renderSubject(ctx.snapshot.config, 'cycle', branch);
  const unfit = prTitleProblem(subject);
  if (unfit !== undefined) {
    throw new UsageError(
      `${unfit.split(' - fix:')[0]} (commits.subjects.cycle renders ${shown(subject)}) - fix: change commits.subjects.cycle in accord/config.yml to a template without it (accord config set commits.subjects.cycle '${DEFAULT_SUBJECTS.cycle}')${NOTHING}`,
    );
  }
  if (!gitOk(root, ['remote', 'get-url', 'origin'])) throw new UsageError(`no origin remote - ${command} pushes its branch there` + NOTHING);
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
  return { short, base, subject };
}

export function cycleClose(ctx: CommandContext, name: string, opts: CycleCloseOptions = {}): number {
  const root = ctx.root;
  // the name, the next name and every id become part of a path or a branch name: they are judged before any is built
  if (!CYCLE_NAME.test(name)) throw new UsageError(`not a cycle name: ${plain(name)} - a cycle name is lower-case letters, digits and dashes, starting with a letter or a digit${NOTHING}`);
  const done = opts.done ?? [];
  const carry = opts.carry ?? [];
  for (const id of [...done, ...carry]) if (!SAFE_ID.test(id)) throw new UsageError(`not a safe ticket id: ${plain(id)} - name a goal of the cycle by its id${NOTHING}`);
  const { drop, twice } = dropAnswers(opts.drop ?? []);
  if (opts.next !== undefined && !CYCLE_NAME.test(opts.next)) throw new UsageError(`not a cycle name: ${plain(opts.next)} - a cycle name is lower-case letters, digits and dashes, starting with a letter or a digit${NOTHING}`);
  if (opts.next === undefined && (opts.nextStart !== undefined || opts.nextEnd !== undefined)) throw new UsageError(`--next-start and --next-end belong to --next: name the next cycle with --next${NOTHING}`);
  const branch = `cycle/${name}-close`;
  const { short, base, subject } = prepareBranch(ctx, 'accord cycle close', branch);

  const path = CYCLE_DIR + name + '.md';
  const input = branchInput(root, base);
  const text = input.files[path];
  if (text === undefined) throw new UsageError(`no ${path} on ${short} - nothing to close${NOTHING}`);
  const cycle = parseCycle(path, text);
  // every finding the lint rule would print for this cycle file (a key it does not know, a goal that is no epic, an overlap with another cycle) is a refusal, so a close is never built over a file that does not read
  const read = loadSnapshot(input);
  const unread = cycleFile(read).filter((d) => d.file === path);
  if (unread.length > 0) {
    throw new UsageError(`${path} does not read:\n` + unread.map((d) => plain(`${path}${d.line === undefined ? '' : ':' + d.line}: lint.cycle-file: ${d.reason}`)).join('\n') + `\nfix it on ${short} first` + NOTHING);
  }
  const nextPath = opts.next === undefined ? undefined : CYCLE_DIR + opts.next + '.md';
  const nextText = nextPath === undefined ? undefined : input.files[nextPath];
  const next: CloseAnswers['next'] =
    opts.next === undefined
      ? undefined
      : { name: opts.next, ...(opts.nextStart === undefined ? {} : { start: opts.nextStart }), ...(opts.nextEnd === undefined ? {} : { end: opts.nextEnd }), ...(nextText === undefined ? {} : { text: nextText }) };
  const def = defaultTicketsWithRecords(root, base);
  const answers: CloseAnswers = { done, carry, drop, ...(next === undefined ? {} : { next }) };
  const problems = [...twice.map((id) => `${id} is answered twice; answer each goal once`), ...closeProblems(def, cycle, answers)];
  if (problems.length > 0) throw new UsageError(problems.map(plain).join('\n') + NOTHING);
  const texts = gitFilesAt(root, base, [path, ...done.map((id) => TICKETS + id + '.md'), ...Object.keys(drop).map((id) => TICKETS + id + '.md')]);
  const result = closeEdits(def, cycle, { ...answers, texts }, utcDate(), { claims: claimedWork(root, base, def, cycle), cycles: cyclesOf(read) });

  // The selection reads the state after this command's own edits: a goal epic closed or dropped here moves with its finished children in the same pull request.
  const edited = Object.fromEntries(Object.entries(result.files).filter(([file]) => file.startsWith(TICKETS)));
  const after = defaultTicketsWithRecords(root, base, edited);
  const picked = selectArchive(after, oddFolderNames(root, base, NOTHING));
  // A goal epic that carries approved_hash, verified or ac_hash on the default branch stays in accord/tickets/ with its finished children: the check that guards such a ticket in CI compares its text
  // before and after, so its edit and its move in one pull request would be refused. Its status edit still lands in commit 1; the next accord archive moves it unedited.
  const left = leftAtClose(
    def,
    Object.keys(edited).map((file) => file.slice(TICKETS.length, -'.md'.length)),
  );
  const leftIds = new Set(left.map((l) => l.id));
  const parentOf = (id: string): string | undefined => (Object.hasOwn(after.tickets, id) ? after.tickets[id].frontmatter?.parent : undefined);
  const moves = picked.move.filter((m) => !leftIds.has(m.id) && !leftIds.has(parentOf(m.id) ?? ''));
  const heldBack = left.flatMap((l) => [
    { id: l.id, reason: `carries ${l.key}, which the CI check protects; it moves with its children at the next accord archive` },
    ...picked.move.filter((m) => parentOf(m.id) === l.id).map((m) => ({ id: m.id, reason: `its epic ${l.id} moves at the next accord archive` })),
  ]);

  // The work of a goal closed or dropped here that is not finished is not edited: each such child keeps its status, stays in accord/tickets/ and belongs to no goal of the next cycle, so the owner is
  // told which of them are still in flight and which a teammate has claimed. It is a notice: the close goes through.
  const claimed = ctx.snapshot.claims ?? {};
  const openUnder = (head: string, goals: readonly string[]): string[] =>
    goals.flatMap((goal) => unfinishedChildren(def, goal).map((c) => `${head} ${plain(goal)}: ${plain(c.id)} (${plain(c.status)}, ${Object.hasOwn(claimed, c.id) ? 'claimed' : 'not claimed'})\n`));
  const unfinished = [...openUnder('unfinished under done', result.closed), ...openUnder('unfinished under dropped', result.dropped)];
  // A goal closed earlier may be carried on, which is warned about and not refused. Such a goal may have moved to the archive since, so its status is read there too.
  const archivedGoals = archivedOn(def, root, base, result.carried);
  const closedAlready = (id: string): boolean => isClosedStatus((Object.hasOwn(def.tickets, id) ? def.tickets[id] : archivedGoals.get(id))?.frontmatter?.status);

  // the would-be default branch, base plus both commits, is linted before anything is written: an error here would be an error on the default branch once the pull request is merged
  const errors = lintSnapshot(loadSnapshot(mergedInput(input, result.files, moves.map((m) => m.id)))).findings.filter((f) => f.level === 'error');
  if (errors.length > 0) {
    throw new UsageError(`the default branch would fail lint after the close:\n` + errors.map((f) => plain(`${f.file}: ${f.rule}: ${f.reason}`)).join('\n') + `\nfix these on ${short} first` + NOTHING);
  }
  const said = [
    ...result.closed.map((id) => `closed: ${plain(id)}\n`),
    ...result.carried.flatMap((id) => [
      `carried: ${plain(id)} (to ${plain(opts.next ?? '')})\n`,
      ...(closedAlready(id) ? [`warning: ${plain(id)} is already closed and goes on into ${plain(opts.next ?? '')}\n`] : []),
    ]),
    ...result.dropped.map((id) => `dropped: ${plain(id)}\n`),
    ...unfinished,
    ...(result.next === undefined ? [] : [`next cycle: ${result.next.path} (${result.next.isNew ? 'new' : 'updated'})\n`]),
    ...moves.map((m) => `moved: ${plain(m.id)} (${m.why})\n`),
    ...[...picked.held, ...heldBack].map((h) => `held: ${plain(h.id)} - ${plain(h.reason)}\n`),
    `report: ${path}\n`,
    `branch: ${branch}\n`,
    `base: ${short}\n`,
    `title: ${subject}\n`,
  ].join('');
  if (opts.dryRun === true) {
    // the same lines as a real run, then the report the cycle's file would gain: no branch, object or temporary folder is made
    const own = result.files[path];
    const report = own.slice(own.lastIndexOf('## Report')).split(/\r?\n/).map((l) => '  ' + plain(l));
    ctx.stdout.write(said + 'dry run: nothing was created, written or pushed\n' + report.join('\n').trimEnd() + '\n');
    return 0;
  }

  const first = editCommit(root, base, result.files, subject);
  const tip = moves.length === 0 ? first : archiveCommit(root, first, moves.map((m) => m.id), subject);
  try {
    gitNoPrompt(root, ['push', 'origin', tip + ':refs/heads/' + branch], undefined, ctx.ssh);
  } catch (err) {
    throw new UsageError(`the close commits were made (the tip is ${tip}) but the push failed: ${firstLine(err)} - push them with git push origin ${tip}:refs/heads/${branch}`);
  }
  // said only once the push succeeded: a refusal or a failed push never leaves a `closed:` or `moved:` line behind
  ctx.stdout.write(said);
  return 0;
}

export interface CycleStartOptions {
  /** The first and the last day of the cycle, each `YYYY-MM-DD`. */
  start?: string;
  end?: string;
  /** The goal epic ids, in the order given. */
  goal?: string[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Start a cycle: one commit over origin's default branch that adds `accord/cycles/<name>.md` (name, start, end and goals, no body), pushed as the branch `cycle/<name>` with no checkout touched.
 * The name, the days and each goal id are judged before any path or branch is built, and the file as it would read on the default branch is linted before anything is written: every finding about
 * it is a refusal, so a cycle file that would not read is never pushed. The skill opens the pull request.
 */
export function cycleStart(ctx: CommandContext, name: string, opts: CycleStartOptions = {}): number {
  const root = ctx.root;
  if (!CYCLE_NAME.test(name)) throw new UsageError(`not a cycle name: ${plain(name)} - a cycle name is lower-case letters, digits and dashes, starting with a letter or a digit${NOTHING}`);
  const goals = opts.goal ?? [];
  for (const id of goals) if (!SAFE_ID.test(id)) throw new UsageError(`not a safe ticket id: ${plain(id)} - name a goal of the cycle by its id${NOTHING}`);
  for (const key of ['start', 'end'] as const) {
    const day = opts[key];
    if (day === undefined) throw new UsageError(`--${key} is missing: give the ${key === 'start' ? 'first' : 'last'} day of the cycle as YYYY-MM-DD${NOTHING}`);
    // only two values of the YYYY-MM-DD shape are put into the file that is read back, so no other text can reach it
    if (!DAY.test(day)) throw new UsageError(`--${key} ${plain(day)} must be a day written YYYY-MM-DD, for example 2026-12-07${NOTHING}`);
  }
  const branch = `cycle/${name}`;
  const { short, base, subject } = prepareBranch(ctx, 'accord cycle start', branch);

  const path = CYCLE_DIR + name + '.md';
  const input = branchInput(root, base);
  if (input.files[path] !== undefined) throw new UsageError(`${path} already exists on ${short} - pick another name, or edit that file in a pull request${NOTHING}`);
  const text = newCycleText(name, opts.start as string, opts.end as string, goals);
  const would: SnapshotInput = { ...input, files: { ...input.files, [path]: text }, tree: [...input.tree, path] };
  // every finding the lint rule would print for the new file (a goal that is no epic or has no done-when line, days shared with another cycle, a day that is no day) is a refusal
  const unread = cycleFile(loadSnapshot(would)).filter((d) => d.file === path);
  if (unread.length > 0) {
    throw new UsageError(`the cycle file ${path} would not read:\n` + unread.map((d) => plain(`${path}${d.line === undefined ? '' : ':' + d.line}: lint.cycle-file: ${d.reason}`)).join('\n') + NOTHING);
  }
  const tip = editCommit(root, base, { [path]: text }, subject);
  try {
    gitNoPrompt(root, ['push', 'origin', tip + ':refs/heads/' + branch], undefined, ctx.ssh);
  } catch (err) {
    throw new UsageError(`the cycle commit was made (it is ${tip}) but the push failed: ${firstLine(err)} - push it with git push origin ${tip}:refs/heads/${branch}`);
  }
  // said only once the push succeeded
  ctx.stdout.write(`cycle: ${path}\nbranch: ${branch}\nbase: ${short}\ntitle: ${subject}\n`);
  return 0;
}
