// ST-LN-81 `accord scout check <file>`: core judges a scout report against the files git tracks; this file
// contributes the facts (git's tracked list, the files on disk) and the printed form.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { CANDIDATE_CAP, DEFAULT_BRANCH_TEMPLATE, parseScoutReport, nextStep, renderSubject, SCOUT_RUN_VERSION, scoutCheck, scoutRepoNames, scoutRunName, scoutRunText, scoutStart } from '@accord-dev/accord-core';
import type { LadderStep, ScoutFacts, ScoutResult } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { currentBranch, defaultRefOf, gitTracked, gitTreeAt, hasLocalChanges, lastCommitOf, readBlobs, sliceKnownIn, ticketOfBranch, UsageError } from '../load/fs.js';
import { resolveRepo, samePath } from '../load/repos.js';
import { dropLadder, pendingLadder, recordAttempt } from '../load/scout-runs.js';
import type { Pending } from '../load/scout-runs.js';
import type { CommandContext } from '../run.js';
import { renderedFiles } from './branch-fact.js';
import { gitNoPrompt, ID, listWorktrees } from './worktree.js';

const SAVED_REPORT = /^accord\/tickets\/[^/]+\/scout\.md$/;

// R8: the two lines printed before a failing report holding `skipped:` is saved as it is
const ACCEPTED_AFTER_ASK = 'accepted: the report holds skipped: and its check printed the ask line, so it is saved as it is\n';
const ACCEPTED_NO_FILES = 'accepted: the report holds skipped: and no ## Files section, so it is saved as it is\n';

/** The printed form of a result: one `expanded` line per shortened path read as a tracked file, one `fail:` line per failure, then the verdict line. */
export function scoutLines(result: ScoutResult): string {
  let out = '';
  for (const e of result.expanded) out += 'expanded ' + e.from + ' to ' + e.to + '\n';
  for (const f of result.failures) out += 'fail: ' + f + '\n';
  const lane = result.lane;
  if (lane !== undefined) {
    out += 'expected files: ' + lane.expected.length + (lane.expected.length > 0 ? ' (' + lane.expected.join(', ') + ')' : '') + '\n';
    out += 'code areas: ' + lane.areas.length + (lane.areas.length > 0 ? ' (' + lane.areas.join(', ') + ')' : '') + '\n';
    for (const s of lane.sensitive) out += 'sensitive: ' + s.path + ' is under ' + s.entry + ' (' + s.area + '), accord/config.yml:' + s.line + '\n';
    out += 'lifts to lane M: ' + (lane.lifts.length > 0 ? lane.lifts.join('; ') : 'no counted condition holds') + '\n';
  }
  // Phase 9 D-05: the candidates beyond the cap are named and not required
  if (result.candidates !== undefined && result.candidates.left > 0) out += 'candidates left out: ' + result.candidates.left + ' (beyond the first ' + CANDIDATE_CAP + '; not required)\n';
  const n = result.failures.length;
  out += n === 0 ? 'scout check passed\n' : 'scout check failed: ' + n + (n === 1 ? ' failure' : ' failures') + '\n';
  return out;
}

/**
 * Phase 9 D-03: the line a failing check ends with, the next dispatch of the ladder (`retry 1/3: dispatch accord-scout model=haiku effort=high`) or, after the last repair, the owner's decision.
 * A start the dispatch cannot name (`inherit`, a `claude-*` id) is printed without a model, since a dispatch takes an alias only. A pass has no line.
 */
export function ladderLine(step: LadderStep, unanswered = 0): string | undefined {
  if (step.kind === 'pass') return undefined;
  if (step.kind === 'candidates') {
    // D-07: not a repair; the line states the answer form and the `## Wiring` budget, and takes no number from the reply's length
    const who = step.named ? `dispatch accord-scout model=${step.rung.model} effort=${step.rung.effort}` : 'dispatch accord-scout as configured, since its model cannot be named in a dispatch';
    return (
      `candidates: ${unanswered} to answer: ${who} with the reply and this output; it answers each candidate on one line under ## Wiring as - \`<path>\` - touched|untouched - <reason>, \`<path>:<line>\`, ` +
      `and moves each touched one into ## Files; ## Wiring has its own budget of at most ${CANDIDATE_CAP} lines, one per candidate, and does not count toward the 30-line cap of the rest of the reply; this dispatch is not a repair\n`
    );
  }
  if (step.kind === 'ask' && step.repairs === 0) {
    // review WR-01: the store could not be kept, so no repair was counted and none is offered
    return 'ask the owner: the attempts could not be counted, so no repair is offered; show the owner what the check printed and ask whether to accept the report as it is (a line "skipped: <reason>" in it, quoting the owner\'s words)\n';
  }
  if (step.kind === 'ask') {
    return `ask the owner: ${step.repairs} ${step.repairs === 1 ? 'repair' : 'repairs'} did not pass the check; show the owner what it printed and ask whether to accept the report as it is (a line "skipped: <reason>" in it, quoting the owner's words)\n`;
  }
  const head = `retry ${step.n}/${step.of}: dispatch accord-scout`;
  return step.named
    ? `${head} model=${step.rung.model} effort=${step.rung.effort}\n`
    : `${head} as configured, since its model cannot be named in a dispatch\n`;
}

/** The working tree's facts: the tracked list from `git ls-files -z` and the files on disk. */
export function workingFacts(root: string): Pick<ScoutFacts, 'tracked' | 'read'> {
  return {
    tracked: gitTracked(root),
    read: (paths) =>
      paths.map((p) => {
        try {
          return readFileSync(join(root, ...p.split('/')), 'utf8');
        } catch {
          return undefined;
        }
      }),
  };
}

/** The report's repository path, or undefined when it lies outside the repository. */
function repoPath(root: string, abs: string): string | undefined {
  const rel = relative(realpathSync.native(root), realpathSync.native(abs)).split(sep).join('/');
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? undefined : rel;
}

/**
 * Phase 08.9.3 D-05, D-04: the files of each other repository the report names (`<name>:<path>` in `## Files`, `## New files` or a citation), read by git in that repository's clone at the tip of its default branch.
 * Only a repository the report names and `repos.<name>` of accord/config.yml declares is read, and only then is its clone looked up (`resolveRepo`): a report naming none makes no git call outside this repository.
 * A name config does not declare is left out, so the check fails its paths naming the repository; a clone that is not found (the D-02 line) or has no default branch is a UsageError, never a repository silently left out.
 * With `missing` given, a clone that is not found is added to it instead of throwing, and its paths are not judged; a clone that is found but refused, or has no default branch, still throws.
 */
function otherFacts(ctx: CommandContext, text: string, missing?: string[]): ScoutFacts['others'] {
  const names = scoutRepoNames(text);
  if (names.length === 0) return undefined;
  const repos = ctx.snapshot.config?.repos;
  const found = new Map<string, Pick<ScoutFacts, 'tracked' | 'read'>>();
  for (const name of names) {
    if (repos === undefined || !Object.hasOwn(repos, name)) continue;
    const resolved = resolveRepo(ctx.root, ctx.snapshot.config, name);
    if ('refused' in resolved) {
      // approve can go on without a clone that is not on this machine, and says so; a clone found but not usable still stops it
      if (missing !== undefined && resolved.missing === true) {
        missing.push(name);
        continue;
      }
      throw new UsageError(resolved.refused);
    }
    // only origin's branch is a fact about what the team merged: a local main may be stale, or ahead of it
    const ref = defaultRefOf(resolved.path);
    if (ref === undefined || !ref.startsWith('refs/remotes/origin/')) {
      throw new UsageError(`${name}: the clone at ${resolved.path} has no default branch of origin (origin/HEAD, origin/main or origin/master), so its files cannot be read; fetch it with git -C ${resolved.path} fetch origin and run this again; nothing was read`);
    }
    let tip: string;
    try {
      tip = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], { cwd: resolved.path, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch {
      throw new UsageError(`${name}: ${ref} names no commit in the clone at ${resolved.path}; nothing was read`);
    }
    found.set(name, commitFacts(resolved.path, tip));
  }
  return found;
}

/** The one judging call, for either tree: the facts of that tree plus the working tree's config and generated paths. */
function judge(
  ctx: CommandContext,
  facts: Pick<ScoutFacts, 'tracked' | 'read'>,
  text: string,
  path: string | undefined,
  ticket?: string,
  candidates = false,
  missing?: string[],
): ScoutResult {
  let config: string | undefined;
  try {
    config = readFileSync(join(ctx.root, 'accord', 'config.yml'), 'utf8');
  } catch {
    config = undefined;
  }
  const rendered = ctx.snapshot.config === undefined ? [] : renderedFiles(ctx.snapshot.config).map((f) => f.path);
  const others = otherFacts(ctx, text, missing);
  return scoutCheck({
    ...facts,
    ...(missing === undefined || missing.length === 0 ? {} : { unchecked: new Set(missing) }),
    text,
    rendered,
    ...(candidates ? { candidates } : {}),
    ...(others === undefined ? {} : { others }),
    ...(config === undefined ? {} : { config }),
    ...(path === undefined ? {} : { path }),
    ...(ticket === undefined ? {} : { ticket }),
  });
}

/** Phase 10 D-14 (as cut by D-15), 10-ac-25: `--save` and `--into` of `accord scout check`. */
export interface ScoutSave {
  save?: boolean;
  /** The ticket's worktree `accord new ticket --worktree` printed, when the command runs in another checkout. */
  into?: string;
}

const GIT = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };

/** One git call in `root` with literal pathspecs and no signature output; a failure throws with git's own message. */
const gitIn = (root: string, args: string[]): string => execFileSync('git', ['--literal-pathspecs', '-c', 'log.showSignature=false', ...args], { cwd: root, ...GIT });

/** The index entries of `paths` as `git ls-files --stage -z` prints them; empty when the index holds none of them. */
const indexEntries = (root: string, paths: string[]): string => gitIn(root, ['ls-files', '--stage', '-z', '--', ...paths]);

/** Puts the index entries of `paths` back to `entries`, what `indexEntries` read before: a path that had none gets none, and a staged version or a staged deletion is staged again. */
function restoreIndex(root: string, paths: string[], entries: string): void {
  gitIn(root, ['update-index', '--force-remove', '--', ...paths]);
  if (entries !== '') execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: root, ...GIT, input: entries, stdio: ['pipe', 'pipe', 'pipe'] });
}

const firstLine = (e: unknown): string => String((e as { stderr?: string }).stderr ?? e).trim().split('\n')[0];

/** `refs/remotes/origin/main` or `refs/heads/main` as the branch name a person types. */
const shortRef = (ref: string): string => ref.replace(/^refs\/remotes\/origin\//, '').replace(/^refs\/heads\//, '').replace(/^origin\//, '');

/** True when `rel` is committed at HEAD with no change left in the working tree, and origin does not hold that commit yet (no copy of the branch there, or HEAD is ahead of it): the state a failed push leaves. */
function committedNotSent(root: string, rel: string, branch: string): boolean {
  try {
    if (gitIn(root, ['status', '--porcelain', '--', rel]).trim() !== '') return false;
    gitIn(root, ['cat-file', '-e', 'HEAD:' + rel]);
  } catch {
    return false;
  }
  try {
    return Number(gitIn(root, ['rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`]).trim()) > 0;
  } catch {
    return true; // origin holds no copy of the branch: it was never sent
  }
}

/**
 * Phase 10 D-14, 10-ac-25: the report `bytes` of a check that passed, saved as `accord/tickets/<id>/scout.md` in `target` (the checkout the command runs in, or `--into`'s worktree). Refused, with nothing written, when HEAD is detached, on the default branch
 * or on a branch that is not the ticket's (review WR-02: a ticket branch under the branch templates in force, or a slice branch of the same ticket; the report is committed on the ticket's branch) and when that file exists (a saved report is never replaced). The copy is made with an exclusive create; only that path is added and committed (`git commit -- <path>`, so another staged change stays out),
 * the message through a file with the subject `accord subject scout <id>` prints; a commit that fails leaves nothing of ours behind. The branch is then pushed without force; a push that fails leaves the commit and exits 1 naming `accord worktree push <id>`.
 * Phase 9 D-08, R7: every attempt the pending store holds for the report file `reportAbs` is written as `accord/tickets/<id>/scout-runs/<NNN>-<hash8>.json` (exclusive creates) and committed in the same commit, then the store's key is dropped.
 * A failure at any step takes back every file written and keeps the pending attempts.
 * The paths are built from the id (a validated ticket id), a counter and hex, checked with `assertNoLink`, never taken from the reply.
 */
function saveReport(ctx: CommandContext, id: string, bytes: Buffer, target: string, reportAbs: string): number {
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const rel = `accord/tickets/${id}/scout.md`;
  const abs = join(target, 'accord', 'tickets', id, 'scout.md');
  assertNoLink(target, rel);
  const branch = currentBranch(target);
  if (branch === undefined || branch === '') {
    say(`not saved: ${target.replace(/\\/g, '/')} is on a detached HEAD, not on the branch of ${id}; nothing was written`);
    return 1;
  }
  const def = defaultRefOf(target);
  if (shortRef(def ?? '') === branch || (def === undefined && (branch === 'main' || branch === 'master'))) {
    say(`not saved: ${target.replace(/\\/g, '/')} is on ${branch}, the default branch; the report is committed on the branch of ${id} (accord worktree open ${id}); nothing was written`);
    return 1;
  }
  // Review WR-02: the branch must be the ticket's own, read as the hooks read it (the branch templates in force, and a slice branch slice/<id>/<n> of the same ticket), or the report lands on and is pushed with another branch
  const known = (i: string): boolean => i === id || Object.hasOwn(ctx.snapshot.tickets, i);
  if (ticketOfBranch(branch, ctx.snapshot.branchTemplates ?? [DEFAULT_BRANCH_TEMPLATE], known, ctx.snapshot.config, sliceKnownIn(ctx.snapshot)) !== id) {
    say(`not saved: ${target.replace(/\\/g, '/')} is on ${branch}, which is not the branch of ${id}; the report is committed on the branch of ${id} (accord worktree open ${id}); nothing was written`);
    return 1;
  }
  const refuseExists = (): number => {
    const sent = committedNotSent(target, rel, branch) ? `; it is saved and committed here but not on origin: run accord worktree push ${id} to send it` : '';
    say(`not saved: ${rel} already exists; a saved report is never replaced${sent}`);
    return 1;
  };
  if (lstatSync(abs, { throwIfNoEntry: false }) !== undefined) return refuseExists();
  let pending: Pending = { attempts: [] };
  try {
    pending = pendingLadder(ctx.root, reportAbs, id);
  } catch (e) {
    // R2: a store that cannot be read never fails the save; the report is saved without records and the line says so
    say('attempts not kept: ' + ((e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '').replace(/\\/g, '/'));
  }
  const runs = pending.attempts.map((a) => ({
    rel: `accord/tickets/${id}/scout-runs/${scoutRunName(a.n, a.sha)}`,
    text: scoutRunText({ v: SCOUT_RUN_VERSION, ticket: id, attempt: a.n, kind: a.kind, asked: a.asked, pass: a.pass, kinds: a.kinds, candidates: a.candidates }),
  }));
  // T-09-07: no path is written through a link, and a record that exists is never replaced; both are decided before anything is written
  for (const r of runs) {
    assertNoLink(target, r.rel);
    if (lstatSync(join(target, ...r.rel.split('/')), { throwIfNoEntry: false }) !== undefined) {
      say(`not saved: ${r.rel} already exists; a record is never replaced; nothing was written`);
      return 1;
    }
  }
  mkdirSync(dirname(abs), { recursive: true });
  try {
    writeFileSync(abs, bytes, { flag: 'wx' });
  } catch (e) {
    if ((e as { code?: string }).code === 'EEXIST') return refuseExists();
    throw e;
  }
  // `written` holds only what this run created, since another session may create a record at any time: a failure takes those files back out of the folder and leaves every other one
  const written: string[] = [rel];
  let indexBefore: string | undefined; // their index entries before `git add`; undefined while the index is untouched
  const runsDir = join(target, 'accord', 'tickets', id, 'scout-runs');
  const madeRunsDir = runs.length > 0 && lstatSync(runsDir, { throwIfNoEntry: false }) === undefined;
  const undo = (): void => {
    if (indexBefore !== undefined) {
      try {
        restoreIndex(target, written, indexBefore);
      } catch {
        // git cannot write the index (another process holds its lock): it is left as it is
      }
    }
    for (const w of written) rmSync(join(target, ...w.split('/')), { force: true });
    if (madeRunsDir) {
      try {
        rmdirSync(runsDir);
      } catch {
        // not empty or already gone: left as it is
      }
    }
  };
  try {
    if (runs.length > 0) mkdirSync(runsDir, { recursive: true });
    for (const r of runs) {
      try {
        writeFileSync(join(target, ...r.rel.split('/')), r.text, { flag: 'wx' });
      } catch (e) {
        // only `EEXIST` says the file is somebody else's; after any other failure what lies there is the part this run wrote
        if ((e as { code?: string }).code !== 'EEXIST') written.push(r.rel);
        throw e;
      }
      written.push(r.rel);
    }
  } catch (e) {
    undo();
    say(`not saved: ${firstLine(e)}; nothing was kept`);
    return 1;
  }
  const folder = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  try {
    const message = join(folder, 'message.txt');
    writeFileSync(message, renderSubject(ctx.snapshot.config, 'scout', id, '') + '\n');
    indexBefore = indexEntries(target, written);
    gitIn(target, ['add', '--', ...written]);
    gitIn(target, ['commit', '-q', '-F', message, '--cleanup=verbatim', '--', ...written]);
  } catch (e) {
    undo();
    say(`not saved: git could not commit ${rel}: ${firstLine(e)}; nothing was kept`);
    return 1;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  try {
    dropLadder(ctx.root, reportAbs);
  } catch {
    // the attempts are committed; an entry left behind is refused at the next save (the records exist) and pruned after PENDING_KEEP_MS
  }
  const sha = gitIn(target, ['rev-parse', 'HEAD']).trim().slice(0, 12);
  try {
    gitNoPrompt(target, ['push', '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], undefined, ctx.ssh);
  } catch (e) {
    say(`${rel} is saved and committed (${sha}), but the push of ${branch} failed: ${firstLine(e)}; run accord worktree push ${id} to send it`);
    return 1;
  }
  say(`saved: ${rel} (${sha})`);
  say(`pushed: ${branch}`);
  return 0;
}

export function scoutCheckCommand(ctx: CommandContext, file: string, cwd: string, ticket?: string, o: ScoutSave = {}): number {
  // Phase 10 D-14: the save flags are checked before anything is read or written (exit 2)
  if (o.into !== undefined && o.save !== true) throw new UsageError('--into goes with --save: it names the ticket worktree the report is saved in; nothing was written');
  if (o.save === true && ticket === undefined) throw new UsageError('--save needs --ticket <id>: the report is saved as accord/tickets/<id>/scout.md; nothing was written');
  if (o.save === true && !ID.test(ticket as string)) throw new UsageError('not a valid ticket id: ' + (ticket as string).replace(/\\/g, '/'));
  let target = ctx.root;
  if (o.save === true && o.into !== undefined) {
    const into = resolve(cwd, o.into);
    if (!listWorktrees(ctx.root).some((w) => samePath(w.path, into))) {
      throw new UsageError(`--into ${o.into.replace(/\\/g, '/')} is not a worktree of this repository; give the path accord new ticket --worktree printed; nothing was written`);
    }
    target = into;
  }
  if (ticket !== undefined) {
    const named = /^[^/\\]+$/.test(ticket) && ticket !== '.' && ticket !== '..';
    if (!named || !existsSync(join(target, 'accord', 'tickets', ticket + '.md'))) {
      throw new UsageError('--ticket ' + ticket.replace(/\\/g, '/') + ': there is no accord/tickets/' + ticket.replace(/\\/g, '/') + '.md');
    }
  }
  const abs = resolve(cwd, file);
  let bytes: Buffer;
  try {
    bytes = readFileSync(abs);
  } catch (err) {
    throw new UsageError(('cannot read ' + file + ': ' + (err instanceof Error ? err.message : String(err))).replace(/\\/g, '/'));
  }
  const inRepo = repoPath(ctx.root, abs);
  // R4: a saved report (accord/tickets/<id>/scout.md) is judged as it stands and asks for no candidate
  const result = judge(ctx, workingFacts(ctx.root), bytes.toString('utf8'), inRepo, ticket, inRepo === undefined || !SAVED_REPORT.test(inRepo));
  ctx.stdout.write(scoutLines(result));
  // Phase 9 D-03: the attempt is counted from the CLI's own store, keyed by the report file; a failing check ends with the next dispatch. A store that cannot be kept never changes the verdict.
  const failed = result.failures.length > 0;
  // R8, CONTEXT Ruling "a `skipped:` save is not an attempt": a failing report holding a `skipped:` line is saved, with the attempts already pending for its file, only when its check printed the ask line or it has no
  // `## Files` section; the decision is taken before `recordAttempt`, so this run adds no attempt (a changed file after the ask line would otherwise open a new ladder over the pending one). Any other failing report is refused.
  let refusedSkip = false;
  if (failed && o.save === true) {
    const report = parseScoutReport(bytes.toString('utf8'));
    if (report.skipped !== undefined) {
      let askLine = false;
      if (report.files !== undefined) {
        try {
          askLine = pendingLadder(ctx.root, abs, ticket).last?.kind === 'ask';
        } catch {
          askLine = false; // an unreadable store proves no ask line
        }
      }
      if (report.files === undefined || askLine) {
        ctx.stdout.write(report.files === undefined ? ACCEPTED_NO_FILES : ACCEPTED_AFTER_ASK);
        return saveReport(ctx, ticket as string, bytes, target, abs);
      }
      refusedSkip = true;
    }
  }
  const start = scoutStart(ctx.snapshot.config?.models);
  const outcome = !failed ? 'pass' : result.kinds.every((k) => k === 'candidate-unanswered') ? 'candidates' : 'fail';
  const judged = result.candidates === undefined ? undefined : { listed: result.candidates.listed.length, confirmed: result.candidates.confirmed, rejected: result.candidates.rejected };
  let step: LadderStep;
  let notKept: string | undefined;
  try {
    step = recordAttempt(ctx.root, { abs, bytes, outcome, start, ...(ticket === undefined ? {} : { ticket }), kinds: result.kinds, ...(judged === undefined ? {} : { candidates: judged }) });
  } catch (e) {
    // R2, review WR-01: with no readable or writable store the CLI cannot count, so a failing check ends the ladder at once with the ask line (a counted-looking retry would never reach 3); one line before it says why, and the exit code is the verdict's
    step = failed ? { kind: 'ask', repairs: 0 } : nextStep({ start, history: ['first'], outcome });
    notKept = ((e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '').replace(/\\/g, '/');
  }
  // the reason comes first, so the dispatch or ask line stays the last line the check printed
  if (notKept !== undefined) ctx.stdout.write('attempts not kept: ' + notKept + '\n');
  if (failed) {
    const line = ladderLine(step, result.candidates?.unanswered ?? 0);
    if (line !== undefined) ctx.stdout.write(line);
  }
  if (refusedSkip) ctx.stdout.write('not saved: the report holds skipped: and has a ## Files section, but its check did not print the ask line; nothing was written\n');
  if (failed) return 1;
  return o.save === true ? saveReport(ctx, ticket as string, bytes, target, abs) : 0;
}

/** The facts of `commit`: its tracked paths and its blobs, read in bounded batches. */
export function commitFacts(root: string, commit: string): Pick<ScoutFacts, 'tracked' | 'read'> {
  const tree = gitTreeAt(root, commit).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const byPath = new Map(tree.map((b) => [b.path, b]));
  return {
    tracked: tree.map((b) => b.path),
    read: (paths) => {
      const found: { sha: string; size: number }[] = [];
      const slots: number[] = [];
      paths.forEach((p, i) => {
        const blob = byPath.get(p);
        if (blob !== undefined) {
          found.push(blob);
          slots.push(i);
        }
      });
      const texts = readBlobs(root, found, 'commit ' + commit);
      const out: (string | undefined)[] = new Array<string | undefined>(paths.length).fill(undefined);
      slots.forEach((slot, k) => {
        out[slot] = texts[k];
      });
      return out;
    },
  };
}

/**
 * Why `accord approve <id>` must refuse a lane M ticket for want of a scout report, or undefined when it may go on. `missing` receives the names of the other repositories the report names whose clone
 * is not on this machine: their files are not judged, since an approval needs none of them, and the caller says they were not checked.
 */
export function scoutRefusal(ctx: CommandContext, id: string, missing?: string[]): string | undefined {
  const file = 'accord/tickets/' + id + '/scout.md';
  let text: string;
  try {
    text = readFileSync(join(ctx.root, 'accord', 'tickets', id, 'scout.md'), 'utf8');
  } catch {
    return (
      'cannot approve ' + id + ': ' + file + " is missing; save the scout's report there once accord scout check passes on it, " +
      'or write a line "skipped: <reason>" in it\n'
    );
  }
  if (parseScoutReport(text).skipped !== undefined) return undefined;
  const commit = hasLocalChanges(ctx.root, file) ? undefined : lastCommitOf(ctx.root, file);
  const facts = commit === undefined ? workingFacts(ctx.root) : commitFacts(ctx.root, commit);
  const result = judge(ctx, facts, text, file, undefined, false, missing);
  if (result.failures.length === 0) return undefined;
  const where = commit === undefined ? 'on the working tree, since it has uncommitted changes' : 'at commit ' + commit.slice(0, 12) + ', the commit that last changed it';
  return (
    'cannot approve ' + id + ': ' + file + ' fails accord scout check ' + where + ' and holds no line "skipped: <reason>"\n' +
    result.failures.map((f) => 'fail: ' + f + '\n').join('')
  );
}
