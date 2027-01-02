// CLI-04 command spine: every command is the same pipeline with a different middle — resolve the git
// root, load the snapshot, check the version pin, call one pure core function, print, return an exit
// code. argv, cwd, and both streams are injected, so a test drives the whole CLI in-process and
// nothing reaches `process.*` (STACK Decision 7). Exit codes follow STACK Decision 1: 0 pass,
// 1 lint/gate failure, 2 usage or environment error.
import { configPin, loadSnapshot } from '@accord-dev/accord-core';
import type { Lane, RepoSnapshot } from '@accord-dev/accord-core';
import { Argument, Command, CommanderError, Option } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { anchor } from './commands/anchor.js';
import { find } from './commands/find.js';
import { related } from './commands/related.js';
import { deferred } from './commands/deferred.js';
import { show } from './commands/show.js';
import { approve } from './commands/approve.js';
import { brief } from './commands/brief.js';
import type { BriefOptions } from './commands/brief.js';
import { audit } from './commands/audit.js';
import { commitCheck, commitMessage } from './commands/commit.js';
import { conventionsWrite } from './commands/conventions.js';
import { candidatesWrite, glossaryWrite, rulesWrite } from './commands/product-write.js';
import { pr, prReady, prUpdate } from './commands/pr.js';
import { prLink } from './commands/pr-link.js';
import { prLoop } from './commands/pr-loop.js';
import type { LoopOptions } from './commands/pr-loop.js';
import { prFeedback } from './commands/pr-feedback.js';
import { prReply } from './commands/pr-reply.js';
import { prRequest } from './commands/pr-request.js';
import type { RequestOptions } from './commands/pr-request.js';
import type { ReplyOptions } from './commands/pr-reply.js';
import { prReview } from './commands/pr-review.js';
import type { ReviewOptions } from './commands/pr-review.js';
import { prThreadFix } from './commands/pr-thread.js';
import { prWait } from './commands/pr-wait.js';
import { prWaitBot } from './commands/pr-wait-bot.js';
import { sliceOpen } from './commands/slice-tree.js';
import { taskClean, taskMerge, taskOpen } from './commands/task-tree.js';
import { waves } from './commands/waves.js';
import { budget } from './commands/budget.js';
import { ci } from './commands/ci.js';
import { debugPath } from './commands/debug.js';
import { configAreas, configCheck, configExplain, configGet, configSet, configUnset } from './commands/config.js';
import { gate } from './commands/gate.js';
import { hook, HOOK_EVENTS, hookRulesOnly, promptPrLines, wake } from './commands/hook.js';
import { hookEarly, isWake } from './commands/hook-early.js';
import { accordOff, accordOn } from './commands/off.js';
import { prAutoStart } from './commands/pr-auto-start.js';
import type { AutoStartState } from './commands/pr-auto-start.js';
import { init } from './commands/init.js';
import { lint } from './commands/lint.js';
import { newTicket } from './commands/new-ticket.js';
import { next } from './commands/next.js';
import { sessionNotice } from './commands/notice.js';
import { dashboardCommand } from './commands/dashboard.js';
import { coverageAreasCommand, coverageCheckCommand } from './commands/coverage.js';
import { diffPackage } from './commands/diff-package.js';
import { reviewRoundsCommand } from './commands/review-rounds.js';
import { reviewPackage } from './commands/review-package.js';
import { reposBaseline, reposSet, reposStatus } from './commands/repos.js';
import { recordClose, recordMark, recordRound, recordVerdict } from './commands/record.js';
import { round } from './commands/round.js';
import { scoutCheckCommand } from './commands/scout.js';
import { screenshots } from './commands/screenshots.js';
import { skills } from './commands/skills.js';
import { subject } from './commands/subject.js';
import { status } from './commands/status.js';
import { taskDone } from './commands/task-done.js';
import { trust } from './commands/trust.js';
import { testsBaseline } from './commands/tests-baseline.js';
import { testsSkipped } from './commands/tests-skipped.js';
import { drop } from './commands/drop.js';
import { archive } from './commands/archive.js';
import { cycleClose, cycleStart } from './commands/cycle.js';
import { gateDeletions } from './commands/gate-deletions.js';
import type { CycleCloseOptions, CycleStartOptions } from './commands/cycle.js';
import { checkAsked, pushUpgrade, upgrade } from './commands/upgrade.js';
import { worktreeCheck, worktreeClean, worktreeCleanLog, worktreeOpen, worktreePush, worktreeSync } from './commands/worktree.js';
import type { LineClass } from './commands/worktree.js';
import { loadClaimView, loadLight, loadNarrow, loadWithBranch, UsageError, withDefaultRef } from './load/fs.js';
import { withMergedClaims } from './load/merged-state.js';
import type { LightLoad, NarrowTarget } from './load/fs.js';
import { pinMessage, versionOnDisk } from './pin.js';
import { hookRoot, repoRoot } from './root.js';

export interface RunOptions {
  cwd: string;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  // Declared now although only the tracker adapter reads it, so adding that adapter does not reopen
  // this file or change the shape every test constructs.
  env?: NodeJS.ProcessEnv;
  stdin?: string; // only `hook` reads it (index.ts)
}

export interface CommandContext {
  root: string;
  snapshot: RepoSnapshot;
  // Checkout-only snapshot, set under 'claims': `show --approval` reads it, and a dependency counts as done on the
  // default branch (`snapshot.defaultRef`, BUG-LN-13 D-01), here only when no default ref resolves (BUG-LN-2 D-04).
  plain?: RepoSnapshot;
  /** Phase 08.9.2 D-08: this command's parse memo (kind, path and text to the parsed value), made by `preflight` and handed to every `loadSnapshot` of the command, a reload included; it is one command's locals, dropped with it. */
  memo?: Map<string, unknown>;
  /** Phase 08.9.2 D-08: the ticket statuses this command's loads read for their frontmatter only (the default `status` listing and `dashboard` set it), kept so a reload reads the same way. */
  frontmatterOnly?: readonly string[];
  /** Phase 08.9.2 Ruling-narrow: set by a narrow load only: every ticket id of accord/tickets/ (the snapshot holds only the target's neighbourhood), so a default-ref read takes them all, as the full load's does. */
  ids?: string[];
  /** ST-LN-63: the current branch of `root`, read once by the load (undefined name: git could not say; '' : detached); absent in light mode. */
  branch?: { name: string | undefined };
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  env: NodeJS.ProcessEnv;
  stdin?: string;
  /** Set only by the session hook's clean: it takes each line of the clean with the class that says where the line goes, so a typed clean prints every line. */
  routeClean?: (line: string, cls: LineClass) => void;
  /** The folder the session stands in, set only by the session hook's clean: a hook may act on a repository around that folder, and the clean keeps the folder that holds it. */
  sessionDir?: string;
  /** ST-LN-63: `core.sshCommand` per folder, filled by the first network git call of the run and kept across a reload. */
  ssh?: Map<string, string>;
  /** ST-LN-63: set by a light preflight (pick-up, `new ticket --worktree`); `fetchOrigin` finishes the full load from it and returns a context without it. */
  light?: LightLoad;
  /** BUG-LN-27: the ref each claimed ticket's records are read from (`loadClaimView`'s `claimRefs`), set under mode 'claims' only; `show --json` reads a claim at its tip when HEAD reaches none. Internal: no output carries it. */
  claimRefs?: Record<string, string>;
  /** Phase 8.1 D-18: the pin message of a run under the `report` pin check (only `accord audit`) whose pin differs from the running version; absent when the pin matches or the check refuses. */
  pinMismatch?: string;
  /** Phase 8.1 D-18: the pin the `report` pin check read (from the validated config, else the raw text); absent when config.yml names none or the check refuses. */
  pinned?: string;
}

/**
 * Phase 08.9.2 D-08: the ticket statuses `status` and `dashboard` read for their frontmatter only. `dropped` alone: no field of either command reads a dropped ticket's body (a dropped dependency is never done),
 * while a done archived ticket decides the `blockedBy` of every ticket that depends on it (plan 03, fallback R-A, taken for `archived`).
 */
const DISPLAY_FRONTMATTER_ONLY: readonly string[] = ['dropped'];

/** The `root` option of a hook's preflight: the accord repository around `cwd`; with none, preflight reads the git top-level and says why it cannot load. */
const hooked = (cwd: string): { root?: string } => {
  const root = hookRoot(cwd);
  return root === undefined ? {} : { root };
};

/**
 * Root, snapshot, pin — in that order, once per command (D-95, D-103). A repository with no `accord/`
 * folder throws the loader's own UsageError before the pin is ever consulted.
 */
function preflight(opts: RunOptions, mode: 'checkout' | 'stage' | 'claims' | 'light' = 'checkout', options: { pinCheck?: 'refuse' | 'report'; display?: boolean; only?: NarrowTarget; named?: boolean; picture?: 'repository'; root?: string } = {}): CommandContext {
  // `root` comes from the hook action alone, which may act on the repository around a nested one; every typed command reads its own git top-level.
  const root = options.root ?? repoRoot(opts.cwd);
  // Phase 08.9.2 Ruling-narrow: under the claim view `only` narrows the checkout and the claim-branch overlay to the target's neighbourhood.
  // Phase 15 D-17: `picture: 'repository'` is the dashboard's alone; status, next, show and audit keep the checkout as their base.
  const parts = mode === 'claims' ? loadClaimView(root, { ...(options.only === undefined ? {} : { only: options.only }), ...(options.picture === undefined ? {} : { picture: options.picture }) }) : undefined;
  // ST-LN-63: a light load keeps the parts it read, so a command that goes on to the full load does not read them twice.
  const lit = mode === 'light' ? loadLight(root) : undefined;
  // Phase 08.9.2 Ruling-narrow: `only` is the command of one ticket (a gate, the anchor): its target's neighbourhood is read, every other ticket by file name only. With the claim view the same `only` goes to `loadClaimView`; never with the light load.
  const narrow = options.only !== undefined && parts === undefined && lit === undefined ? loadNarrow(root, options.only, { stage: mode === 'stage', ...(options.named === true ? { named: true } : {}) }) : undefined;
  const read = parts === undefined && lit === undefined && narrow === undefined ? loadWithBranch(root, { stage: mode === 'stage' }) : undefined;
  const input = parts?.view ?? lit?.input ?? narrow?.input ?? (read as NonNullable<typeof read>).input;
  // Phase 08.9.2 D-08: one parse memo per command, handed to every load of it (view, checkout, default ref); it lives in this call's locals and on the context, never at module level.
  const memo = parts?.memo ?? narrow?.memo ?? new Map<string, unknown>();
  const listedIds = parts?.ids ?? narrow?.ids;
  // Phase 08.9.2 D-08: `display` is the status and dashboard path; a dropped ticket is read for its frontmatter only there, and by no other command.
  const frontmatterOnly = options.display === true ? DISPLAY_FRONTMATTER_ONLY : undefined;
  const loadOptions = frontmatterOnly === undefined ? { memo } : { memo, frontmatterOnly };
  const loaded = loadSnapshot(input, loadOptions);
  // ST-LN-63: the branch the load read, handed on so no command asks git for it again (none in light mode).
  const branch = parts?.branch ?? narrow?.branch ?? read?.branch;
  const plain = parts === undefined ? undefined : parts.checkout === parts.view ? loaded : loadSnapshot(parts.checkout, loadOptions);
  // D-94: a hard refusal, no flag and no environment variable that skips it. `config` is undefined
  // when config.yml is missing or failed the schema (D-31); those repositories must report their
  // schema findings through lint rather than a pin error, so the check is guarded rather than global.
  // D-18 (Phase 8.1): the `report` pin check is the second stated exception, beside `upgrade`: the pin is read here, before anything reads `snapshot.config`, from the validated config or, when this CLI's schema
  // refused it (a key a newer release added), from the raw text, and the message goes back on the context instead of being thrown. Only `accord audit` asks for it.
  let pinMismatch: string | undefined;
  let pinned: string | undefined;
  if (options.pinCheck === 'report') {
    pinned = loaded.config === undefined ? configPin(input.files['accord/config.yml']) : loaded.config.accord;
    pinMismatch = pinMessage(pinned, pkg.version, versionOnDisk());
  } else if (loaded.config !== undefined) {
    const message = pinMessage(loaded.config.accord, pkg.version, versionOnDisk());
    if (message !== undefined) throw new UsageError(message);
  }
  // BUG-LN-13 D-01: the default ref's records ride on the snapshot; `plain` stays the checkout.
  const withDefault = mode === 'claims' ? withDefaultRef(root, loaded, parts?.refs, memo, frontmatterOnly, listedIds) : loaded;
  // Phase 15 D-29: the dashboard also lists a merged ticket whose claim branch is gone, which only the default ref's records say.
  const snapshot = mode === 'claims' && options.picture === 'repository' ? withMergedClaims(withDefault) : withDefault;
  return { root, snapshot, memo, ...(listedIds === undefined ? {} : { ids: listedIds }), ...(frontmatterOnly === undefined ? {} : { frontmatterOnly }), ...(plain === undefined ? {} : { plain }), ...(branch === undefined ? {} : { branch }), ...(parts === undefined ? {} : { claimRefs: parts.claimRefs }), stdout: opts.stdout, stderr: opts.stderr, env: opts.env ?? {}, ssh: new Map(), ...(lit === undefined ? {} : { light: lit.parts }), ...(opts.stdin === undefined ? {} : { stdin: opts.stdin }), ...(pinMismatch === undefined ? {} : { pinMismatch }), ...(pinned === undefined ? {} : { pinned }) };
}

/**
 * The whole commander tree, exported so `packages/cli/test/skill-commands.test.ts` can walk the same
 * object the CLI runs (SKILL-08, RESEARCH.md Pitfall 2 Option A). A literal list of command names in
 * that test is exactly what the requirement forbids: a command added in a later phase would not appear
 * in it, and a skill could then name a command that does not exist without CI noticing.
 *
 * Two things have to be threaded in rather than closed over: `opts`, which `configureOutput` and every
 * `preflight` call read, and the mutable exit code, which each action assigns — hence `setCode` rather
 * than a return value, because commander actions do not return one to the parser.
 */
export function buildProgram(opts: RunOptions, setCode: (n: number) => void): Command {
  const program = new Command('accord')
    .description('check the accord folder in this repository')
    .exitOverride()
    .configureOutput({
      writeOut: (str) => {
        opts.stdout.write(str);
      },
      writeErr: (str) => {
        opts.stderr.write(str);
      },
    })
    .version(pkg.version);

  // The one command that cannot use `preflight`: that calls `loadFromFs`, whose `accordFiles` throws
  // `no accord/ folder in <root>` (load/fs.ts:38-41) before the pin is ever consulted — and `init` is the
  // command that creates that folder. The root is all it needs, so it resolves that itself. Registered
  // first because it is the first thing a user runs, and it takes no options at all (D-134).
  program
    .command('init')
    .description('write the accord contract into this repository, skipping every path that exists')
    .action(() => {
      setCode(
        init({ root: repoRoot(opts.cwd), stdout: opts.stdout, stderr: opts.stderr, env: opts.env ?? {} }),
      );
    });

  program
    .command('lint')
    .description('report every finding in the accord folder')
    .option('--json', 'print the LintResult object instead of text')
    .option('--base <rev>', "the revision the change merges into, for the size cap of the product text (default: the default branch's tip)")
    .action((options: { json?: boolean; base?: string }) => {
      setCode(lint(preflight(opts), options));
    });

  // Every `gate` subcommand routes through the same preflight the lint action uses, so the pin check is never
  // conditional on which gate was asked for (D-95).
  const gates = program.command('gate').description('run one gate against one ticket, or the check of the tickets a branch deletes');
  // The light load: the pin is checked, and what is protected is read from git at the base, never from a ticket of the working tree.
  gates
    .command('deletions')
    .description('report every ticket the branch deletes that was approved or done at the base and was not dropped there')
    .option('--base <rev>', "the revision the change merges into (default: the default branch's tip); only the ticket at this revision decides")
    .action((options: { base?: string }) => {
      setCode(gateDeletions(preflight(opts, 'light'), options));
    });
  for (const which of ['ready', 'plan', 'done'] as const) {
    const command = gates
      .command(which + ' <id>')
      .description('report whether the ticket passes the ' + which + ' gate')
      .option('--json', 'print the GateResult object instead of text');
    // Phase 15 D-31: only Done is slice-aware; Ready and Plan judge the whole ticket.
    if (which === 'done') command.option('--slice <n>', "judge only slice <n> of the plan's slices (its covers: criteria); the last slice judges them all, and so does any slice whose branch holds a later slice's task in the ledger; auto is slice 1 for a plan of two or more slices, else no restriction");
    if (which === 'done') command.option('--pr <n>', "with --slice auto: the pull request number, mapped to its slice through the ledger's `- slice <n> pr #<N>` line (CI's refs/pull/<N>/merge is read when it is not given); a number no line names, or two slices name, keeps the first slice");
    // `--base` also compares the rules a ticket names with the revision the pull request merges into: its tip, not the merge base.
    if (which === 'done') command.option('--base <rev>', "also compare the business rules the ticket names with this revision, the tip of the branch the pull request merges into (not the merge base): a rule changed there after the ticket's review fails as it does at HEAD; a revision git cannot resolve is a warning and compares nothing");
    command
      .action((id: string, options: { json?: boolean; slice?: string; base?: string; pr?: string }) => {
        // Each gate reads the ticket, its epic and its dependencies; every other ticket is known by file name only. Done alone holds the report against the `@test:` tags of every ticket, so it asks the load
        // (`named`) for the tags of the others too: without them it names a case another ticket traces as untraced.
        setCode(gate(preflight(opts, 'checkout', { only: id, ...(which === 'done' ? { named: true } : {}) }), which, id, options));
      });
  }

  program
    .command('approve <id>')
    .description("record the owner's approval of a lane ticket as approved_hash")
    .action((id: string) => {
      setCode(approve(preflight(opts), id));
    });

  program
    .command('task-done <id> <task>')
    .description('record a plan task as done when the test report shows its verify cases passed; with the plan stage off, task 1 is the whole ticket')
    .option('--test <pair>', 'with the plan stage off: ac-<n>=<test id>, once per scenario', (value: string, previous: string[]) => [...previous, value], [])
    .action((id: string, task: string, options: { test: string[] }) => {
      setCode(taskDone(preflight(opts), id, task, options.test));
    });

  program
    .command('brief <id> [task]')
    .description(
      "print the ticket and one plan task: the brief an executor receives; from 0.6.0 it names the task's report file and clears that task's old report; with --fix, the brief of the executor that fixes the findings in a file",
    )
    .option('--fix <file>', 'build the brief of a fix: the ticket, the findings in <file>, the conventions, and the lines accord writes; no task number needed')
    .option('--out <file>', 'write the brief to <file> in the report folder (.accord-reports/<id>/, git-ignored), UTF-8 with no byte order mark, and print its path')
    .option('--test-only', 'with --fix: end the brief with the Test only line, so the executor commits the reproduction test alone')
    .action((id: string, task: string | undefined, options: BriefOptions) => {
      setCode(brief(preflight(opts), id, task, options, opts.cwd));
    });

  program
    .command('waves <id>')
    .description('print the plan tasks left to build in waves that may run in parallel, and the parallel cap')
    .action((id: string) => {
      setCode(waves(preflight(opts), id));
    });

  program
    .command('review-package <id>')
    .description("print the commits, stat, and diff a reviewer reads, then the ruleset, the story's epic block, the default branch's conventions and the branch's own change to them")
    .option('--base <ref>', "the commit or branch the work started from (default: the plan's baseline:; with the plan stage off, the default branch)")
    .option('--security', 'print the security package: the checklist, the security triggers and only the hunks they match')
    .option('--round <n>', 'with --security or --lens: the package of the n-th ## Round section of review.md')
    .option('--lens <name>', "with --round: the package of that round's range with only that lens")
    .option('--out <file>', 'write the package to <file> in the report folder (.accord-reports/<id>/, git-ignored), UTF-8 with no byte order mark; stdout then prints the Head line and the file path')
    .action((id: string, options: { base?: string; security?: boolean; round?: string; lens?: string; out?: string }) => {
      setCode(reviewPackage(preflight(opts), id, options));
    });

  program
    .command('diff-package [base] [head]')
    .description("print the review package of the changes from <base> to <head>, for a review of code accord did not build, with the reviewers to dispatch and the default branch's conventions when the pull request is this repository's")
    .option('--security', 'print the security package: the checklist, the security triggers and only the hunks they match')
    .option('--pr <url>', "the pull request's link, from gh pr view's url field: the CLI tells whether it belongs to this repository; with no <base> and <head> it prints where to fetch its commits from")
    .option('--out <file>', 'write the package to <file> in the report folder (.accord-reports/_diff/, git-ignored), UTF-8 with no byte order mark; stdout then prints the changed-line count, the file path and the reviewers to dispatch')
    .action((base: string | undefined, head: string | undefined, options: { security?: boolean; pr?: string; out?: string }) => {
      setCode(diffPackage(preflight(opts), base, head, options));
    });

  program
    .command('review-rounds <file>')
    .description("print the round of a pull request review and the base of a closing round, from the JSON `gh api repos/<owner>/<repo>/pulls/<n>/reviews --paginate --slurp` writes: counts the reviews carrying the review marker, lists each, and prints the marker line to post")
    .requiredOption('--head <ref>', "the pull request's current head, from gh pr view's headRefOid")
    .option('--out <file>', "write the counted reviews' text to <file> in the report folder (.accord-reports/_diff/, git-ignored) for the thread reviewer; stdout then prints the file path")
    .action((file: string, options: { head: string; out?: string }) => {
      setCode(reviewRoundsCommand(preflight(opts), file, opts.cwd, options));
    });

  program
    .command('round <id>')
    .description('print the next review round, its cap and the fix executor model, or the stop or refusal; --plan counts plan critique rounds, --approach approach critique rounds')
    .option('--plan', 'count the plan critique rounds in plan-review.md')
    .option('--approach', 'count the approach critique rounds in approach-review.md')
    .action((id: string, options: { plan?: boolean; approach?: boolean }) => {
      setCode(round(preflight(opts), id, options));
    });

  const record = program.command('record').description("write the rounds of a ticket's records from an agent's reply, so no session types the round grammar");
  record
    .command('round <id> <reply>')
    .description(
      "append the next round to the ticket's record from the agent's reply file: approach-review.md (--approach) or plan-review.md (--plan) from the critic's reply, review.md (no kind flag) from a reviewer's; a reply the record grammar rejects, or one that holds a heading, a verdict, a Ruling or a version line, is refused with its line and nothing is written; from 0.24.0 a Nice finding is left out",
    )
    .option('--plan', 'write plan-review.md')
    .option('--approach', 'write approach-review.md')
    .option('--final', 'review: head the round (final review)')
    .option('--lens <name>', 'review: the lens the reply was recorded for; from 0.24.0 each finding of it ends  - lens: <name>, and --lens security writes Security: lens security ran')
    .option('--append', "add the reply to the record's last round (the security reviewer's or a team lens's reply, or the security critic's) instead of starting one")
    .option('--head <sha>', "review: the commit the round reviewed, verified by git; HEAD of this checkout when it is not given")
    .action((id: string, reply: string, o: { plan?: boolean; approach?: boolean; final?: boolean; lens?: string; append?: boolean; head?: string }) => {
      setCode(recordRound(preflight(opts), opts.cwd, id, reply, o));
    });
  record
    .command('mark <id> <ref> <answer...>')
    .description(
      "write one answer on one finding of the ticket's record, so no session types the record grammar: <ref> is <round>.<number> of the last cycle (--cycle <k> names another), the record is review.md, or plan-review.md (--plan) or approach-review.md (--approach); the answers are fixed [<sha>] (review: the commit and the places come from the newest fix report under .accord-reports/<id>/ that lists the finding, or from the sha and --checked), deferred (--failing-case <case>, and its line under ## Deferred in the ledger), unverified <reason>, does-not-hold <path>:<line>, accepted-risk <why> (and its Ruling under ## Rulings), ambiguous ac-<n> <reading>, judge holds | unclear | drop <path>:<line> <evidence>, addressed <path>:<line>, not-addressed <path>:<line>, owner <words>, class patch | plan-gap | intent-gap, and on a plan or approach record withdrawn (a critic's withdrawn:), repeated-as <r>.<n> (the later finding that repeats this one, which carries a risk on) and open <words> (the owner keeps the finding open); the record is read back before it is written, an accepted risk on a data-loss or security finding is refused, and a ticket claimed before an answer's release is refused that answer with the answers it has",
    )
    .option('--plan', 'mark plan-review.md')
    .option('--approach', 'mark approach-review.md')
    .option('--cycle <k>', 'the cycle the finding is in (the last one when absent)')
    .option('--failing-case <case>', 'deferred and accepted-risk: the case that fails, written on the ledger line (the text of the finding when absent)')
    .option('--checked <places>', 'fixed: the places the fix checked, <path>[:<line>], ..., instead of the places the fix report lists for the finding')
    .action((id: string, ref: string, answer: string[], o: { plan?: boolean; approach?: boolean; cycle?: string; failingCase?: string; checked?: string }) => {
      setCode(recordMark(preflight(opts), id, ref, answer, o));
    });
  record
    .command('verdict <id> <verdict> [words...]')
    .description("write the last line of the ticket's record, verdict: converged or verdict: accepted-by-owner \"<the owner's words>\": review.md, or plan-review.md (--plan) or approach-review.md (--approach); refused when the last round already has a verdict, and for converged in a review while a Must is open (a ticket claimed from 0.40.0), and nothing is written")
    .option('--plan', 'write plan-review.md')
    .option('--approach', 'write approach-review.md')
    .action((id: string, verdict: string, words: string[], o: { plan?: boolean; approach?: boolean }) => {
      setCode(recordVerdict(preflight(opts), id, verdict, words, o));
    });
  record
    .command('close <id> <words...>')
    .description("write the ## Closed <words> line that ends a cycle of plan-review.md (--plan) or approach-review.md (--approach), read back before it is written; a review record has none")
    .option('--plan', 'close plan-review.md')
    .option('--approach', 'close approach-review.md')
    .action((id: string, words: string[], o: { plan?: boolean; approach?: boolean }) => {
      setCode(recordClose(preflight(opts), id, words, o));
    });

  program
    .command('budget <id>')
    .description('print whether a lane R ticket is within its timebox and token budget since its claim commit, or stop: ask owner, and the Spent line its research record states')
    .action((id: string) => {
      setCode(budget(preflight(opts), id));
    });

  // Phase 10 D-14, 10-ac-23: the CI wait verify ran by hand, as one background command.
  program
    .command('ci <id>')
    .description("wait with gh for the workflow runs on the ticket's commit (HEAD, or --commit <sha>) and print one last line: ci: passed <sha>: <n> runs, ci: failed <sha>: <workflow names>, or ci: not checked: <reason> (no run within ten minutes, a run still going thirty minutes after it appeared, no workflow other than accord's), each with exit 0; ci: unavailable: <reason> with exit 2 when gh is missing, not logged in or failed five polls in a row; reads only and writes nothing to GitHub, the repository or the ticket")
    .option('--commit <sha>', 'the commit whose runs are waited for, as a hexadecimal id (default HEAD)')
    .option('--required', "instead of waiting, read once whether the accord check is a merge gate and print one line: accord check required: yes|no|not checked (<reason>); branches must be up to date: yes|no|not checked (<reason>), from gh run view, gh repo view and three plain gh api reads (verify-ci.md's Required check); a read that fails is not checked, never no; exit 0")
    .option('--with-accord', 'also wait for the workflow named in .github/workflows/accord.yml, which is left out by default because its run on the commit it gates is red by construction')
    .option('--only-accord', "wait for the accord workflow's run alone, judge it by its jobs and end with accord check on <sha>: passed, failed: <rule ids> or not checked: <reason>, a failed run's id on a run: line before it and a refusal that has no rule id quoted after the ids or in place of them")
    .action((id: string, o: { commit?: string; withAccord?: boolean; required?: boolean; onlyAccord?: boolean }) => {
      setCode(ci(preflight(opts, 'light'), id, o));
    });

  // D-95: `new ticket` is deliberately *not* exempt from the pin. The ticket template changes between
  // versions, so scaffolding from a template the repository is not pinned to is exactly the split
  // PITFALLS section 11 describes — the same shared preflight therefore stops it before any path is
  // constructed and before any byte is written. `--type` picks the template and `--lane` picks the lane
  // variant; `--title` sets the title (ST-LN-83 D-03), and there is no `feature` subcommand — the one in docs/design.md section 7 died with
  // the features/ folder.
  program
    .command('new')
    .description('scaffold a document a human then fills in')
    .command('ticket [id]')
    .description("write accord/tickets/<id>.md from the active profile's template, or the lane template under --lane, filling nothing in; the id is assigned when config.yml holds people")
    .addOption(
      new Option('--type <type>', 'which template to render')
        .choices(['epic', 'story', 'bug'])
        .default('story'),
    )
    .addOption(new Option('--lane <lane>', 'write a lane ticket (S, M, L, P, or R: research)').choices(['S', 'M', 'L', 'P', 'R']))
    .option('--title <text>', "the ticket's title, one line; required with --lane S or --lane M (and with --queue), so the similar tickets can be checked")
    .option('--worktree', 'write the ticket in its own new worktree on its claim branch, commit and push it, then run setup there')
    .option('--queue', "write the draft on a backlog branch off origin's default branch from a temporary worktree and push it, without touching this checkout")
    .option('--note <line>', 'with --queue: one line of the queued idea under ## Intent, up to four; repeat the option', (line: string, previous: string[]) => [...previous, line], [] as string[])
    .option('--related <ids>', 'the ticket ids this request continues or builds on, comma-separated, or none')
    .option('--split <file>', 'an epic and its stories from a split file, in one step: use with --type epic --lane L, and --queue to put all of them in one commit on one backlog branch')
    .option('--change <word>', "the kind of change, one word of config.yml's branch_types (feat, fix, ...), written as the ticket's change:; a branch template with {type} needs it")
    .option('--tracker <key>', "the tracker issue this ticket works on: a Linear or Jira key, or a GitHub issue number; written as the ticket's tracker: value for tracker.adapter")
    .option('--no-dup-check', 'create without checking for similar tickets, which is also how a script passes the --title that --lane S or --lane M needs; for scripts and tests, never for a request a person made')
    .action((id: string | undefined, options: { type: 'epic' | 'story' | 'bug'; lane?: Lane; worktree?: boolean; title?: string; queue?: boolean; note?: string[]; related?: string; dupCheck?: boolean; split?: string; change?: string; tracker?: string }) => {
      setCode(newTicket(preflight(opts, options.worktree === true || options.queue === true ? 'light' : 'checkout'), id, options, opts.cwd));
    });

  // D-121: the same `preflight` every other repository-reading command uses, so the pin check and the
  // `config.yml` requirement come for free and in the right order — root, snapshot, pin — before any path
  // is composed. Chained like `new ticket`, which means `.command('sync')` returns the *child*: if `skills`
  // ever gains a second subcommand this must switch to the `gates` local-variable form above.
  program
    .command('skills')
    .description('manage the accord skill copies in this repository')
    .command('sync')
    .description('write every skill this config declares into .claude/skills/ and .agents/skills/')
    .action(() => {
      setCode(skills(preflight(opts)));
    });

  const tests = program.command('tests').description('manage the test policy records');
  tests
    .command('baseline')
    .description('write accord/tests-baseline.txt from the untraced cases in the report, once; with --from-default-branch, add the untraced cases that came with the default branch')
    .option('--from-default-branch', 'list the untraced cases whose test files this branch does not change; with --yes append them under a "# from the default branch" line, on this branch, or under tests.baseline: strict on a new branch of origin' + "'" + 's default branch')
    .option('--include-unmapped', 'with --from-default-branch: also append the untraced cases whose class name is no file of this repository; pass it only after the owner checked that none is a test this branch added')
    .option('--yes', "with --from-default-branch: write the listed cases; pass it only on the owner's yes")
    .action((o: { fromDefaultBranch?: boolean; includeUnmapped?: boolean; yes?: boolean }) => {
      setCode(testsBaseline(preflight(opts), o));
    });
  tests
    .command('skipped')
    .description('print every case the test report records as skipped, with the operating system it ran on')
    .action(() => {
      setCode(testsSkipped(preflight(opts)));
    });

  // Phase 10.1.1 D-03, D-04: the check that a reviewer reply covers every file its diff-package lists
  const coverage = program.command('coverage').description('check that a reviewer reply covers the files of its package');
  coverage
    .command('check <reply>')
    .description('check that the reply opens with a Coverage: block naming every file the package lists under ## Coverage; exit 1 names the missing files and the next step')
    .requiredOption('--package <file>', 'the package accord diff-package --out wrote, a file directly in .accord-reports/_diff/')
    .option('--area <prefix>', 'check only the files under this folder prefix (ending in /) or this one file; repeat the option for each prefix of the area', (value: string, previous: string[]) => [...previous, value], [] as string[])
    .action((reply: string, o: { package: string; area: string[] }) => {
      setCode(coverageCheckCommand(preflight(opts), reply, opts.cwd, { package: o.package, area: o.area }));
    });

  coverage
    .command('areas <prefix...>')
    .description('for a package over about 1500 changed lines, reviewed one area at a time: print each area (a folder prefix ending in /, or one changed file) with its file count, and exit 1 naming every required file that lies in no area')
    .requiredOption('--package <file>', 'the package accord diff-package --out wrote, a file directly in .accord-reports/_diff/')
    .action((prefixes: string[], o: { package: string }) => {
      setCode(coverageAreasCommand(preflight(opts), opts.cwd, { package: o.package }, prefixes));
    });

  const scout = program.command('scout').description('check a scout report');
  scout
    .command('check <file>')
    .description("check a scout report's citations and logged absence searches against the files git tracks, and print its lane numbers")
    .option('--ticket <id>', "leave that ticket's own files and listed research records out of every search")
    .option('--save', "after a passing check, copy the report to accord/tickets/<id>/scout.md (needs --ticket), commit that one path with the subject accord subject scout <id> prints and push the ticket's branch without force; a saved report is never replaced")
    .option('--into <path>', 'with --save: the ticket worktree accord new ticket --worktree printed, when the command runs in another checkout')
    .action((file: string, o: { ticket?: string; save?: boolean; into?: string }) => {
      setCode(scoutCheckCommand(preflight(opts), file, opts.cwd, o.ticket, { ...(o.save === true ? { save: true } : {}), ...(o.into === undefined ? {} : { into: o.into }) }));
    });

  program
    .command('drop <id>')
    .description("put the ticket file, set to dropped with its reason, on a new branch, drop/<id> or the name the branch: template gives it, from origin's default branch and push it, printing the pull request to open")
    .option('--reason <reason>', 'why the ticket is dropped; replaces the ## Dropped section')
    .option('--rejected', "also add 'Rejected: <title> — <reason>' to accord/product/conventions.md in the drop commit; pass it only on the owner's yes")
    .action((id: string, o: { reason?: string; rejected?: boolean }) => {
      setCode(drop(preflight(opts), id, o));
    });

  program
    .command('archive')
    .description("move every finished ticket of origin's default branch, with its folder, into accord/archive/ on a new branch archive/<YYYYMMDD> (with -<initials> for a person with a people entry) and push it as renames only, printing each ticket moved or held and the branch to open a pull request from")
    .option('--dry-run', 'print what would move and what is held, and write and push nothing')
    .option('--finished <id>', 'only say whether that ticket was finished at --base, by the rule that picks the tickets to archive (exit 0 finished, 1 not, 2 unreadable), and write and push nothing')
    .option('--base <rev>', 'the revision --finished judges the ticket at')
    .action((o: { dryRun?: boolean; finished?: string; base?: string }) => {
      setCode(archive(preflight(opts), o));
    });

  const cycleGroup = program.command('cycle').description('start or close a cycle of accord/cycles/ (a team-chosen window of goal epics) as one reviewable pull request');
  cycleGroup
    .command('start <name>')
    .description("start the cycle <name> on a new branch cycle/<name> cut from origin's default branch and push it: one commit that adds accord/cycles/<name>.md with the name, the days and the goal epics, after the file as it would read is linted; prints cycle:, branch:, base: and title: lines")
    .option('--start <date>', 'the first day of the cycle, YYYY-MM-DD')
    .option('--end <date>', 'the last day of the cycle, YYYY-MM-DD')
    .option('--goal <id>', 'a goal epic of the cycle; once per goal', (value: string, previous: string[]) => [...previous, value], [])
    .action((name: string, o: CycleStartOptions) => {
      setCode(cycleStart(preflight(opts), name, o));
    });
  cycleGroup
    .command('close <name>')
    .description("close the cycle <name> on a new branch cycle/<name>-close cut from origin's default branch and push it, with one answer for every goal (--done, --carry or --drop <id>=<reason>): a goal done gets status: closed, a goal dropped is marked dropped, a goal carried is added to the next cycle's file, the cycle's file gets its ## Report, and the finished tickets (the closed and dropped goals with their finished children) move to accord/archive/ as renames only in a second commit; prints closed:, carried:, dropped:, unfinished under dropped, next cycle:, moved:, held:, report:, branch:, base: and title: lines")
    .option('--done <ids...>', 'the goal epics of the cycle that are done')
    .option('--carry <ids...>', 'the goal epics that go on in the next cycle (needs --next); no ticket is edited or moved')
    .option('--drop <id=reason>', 'a goal epic that is dropped, with its one-line reason; once per goal', (value: string, previous: string[]) => [...previous, value], [])
    .option('--next <name>', 'the cycle the carried goals are added to (a new one needs --next-start and --next-end)')
    .option('--next-start <date>', 'the first day of a new next cycle, YYYY-MM-DD')
    .option('--next-end <date>', 'the last day of a new next cycle, YYYY-MM-DD')
    .option('--dry-run', 'print every line a real close prints and the report it would write, and write and push nothing')
    .action((name: string, o: CycleCloseOptions) => {
      setCode(cycleClose(preflight(opts), name, o));
    });

  // ST-LN-50 D-06: the subject of a commit accord writes, rendered from the team's template, so skills never carry a literal one.
  program
    .command('subject <name> <id> [tail...]')
    .description('print the commit subject for a kind (claim, plan_ready, plan_round, approach_round, intent, ticket_understood, ticket_question, scout, drop, rebind, ruleset_backfill, queue, people, conventions, product, archive, cycle, slice_start, slice_pr) and a ticket id, from commits.subjects; for people the second argument is the email of the people entry, for conventions the UTC date of the conventions branch, for product the whole branch name of a product write, for archive the whole branch name of an archive move, for cycle the whole branch name of a cycle write (cycle/<name> or cycle/<name>-close); a tail, such as a round count, follows after one space (slice_start takes the tail slice <n> start, slice_pr the tail slice <n> pr #<N>)')
    .action((name: string, id: string, tail: string[]) => {
      setCode(subject(preflight(opts), name, id, tail));
    });

  // Phase 8.1 D-04, D-05: the commit-message rule a team sets in `commits.message`, checked before a commit is made.
  const commit = program.command('commit').description("check a commit message against the team's commit rule (commits.message in accord/config.yml)");
  commit
    .command('check <file>')
    .description('read the first line of a commit message file and judge it against commits.message: exit 0 when it passes or no rule is set, exit 1 naming the rule and a message that passes, exit 2 when the file cannot be read or the configured pattern is not in force; the Revert "<text>" exemption applies here as at the gates; merge commits are exempt at the gates only')
    .action((file: string) => {
      setCode(commitCheck(preflight(opts), file, opts.cwd));
    });
  commit
    .command('message <id>')
    .description("run the team's commits.message.command, only after accord trust allowed it, with the ticket in its environment (ACCORD_TICKET, ACCORD_TICKET_FILE, ACCORD_BASE_REF, ACCORD_ROOT): its first output line is the subject and the rest the body; write the message to a file under .git and print message-file: <path> for git commit -F, then judge it against commits.message like commit check (exit 1 naming the rule); an untrusted script is never run (exit 2 naming accord trust), and a failing, slow, oversized or empty one is exit 2 with no file")
    .action((id: string) => {
      setCode(commitMessage(preflight(opts), id));
    });

  // Phase 8.1 D-01, D-03: the title and the body file of a ticket's pull request, from the team's template and what the ticket knows; `gh pr create` itself stays in the skills.
  // Phase 15 D-22: `pr` is a group so `pr wait <id>` can sit beside the body builder; `accord pr <id>` still means `accord pr build <id>`.
  const prGroup = program.command('pr').description("a ticket's pull request: build writes its title and body file (the default: accord pr <id>), wait follows it until it merged, closed, got feedback or a failed check, or the limit passed, ready marks a slice's pull request ready once the earlier slices of other repositories merged, thread-fix records a review thread's fixed answer in the ledger once its commit is on the pull request's branch, link points a slice at the pull request that holds its commits, feedback reads everything that stands on a pull request into one quoted file, reply answers an item of it: posted, or held for your yes, as review.post says, request opens one round of a bot's review loop, loop says whether that loop is over and what it did, auto-start turns the automatic start off or on for you in this clone");
  prGroup
    .command('build <id>', { isDefault: true })
    .description("write the body file of a ticket's pull request from the repository's PR template with every heading kept and the ticket's id, title, Intent, criteria and test evidence filled in, and print title: <title>, body-file: <path>, create: gh pr create ..., template: <path>, and one remaining: <heading> line per section left for you to write; when such a section is left, title:, body-file: and create: wait until a judge checked the sentences you wrote there (--check, then --checked) and a check: line says so; the skill then runs the create: line")
    .option('--slice <n>', "the pull request of slice <n> of the plan's slices: the title ends (slice <n> of <m>) and the body opens with Slice <n> of <m>, the criteria that slice delivers and its measured size")
    .option('--check', "read the body file as you edited it and write the claims file: the sentences you wrote under the remaining headings, numbered, for one fresh accord-judge to check against the code; prints claims: <path> and hash: <hash>; never rewrites the body file")
    .option('--checked <reply>', "the judge's reply file: when the body's claims are the ones --check wrote and every claim holds with a path:line, record the check and print title:, body-file: and create:; otherwise print one refused: line per claim to fix or remove, exit 1")
    .option('--update', "instead of building a body: read the open pull request of the ticket's branch (the slice's with --slice) with gh, make accord's marked block current and send only that span back with gh pr edit; needs this checkout at the pull request's head (else refused: ... push first, exit 1); the sentences you wrote in the body need a recorded check at this head (else claims: and check: are printed and nothing is sent, then --update --checked <reply> sends); prints updated: #<n> block at <sha>")
    .action((id: string, o: { slice?: string; check?: boolean; checked?: string; update?: boolean }) => {
      if (o.update === true) {
        if (o.check === true) throw new UsageError('--update does not take --check: it writes the claims file itself when the sentences on the pull request need a check; then run it again with --checked <reply>');
        setCode(prUpdate(preflight(opts), id, { ...(o.slice === undefined ? {} : { slice: o.slice }), ...(o.checked === undefined ? {} : { checked: o.checked }) }, opts.cwd));
        return;
      }
      setCode(pr(preflight(opts), id, o, opts.cwd));
    });
  prGroup
    .command('ready <id>')
    .description("mark the pull request of a slice ready for review (gh pr ready, aimed at the other repository for a slice built there) only when every earlier slice built in another repository has a merged pull request: it prints ready: #<n>, ready: #<n> (already), or held: slice <n> waits for <repository> slice <k> (#<pr>) with exit 1 and changes nothing; without --slice it is the claim branch's pull request; merges, closes and comments on nothing")
    .option('--slice <n>', "slice <n> of the plan's slices")
    .action((id: string, o: { slice?: string }) => {
      setCode(prReady(preflight(opts), id, o));
    });
  prGroup
    .command('wait <id>')
    .description("follow a ticket's pull request with gh, asking every 45 seconds and running no model, and end on the first of: merged, closed, new feedback from a collaborator, a failed check, or the limit (pr.wait_minutes); the last line printed is pr-wait: <merged|closed|feedback|ci-failed|limit> ...; reads only, writes nothing; exit 2 when gh is missing or not logged in or no pull request has the ticket's branch; with --bot it waits instead for that bot's review of the head of the open round of accord pr request, reads with REST only and finishes the round in accord's record: the last line is pr-wait: <bot-review|bot-clean|bot-failed|merged|closed|limit> ..., a failed check does not end it, no word of the review is printed, and exit 2 also when no round is open")
    .option('--bot <name>', 'wait for the review of this bot, copilot or the account name of another one')
    .option('--pr <n>', "with --bot: the slice's pull request; without it the lowest open one with an open round")
    .action((id: string, o: { bot?: string; pr?: string }) => {
      if (o.bot === undefined) {
        if (o.pr !== undefined) throw new UsageError('--pr goes with --bot: without it the wait follows every pull request of the ticket');
        setCode(prWait(preflight(opts), id));
        return;
      }
      setCode(prWaitBot(preflight(opts), id, { bot: o.bot, ...(o.pr === undefined ? {} : { pr: o.pr }) }));
    });
  prGroup
    .command('thread-fix <id>')
    .description("record a review thread's fixed answer in the ticket's ledger (a '- thread #<n> <ref>: fixed in <sha12> on <branch>' line under '## Thread answers') only when the fix commit is on the pull request that carries the thread (an ancestor of the commit GitHub holds at its tip, on neither the default branch nor the branch it is stacked on, and after the commit the comment was made on): it reads the pull request with gh, writes nothing to GitHub, and exits 1 with the steps that move the fix when the commit is not on that branch")
    .requiredOption('--pr <n>', 'the pull request that carries the thread')
    .requiredOption('--thread <link>', "the comment's link https://github.com/<owner>/<repo>/pull/<n>#<ref>, whose pull request is --pr and whose ref is discussion_r<digits>, issuecomment-<digits> or pullrequestreview-<digits>")
    .requiredOption('--commit <sha>', 'the commit that fixes the thread')
    .action((id: string, o: { pr: string; thread: string; commit: string }) => {
      setCode(prThreadFix(preflight(opts), id, o));
    });

  prGroup
    .command('feedback <pr>')
    .description("read every review, inline review thread and conversation comment of a pull request (a number of this repository, or its https://github.com/<owner>/<repo>/pull/<n> link) with gh into one quoted file that names who wrote each, its state and its link; prints pull request:, reviews:, items:, threads: and file: lines and no text of any comment; needs no ticket and writes nothing to GitHub; exit 2 with pr feedback: not read (<why>) and no file when any page cannot be read")
    .requiredOption('--out <file>', 'the name of the file, written to the report folder (.accord-reports/_diff/, git-ignored): a bare name, never a path')
    .option('--unasked', 'for a run nobody typed: the file holds the items of the owner, members, collaborators and Copilot, and those of anybody else stand as counts without their text')
    .option('--round', "the file holds one round of the bot review loop alone: the threads the bot's review opened, its summary text as one item, and under ## Declined before each item the loop declined with its reason")
    .action((pr: string, o: { out: string; unasked?: boolean; round?: boolean }) => {
      setCode(prFeedback(preflight(opts), pr, o));
    });

  // a person's own switch, so it takes no `preflight`, as `off` takes none: it works whatever the repository pins, and reads and writes one marker in the git folder
  prGroup
    .command('auto-start')
    .description('off: a session in this clone names the pull requests that wait and starts none, in every worktree of it; on: the start is back, as far as review.auto_start of the team allows one; writes or removes only a marker in the git common folder, and no file git tracks')
    .addArgument(new Argument('<state>', 'off or on').choices(['off', 'on']))
    .action((state: AutoStartState) => {
      setCode(prAutoStart({ root: repoRoot(opts.cwd), stdout: opts.stdout, stderr: opts.stderr }, state));
    });

  prGroup
    .command('reply <id>')
    .description("answer feedback on a ticket's pull request: it reads the item again with gh, then posts the reply or keeps it for the owner's yes, as review.post of the default branch says; one thread a call, answered in the thread, or items without a thread, answered in one comment; prints posted: <link>, held: <key> (<why>), already posted: <link>, refused: <why> (exit 1, nothing sent) or unavailable: <why> (exit 2, the text stays held); with --held it lists the held replies, with --held --owner-yes sends them in the order they were made, with --discard takes out the ones the owner rejects and prints discarded: <kind> <link>, and with --holds-no-point records a summary of a loop's bot that gets no reply; nothing is written to any repository but origin's and those declared under repos: on the default branch")
    .requiredOption('--pr <n>', 'the pull request the feedback is on: its number, or the link of a pull request of a repository declared under repos:')
    .option('--item <key...>', 'the key: line of each item answered, as accord pr feedback writes it')
    .option('--kind <kind>', 'fixed, declined, question or answer; only a fixed reply can go out without a yes')
    .option('--body <file>', 'the file holding the text of the reply')
    .option('--commit <sha>', 'with --kind fixed: the commit that fixes it, recorded by accord pr thread-fix and named in the text')
    .option('--held', 'the held replies of the pull request instead of a new one')
    .option('--owner-yes', 'the owner saw this text and said yes')
    .option('--discard <item...>', 'takes out the held replies that answer these links, keys or refs, as the owner rejected them; no line names those items until the other side writes again')
    .option('--holds-no-point <key>', "record that the summary of a review by the bot of the open loop, named by its key: line, holds no point: no reply goes out for it, accord pr loop reads past it and lists its link; never a thread and never a person's item")
    .action((id: string, o: ReplyOptions) => {
      setCode(prReply(preflight(opts), id, o, opts.cwd));
    });

  prGroup
    .command('request <id>')
    .description("open one round of a bot review loop on your own open pull request of a ticket: for copilot it sends one request for a review, which is paid, at the level of review.bot_effort_first in round 1 and review.bot_effort_later after it; for another bot the push is the request and nothing is sent; it prints round <k> of <m>: ..., already requested: ..., refused: <why> (exit 1, no round opened), ask the owner: <why> (exit 1) or unavailable: <why> (exit 2); a level GitHub refuses is asked once more, without one or at the cheapest level listed, and said; it writes nothing else to GitHub")
    .requiredOption('--pr <n>', 'the pull request the loop is on')
    .requiredOption('--bot <name>', 'the review bot: copilot, or the account name of another one')
    .option('--effort <level>', "Copilot's level for this request alone, lite, balanced or max, in place of the key's; type max only when the owner asks for it")
    .option('--go-on', 'the owner said yes to going on past the rounds review.bot_rounds allows')
    .option('--head <sha>', 'the commit the review is meant for: refused when it is not the head of the pull request')
    .action((id: string, o: RequestOptions) => {
      setCode(prRequest(preflight(opts), id, o));
    });

  prGroup
    .command('loop <id>')
    .description("say where the loop of a bot's reviews on a pull request of a ticket stands: loop: #<n> <not started|waiting|clean|declined|goes on|cap|failed|closed> with the next command, then each round with its head, the level asked and the level the review names, what was fixed with its commit, declined with the reason, left open, and the comments of people that wait; reads with gh and writes nothing to GitHub, and no word of the bot is printed; exit 2 with unavailable: <why> when a read fails")
    .requiredOption('--pr <n>', 'the pull request the loop is on')
    .option('--out <file>', "also write the text of the loop's threads and summaries into the git-ignored report folder: a bare name, never a path")
    .option('--close', 'end the loop: the next request starts at round 1 and asks for its own yes; exit 1 with not closed: <why> when the ledger that holds the loop cannot be written')
    .action((id: string, o: LoopOptions) => {
      setCode(prLoop(preflight(opts), id, o));
    });

  prGroup
    .command('review <pr>')
    .description("post a review of a pull request accord did not build (a number of this repository, or its link), or hold it: it counts the judges' replies itself, reads what stands on the pull request and its head, and posts a comment on the judged commit as review.post of the default branch says; prints posted: <link>, held: <why> with the line to run after the yes, already posted: <link>, refused: <why> (exit 1, nothing sent) or unavailable: <why> (exit 2)")
    .requiredOption('--head <sha>', 'the commit the findings were judged on, its full sha')
    .requiredOption('--body <file>', 'the review: its first line the marker: line of accord review-rounds, each finding under its own heading ### Finding <n>')
    .requiredOption('--verdicts <file>', "the judges' replies, each block item <n> numbered as the finding it is about")
    .option('--owner-yes', 'the owner saw this review and said yes')
    .option('--with <n,...>', 'with --owner-yes: the numbers of the findings the owner named, not confirmed or not new')
    .action((pr: string, o: ReviewOptions) => {
      setCode(prReview(preflight(opts), pr, o, opts.cwd));
    });

  prGroup
    .command('link <id> <pr>')
    .description("point a slice at the pull request that holds its commits: read the pull request with gh pr view and, only when its head descends from the slice's recorded start and contains the slice branch's tip, write one '- slice <n> pr #<N>' line (with the repository's name for a slice built in another repository) under '## Slices' of the ledger and commit it alone; it prints linked: slice <n> of <id> -> #<N> and next: push this commit, never pushes, and edits nothing on GitHub; exit 1 when the pull request does not hold the slice's commits, exit 2 when it cannot be read or checked or the arguments are wrong, with nothing written either way; run twice it writes one line")
    .requiredOption('--slice <n>', "the slice of the plan's slices the pull request holds")
    .action((id: string, pr: string, o: { slice: string }) => {
      setCode(prLink(preflight(opts), id, pr, o));
    });

  // ST-LN-50 D-11: the deterministic way to change accord/config.yml; every subcommand reads the repository, so each goes
  // through the same preflight and the pin check. Nothing is committed: the onboarding skill does that.
  const config = program.command('config').description('read or change accord/config.yml by dotted key; a change is validated against the schema as a whole before the file is written, and nothing is committed');
  config
    .command('get <key>')
    .description('print the value of a key as YAML flow, or unset')
    .option('--json', 'print { key, value } instead of text')
    .action((key: string, o: { json?: boolean }) => {
      setCode(configGet(preflight(opts), key, o));
    });
  config
    .command('set <key> <value>')
    .description('set a key: a value starting with [ or { is a YAML flow collection, any other value a string; a refusal exits 2 and leaves the file untouched')
    .option('--json', 'print { key, from, to, consequences } instead of text')
    .action((key: string, value: string, o: { json?: boolean }) => {
      setCode(configSet(preflight(opts), key, value, o));
    });
  config
    .command('unset <key>')
    .description('remove a key, and a parent mapping it leaves empty')
    .option('--json', 'print { key, from, to, consequences } instead of text')
    .action((key: string, o: { json?: boolean }) => {
      setCode(configUnset(preflight(opts), key, o));
    });
  // Phase 8.3 D-08, D-13: read-only; the settings area by area for /accord-config, with the proposals accord init's detection makes.
  config
    .command('areas [area]')
    .description("print the settings area by area: each top-level key with its value, what it controls and any proposal accord init's detection makes; writes nothing")
    .option('--json', 'print { areas: [{ id, title, walk, keys: [{ key, text, value, proposals }] }] } instead of text; with --proposals, { areas, dropped }')
    .option('--proposals <file>', "merge the onboarding scan's proposals (a JSON array of { key, value, evidence }) with accord init's; init's wins on the same key; each refused one prints as a dropped: line")
    .action((area: string | undefined, o: { json?: boolean; proposals?: string }) => {
      setCode(configAreas(preflight(opts), area, o, opts.cwd));
    });
  config
    .command('check')
    .description('report every finding in accord/config.yml and write nothing')
    .option('--json', 'print { findings } instead of text')
    .action((o: { json?: boolean }) => {
      setCode(configCheck(preflight(opts), o));
    });

  // read-only; which model and effort a dispatch gets, and from which level of the precedence.
  config
    .command('explain <route>')
    .description(
      'print the model and effort a dispatch for a route gets, each field resolved by trigger > lens > lane > models.<route> > default, the level that decided it and the dispatch line; writes nothing',
    )
    .option('--lens <name>', 'the reviewer route only: the lens the dispatch runs')
    .option('--lane <lane>', 'the reviewer routes only: M, L or P')
    .option('--trigger <kind>', 'the reviewer routes only: security or sensitive; repeat the option for both', (kind: string, previous: string[]) => [...previous, kind], [] as string[])
    .action((route: string, o: { lens?: string; lane?: string; trigger?: string[] }) => {
      setCode(configExplain(preflight(opts), route, o));
    });

  // Phase 8.3 D-06: the state file of /accord-debug outside any ticket, in a private folder of the system temp directory; created here and nowhere else.
  const debug = program.command('debug').description('state of /accord-debug outside any ticket');
  debug
    .command('path')
    .description("print the path of this repository's debug state file outside any ticket, in a private folder of the system temp directory, and whether an episode is open; creates it empty when absent and refuses a link")
    .option('--json', 'print { path, episode } instead of text')
    .action((o: { json?: boolean }) => {
      setCode(debugPath(preflight(opts), o));
    });

  // Owner decision (2026-11-15): a script the repository declares (`tracker.command`, `git.sync`) runs only after the person allowed it here, once, in a record inside .git.
  program
    .command('trust [script...]')
    .description('with no script named, show each script accord/config.yml declares (tracker.command under tracker.adapter: script, git.sync, build.regenerate, commits.message.command, pr.command, audit.command and ui.screenshots) with its command and a digest of the kind and command, and allow nothing; with tracker.command@<digest>, git.sync@<digest>, build.regenerate@<digest>, commits.message.command@<digest>, pr.command@<digest>, audit.command@<digest> or ui.screenshots@<digest> named, the digest as shown, allow that script in this repository: a local record inside .git, never committed, bound to the command text, so a changed command asks again and a change to a file the command runs does not; --revoke withdraws the allows of the scripts named, or, with no script named, every allow and the older record files')
    .option('--revoke', 'withdraw the allows of the scripts named, or every allow of this repository')
    .action((scripts: string[], o: { revoke?: boolean }) => {
      setCode(trust(preflight(opts), scripts, o));
    });

  // The verify stage runs the ui.screenshots command only when this prints it; the CLI never runs it, as it never runs `regenerate:`.
  program
    .command('screenshots <id>')
    .description("print the ui.screenshots command for a ticket's evidence folder when accord trust allowed it; accord never runs it")
    .action((id: string) => {
      setCode(screenshots(preflight(opts), id));
    });

  // A stated exception to the pin check, like `--version` and `--help`: it runs as the newer accord against a
  // repository that still pins the older one, so it takes no `preflight` (ST-LN-25).
  program
    .command('upgrade')
    .description("run as the newer accord: make one commit on origin's default branch that pins this version in config.yml, the workflow and the hooks, with the skill files skills sync writes, and show what it changes; nothing is pushed. With --push --commit <sha>, push that commit to a branch upgrade/<version> and open its pull request with gh. The checkout is not touched")
    .option('--push', 'push the commit the first run made and showed, and open the pull request')
    .option('--expect <version>', 'change nothing unless this accord is that version')
    .option('--commit <sha>', 'with --push, required: the commit the first run showed; nothing is pushed when another one is held by now')
    .action((o: { push?: boolean; expect?: string; commit?: string }) => {
      checkAsked(o.expect); // before the first git call, the root lookup included
      if (o.push !== true && o.commit !== undefined) throw new UsageError('--commit goes with --push; nothing was changed');
      const ctx = { root: repoRoot(opts.cwd), stdout: opts.stdout, stderr: opts.stderr, env: opts.env ?? {} };
      setCode(o.push === true ? pushUpgrade(ctx, o.commit) : upgrade(ctx));
    });

  // Phase 08.9.2 D-03, L-01: a person's own switch for this clone. A stated exception to the pin check, like `upgrade`: it must work whatever the repository pins and in a
  // clone with no `accord/` folder, so it takes no `preflight`. It reads and writes files only, starts no process and calls no model.
  program
    .command('off')
    .description('switch accord off for you in this clone: every accord hook stays silent in every worktree of it and the pane does not open by itself (/accord-panel still opens it); writes only a marker in the git common folder; accord on switches it back')
    .action(() => {
      setCode(accordOff({ root: repoRoot(opts.cwd), stdout: opts.stdout, stderr: opts.stderr }));
    });
  program
    .command('on')
    .description('switch accord back on for you in this clone: removes the marker accord off wrote; a marker from accord 0.20.0 or 0.20.1 also has the panel flag that version set in .claude/settings.local.json put back as it was, touching no other key')
    .action(() => {
      setCode(accordOn({ root: repoRoot(opts.cwd), stdout: opts.stdout, stderr: opts.stderr }));
    });

  // Phase 8.1 D-08, D-10: the optional audit of what a machine can see about a repository's conventions; it reads files, asks the npm registry at most once a day for the latest accord release, calls no model, and no gate runs it.
  program
    .command('audit')
    .description("report what a machine can see about this repository's conventions: fact: <name>: <value> lines (languages, layout, linter and its rules, formatter, type checking, tests, PR template, commit rule, conventions, work hygiene (claimed tickets idle past stale_days, unclaimed drafts past stale_draft_days)), then gap: <id>: <text> - fix: <fix> lines, then gaps: <n>; exit 0 whenever it ran, whatever it found; it reads files, asks the npm registry at most once a day for the latest accord release, calls no model, and no gate runs it")
    .action(async () => {
      // D-18: the second stated exception to the pin check, beside `upgrade`: the audit reports a mismatch as a gap (pinCheck 'report'); every other command still refuses it.
      setCode(await audit(preflight(opts, 'checkout', { pinCheck: 'report' })));
    });

  // Phase 08.9.3 D-01, D-02: where the clones of the other repositories a ticket may change live on this machine; read and write only, nothing is ever cloned.
  const repos = program.command('repos').description("the other repositories accord/config.yml declares under repos: by their remote URL, and where their clones live on this machine (per clone, never committed)");
  repos
    .command('set <name> <path>')
    .description("store the clone of repository <name> at <path>: only when <path> is a clone (a .git folder, not a linked worktree) whose configured origin names the URL repos.<name>.remote declares; the path is kept absolute with forward slashes in <git common dir>/accord/repos and prints repos: <name> -> <path>; refused (exit 2, nothing stored) otherwise")
    .action((name: string, path: string) => {
      setCode(reposSet(preflight(opts), name, path, opts.cwd));
    });
  repos
    .command('status [id]')
    .description("print one line per declared repository: <name>: <path> (stored) for a clone whose origin still names its URL, and a line naming why not otherwise (the exact git clone line, and accord repos set); exit 2 when any has no usable clone; nothing is cloned. With a ticket id it prints, per other repository of the ticket's plan, the clone, the recorded worktree, the suite (repos.<name>.tests) and where to run it, each slice's branch, head and pull request read with gh (numbers, states and shas only), the record: lines the verifier copies into verification.md, and held: for a slice of this repository that waits for a pull request that has not merged; it writes nothing")
    .action((id: string | undefined) => {
      setCode(reposStatus(preflight(opts), id));
    });
  repos
    .command('baseline <name>')
    .description("fetch the origin of repository <name>'s clone without a prompt (remote-tracking refs only: its HEAD, index, working tree and local branches are not touched), print baseline_<name>: <40-hex sha> of its default branch tip on origin, and write that commit's tracked paths, one per line, to .accord-reports/<id>/repos/<name>.files (git-ignored) with files: <path> and count: <n>; exit 2 and nothing written for a missing --id, an unknown ticket or name, no clone, a linked report folder or a failed fetch")
    .option('--id <id>', "the ticket whose report folder gets the file list (required: refused with exit 2 when missing or no ticket of this checkout)")
    .action((name: string, o: { id?: string }) => {
      setCode(reposBaseline(preflight(opts), name, o));
    });

  // Phase 8.1 D-09: the convention lines the owner accepted in /accord-audit, on their own branch for a pull request the owner merges; the skill opens it.
  const conventions = program.command('conventions').description("the team's conventions file, accord/product/conventions.md");
  conventions
    .command('write [file]')
    .description('read the accepted lines from <file> (each "- <convention> — enforced by: <rule id or prose>", no comment marker, and passing the same line check accord uses when it delivers conventions.md: no hidden character, at most 300 characters, no line accord itself writes; a line already in the file is skipped and named), append them to accord/product/conventions.md as origin\'s default branch has it, in a temporary worktree, commit them with the conventions subject, push branch conventions/<date> and print branch:, base: and title:; refused (exit 2) when a line cannot be read or origin already has that branch; the checkout is not touched and nothing is merged. Give <file> or --ticket <id>, exactly one of the two')
    .option('--ticket <id>', "read the lines the owner accepted in the ticket from its own branch instead of a file, and judge each by itself: a line with a secret, a hidden character or a comment marker, one over 300 characters or one accord itself writes is named on stderr by its number and reason and the others are written (exit 0); exit 2 when none is written")
    .action((file: string | undefined, o: { ticket?: string }) => {
      setCode(conventionsWrite(preflight(opts), file, opts.cwd, o));
    });

  // The one writer of the business rules file: a separate pull request by default, the checkout's own file with --ticket.
  const rules = program.command('rules').description("the team's business rules file, accord/product/business-rules.md");
  rules
    .command('write <file>')
    .description('read the actions from <file>, one per line (add: <domain>: <rule text>[ — enforced by: <target>], change <rule id>: <line>, retire <rule id>: <reason>, reject <rule id>: <option> — <reason>, not a rule: <text> — <reason>, promote <candidates line>: <rule line>), check each written line as accord checks the lines it delivers, and apply them to accord/product/business-rules.md as the default branch of origin has it, in a temporary worktree; each new rule takes the id <YYYYMMDD>-<INITIALS>.r<n> (the initials of your people entry), the commit takes the product subject, the branch rules/<YYYYMMDD>-<INITIALS> is pushed, and wrote:, branch:, base: and title: are printed; refused (exit 2) when an action cannot be applied, the id is unknown or already retired, you have no people entry or origin already has that branch; the checkout is not touched and nothing is merged')
    .option('--ticket <id>', "write into this checkout's own accord/product/business-rules.md instead, with ids <id>.r<n> allocated above the highest of that ticket here and on the default branch; nothing is committed")
    .action((file: string, o: { ticket?: string }) => {
      setCode(rulesWrite(preflight(opts), file, opts.cwd, o));
    });

  // The glossary and the candidates file share the rules writer's two modes: a separate pull request by default, the checkout's own file with --ticket.
  const glossary = program.command('glossary').description("the team's glossary, accord/product/glossary.md");
  glossary
    .command('write <file>')
    .description('read the actions from <file>, one per line (add: **<term>** — <meaning>[ — Code: <identifier>, ...][ — Not: <synonym>, ...], change <term>: <entry>, retire <term>: <reason>), check each written line as accord checks the lines it delivers (a term already present, in any case, is refused), and apply them to accord/product/glossary.md as the default branch of origin has it, in a temporary worktree; the commit takes the product subject, the branch glossary/<YYYYMMDD>-<INITIALS> is pushed, and wrote:, branch:, base: and title: are printed; refused (exit 2) when an action cannot be applied, you have no people entry or origin already has that branch; the checkout is not touched and nothing is merged')
    .option('--ticket <id>', "write into this checkout's own accord/product/glossary.md instead; nothing is committed")
    .action((file: string, o: { ticket?: string }) => {
      setCode(glossaryWrite(preflight(opts), file, opts.cwd, o));
    });
  const candidates = program.command('candidates').description("the behaviour the code shows and nobody has decided, accord/product/candidates.md");
  candidates
    .command('write <file>')
    .description('read the actions from <file>, one per line (add: <observed behaviour> — evidence: <path>[#<symbol>] — seen: <YYYY-MM-DD>[ — test: <path>][ — source: <ticket> <D-nn>]; a line with no evidence or seen date is refused), and apply them to accord/product/candidates.md as the default branch of origin has it, in a temporary worktree; the commit takes the product subject, the branch candidates/<YYYYMMDD>-<INITIALS> is pushed, and wrote:, branch:, base: and title: are printed; refused (exit 2) when an action cannot be applied, you have no people entry or origin already has that branch; the checkout is not touched and nothing is merged')
    .option('--ticket <id>', "write into this checkout's own accord/product/candidates.md instead; nothing is committed")
    .action((file: string, o: { ticket?: string }) => {
      setCode(candidatesWrite(preflight(opts), file, opts.cwd, o));
    });

  const worktree = program.command('worktree').description('work each ticket in its own git worktree');
  worktree
    .command('clean')
    .description('fetch, then remove the worktree, the local branch and the origin branch of each ticket done on the default branch, delete the worktree and branches of tickets dropped there when nothing is lost, and prune stale remote refs, naming what is removed, deleted or kept; with --dry-run it prints the same lines and removes and deletes nothing')
    .option('--dry-run', 'print what a real clean would remove or delete, and remove or delete nothing; it still fetches, and it assumes each git step succeeds')
    .option('--after-merge <id>', "after the ticket's pull request merged, from outside its worktree: first drop this Claude Code session's hold on <id>, then the usual clean with every guard; refused (exit 2) when run inside <id>'s worktree, and no other hold is touched")
    .addOption(new Option('--log', 'print what the cleans of session starts did on this machine, and fetch, remove and lock nothing').conflicts(['dryRun', 'afterMerge']))
    .action((o: { dryRun?: boolean; afterMerge?: string; log?: boolean }) => {
      // reading the log needs the pin checked and no ticket read
      if (o.log === true) {
        setCode(worktreeCleanLog(preflight(opts, 'light')));
        return;
      }
      setCode(worktreeClean(preflight(opts), { ...(o.dryRun === true ? { dry: 'online' as const } : {}), ...(o.afterMerge === undefined ? {} : { afterMerge: o.afterMerge }) }));
    });
  worktree
    .command('check')
    .description('exit 2 naming the ticket this Claude Code session works, before any other work starts')
    .action(() => {
      setCode(worktreeCheck(preflight(opts)));
    });
  worktree
    .command('open <id>')
    .description("find or prepare the ticket's worktree, or take its hold from inside it")
    .option('--continue', 'continue a claimed ticket: never claim, refuse when it has no branch')
    .option('--change <word>', "for a new claim: the kind of change, one word of config.yml's branch_types, written as the ticket's change: in the claim commit; a branch template with {type} needs one")
    .action((id: string, o: { continue?: boolean; change?: string }) => {
      setCode(worktreeOpen(preflight(opts, o.continue === true ? 'checkout' : 'light'), id, { continue: o.continue === true, ...(o.change === undefined ? {} : { change: o.change }) }));
    });
  worktree
    .command('sync <id>')
    .alias('merge')
    .description("at verify, or at done under git.merge: rebase: fetch, then take the remote main into the ticket's branch the way git.merge in accord/config.yml says: merge (the default) or squash by a merge commit, rebase by rebasing and pushing with a lease, after first moving an unchanged verification (verified_commit and verification.md's commit) to the rebased commit in one records-only commit, or printing verify again when the ticket's files changed; a conflict is aborted, named, and exits 2; git.sync, a team command, runs instead of either, with the ticket only in its environment; any failure of it is refused and exits 2")
    .action((id: string) => {
      setCode(worktreeSync(preflight(opts, 'stage'), id));
    });
  worktree
    .command('push <id>')
    .description("push the ticket's progress to origin as refs/accord/<id>, a ref that is not a branch and starts no CI, only where progress.push in accord/config.yml allows it (off, the default, pushes nothing and prints a note); with --branch push the claim branch itself; a failed push prints git's message and exits 0, its commits stay local until the next push")
    .option('--branch', "push the claim branch to origin instead of the progress ref; verify uses it, since the pull request needs the branch")
    .option('--force-with-lease', 'with --branch, after a commit is reworded: replace the branch on origin only while it is still where this clone last saw it and this branch once held that commit')
    .option('--repo <name>', "push the slice branch the ticket's recorded worktree of another repository (repos: in accord/config.yml) is on to that clone's origin, with prompts off and no force: slice/<id>/<n>; it goes with neither --branch nor --force-with-lease")
    .action((id: string, o: { forceWithLease?: boolean; branch?: boolean; repo?: string }) => {
      setCode(worktreePush(preflight(opts), id, { lease: o.forceWithLease === true, branch: o.branch === true, ...(o.repo === undefined ? {} : { repo: o.repo }) }));
    });
  // ST-LN-92 D-03: a task of a wave in its own worktree, run in the ticket's own checkout, for a ticket claimed from 0.6.0.
  const taskTree = worktree.command('task').description("a build task's own worktree beside the ticket's, for a ticket claimed at 0.6.0 or later; run in the ticket's checkout");
  taskTree
    .command('open <id> <n>')
    .description("create task n's worktree <main folder>-<id>+t<n> on branch accord-task/<id>/<n> from the ticket branch's HEAD, run the setup list there, and print path: and branch:; run again it prints the same lines")
    .action((id: string, n: string) => {
      setCode(taskOpen(preflight(opts), id, n));
    });
  taskTree
    .command('merge <id> <n>')
    .description("rebase task n's branch onto the ticket branch in its worktree, then fast-forward the ticket branch to it, so the ticket history stays linear; a conflict stops the rebase and names each path, generated or hand-written (exit 1); run again once the paths are resolved and added, it continues")
    .action((id: string, n: string) => {
      setCode(taskMerge(preflight(opts), id, n));
    });
  taskTree
    .command('clean <id> <n>')
    .description("remove task n's worktree and delete its branch, only when the ticket branch holds its commits; otherwise exit 1 and remove nothing")
    .action((id: string, n: string) => {
      setCode(taskClean(preflight(opts), id, n));
    });
  // Phase 15 D-07, D-31: a ticket's later slices on stacked branches, run in the ticket's own worktree.
  worktree
    .command('slice <id> <n>')
    .description("open slice n (1 to the plan's slice count) of a sliced ticket where its slice home says: the first slice of this repository is the claim branch (this worktree is switched back to it, nothing is cut, whatever its number); a later slice of this repository is cut as slice/<id>/<n> at the tip of the previous slice of this repository, stacked on it without waiting for its pull request to merge, and this worktree is switched to it; a slice of another repository (repo: in plan.md) opens in a linked worktree of that repository's clone, <clone folder>-<id>, on slice/<id>/<n> cut at its baseline_<name> or at the previous slice of that repository, which the person's own checkout of it never sees; each is recorded in the git folder's accord/ and printed as branch: and base:, with repository: and worktree: for another repository; run again it prints the same lines; it refuses a dirty tree and a slice the plan does not have")
    .action((id: string, n: string) => {
      setCode(sliceOpen(preflight(opts), id, n));
    });

  program
    .command('status')
    .description('print one row per ticket')
    .option('--json', 'print the StatusRow array instead of the table')
    .option('--all', 'include archived tickets')
    // The only async action: `status` may ask the tracker what it knows (INTG-01). `parseAsync`
    // awaits it, so the exit code is still settled before runCli returns.
    .action(async (options: { json?: boolean; all?: boolean }) => {
      // Phase 08.9.2 D-08: `--all` prints a row for every dropped ticket, and a row carries what the body says (findings, ready, ticks, stage), so only the default listing reads them for frontmatter only.
      setCode(await status(preflight(opts, 'claims', { display: options.all !== true }), options));
    });

  program
    .command('next')
    .description('list lane tickets that passed Ready, have no task recorded, and are unblocked and unclaimed')
    .option('--json', 'print the StatusRow array instead of the table')
    .action((options: { json?: boolean }) => {
      setCode(next(preflight(opts, 'claims'), options));
    });

  program
    .command('dashboard')
    .description('print the ranked sections for the viewer')
    .option('--json', 'print the Dashboard object instead of text')
    .option('--no-fetch', 'draw from the refs already in this clone and fetch nothing')
    .option('--suggestions', 'add the scout suggestions of the last tickets with records (text only; reads ticket diffs)')
    .option('--mcp-servers <names>', 'the MCP servers the session has, comma-separated, or none: the dashboard names a missing tracker server')
    .action(async (options: { json?: boolean; fetch?: boolean; suggestions?: boolean; mcpServers?: string }) => {
      setCode(await dashboardCommand(preflight(opts, 'claims', { display: true, picture: 'repository' }), options));
    });

  program
    .command('anchor [id]')
    .description("print the active ticket's intent, vetoes, decisions, corrections, and position")
    .action((id: string | undefined) => {
      // Phase 08.9.2 Ruling-narrow: the anchor of one ticket reads that ticket, its epic and its dependencies; with no id the branch and the folder listing name the ticket before any ticket file is read.
      setCode(anchor(preflight(opts, 'stage', { only: id ?? { active: true } }), id));
    });

  program
    .command('related <id>')
    .description('print the Vetoes and Decisions of the tickets related to <id>, for the scout at intent and the critic at approach; with --for, the file the scout, planner, critic or judge is given')
    .addOption(
      new Option(
        '--for <role>',
        'scout, planner, critic or judge: print the file that agent is given: the ruleset, the related tickets, the Rejected lines, the epic block, for the planner and the judge the conventions, and for the judge the change this branch makes to them',
      ).choices(['scout', 'planner', 'critic', 'judge']),
    )
    .option('--out <file>', 'with --for: write the file to <file> in the report folder (.accord-reports/<id>/, git-ignored), UTF-8 with no byte order mark, and print its path')
    .action((id: string, options: { for?: string; out?: string }) => {
      setCode(related(preflight(opts), id, options));
    });

  program
    .command('find <text>')
    .description('search the tickets and their records, the archive, the cycles, the product text agents see and research for <text> (case-insensitive, no model, no index); at most 20 lines')
    .option('--goal <id>', 'keep only the hits of this epic and of the tickets whose parent it is')
    .action((text: string, options: { goal?: string }) => {
      setCode(find(preflight(opts), text, options));
    });

  program
    .command('deferred <id>')
    .description("print the ledger's Must and Should deferred items that carry no owner's mark (→ <id>, → #<n> when the id is only digits, or → declined), for the owner at verify")
    .action((id: string) => {
      setCode(deferred(preflight(opts), id));
    });

  program
    .command('show <id>')
    .description('print one ticket: with --approval its approved sections, otherwise the row facts of a lane ticket, Intent, and each criterion with its state')
    .option('--json', 'print the TicketDetail object instead of text')
    .addOption(new Option('--approval', "print the approved sections for the owner's yes, criteria compacted").conflicts('json'))
    .addOption(new Option('--short', 'with --approval: the short view the owner approves from, the full ticket one path away').conflicts('json'))
    .action((id: string, options: { json?: boolean; approval?: boolean; short?: boolean }) => {
      // Phase 08.9.2 Ruling-narrow: `show` reads its ticket, its epic and its dependencies (and their claim-branch copies); --approval reads the checkout as `accord approve` does, so it keeps the full load.
      setCode(show(preflight(opts, 'claims', options.approval === true ? {} : { only: id }), id, options));
    });

  program
    .command('hook <event>')
    .description('print the ruleset for a Claude Code hook: ' + HOOK_EVENTS.join(', '))
    .action(async (event: string) => {
      if (!(HOOK_EVENTS as readonly string[]).includes(event)) {
        throw new UsageError('unknown hook event ' + event + '; expected one of ' + HOOK_EVENTS.join(', '));
      }
      // Phase 08.9.2 Ruling-structural: what stdin alone decides is answered here, before any preflight and so with no git process.
      const early = hookEarly(opts, event as (typeof HOOK_EVENTS)[number]);
      if (early !== undefined) {
        setCode(early);
        return;
      }
      if (event === 'prompt-expansion') {
        // Phase 08.9.2 L-02: a typed /accord that wakes a quiet or switched-off session builds the rules, the anchor and the clean report (a stage load); a failed load allows, as below
        if (isWake(opts)) {
          try {
            setCode(wake(preflight(opts, 'stage', hooked(opts.cwd))));
          } catch (e) {
            opts.stderr.write(`accord hook prompt-expansion: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}; allowed`.replace(/\\/g, '/') + '\n');
            opts.stdout.write('{}\n');
            setCode(0);
          }
          return;
        }
        // Text typed after /accord meets the waiting pull requests with no preflight; only the two typed forms the guard judges go on to a load
        const typed = promptPrLines(opts);
        if (typed !== undefined) {
          setCode(typed);
          return;
        }
        // The hook never blocks a prompt because of a broken repository (ledger Ruling): any failure to build
        // the context is one stderr line and an allow.
        let ctx: CommandContext;
        try {
          ctx = preflight(opts, 'light', hooked(opts.cwd));
        } catch (e) {
          opts.stderr.write(`accord hook prompt-expansion: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}; allowed`.replace(/\\/g, '/') + '\n');
          opts.stdout.write('{}\n');
          setCode(0);
          return;
        }
        setCode(hook(ctx, event));
        return;
      }
      if (event === 'pre-tool-use') {
        // ST-LN-39 D-08: a Write, Edit or MultiEdit is decided from stdin alone (hookEarly, above), so no repository is loaded for it.
        // Ledger Ruling 32: a broken repository never blocks a dispatch; any failure is one stderr line and an allow.
        try {
          let cwd: string | undefined;
          try {
            const sent = JSON.parse(opts.stdin ?? '') as unknown;
            const c = typeof sent === 'object' && sent !== null ? (sent as Record<string, unknown>).cwd : undefined;
            if (typeof c === 'string') cwd = c;
          } catch {
            cwd = undefined;
          }
          // Phase 08.9.2 Ruling-narrow: the dispatch check reads the active ticket, its epic and its dependencies; every other ticket is known by file name only.
          const at = cwd ?? opts.cwd;
          setCode(hook(preflight({ ...opts, cwd: at }, 'checkout', { only: { active: true }, ...hooked(at) }), event));
        } catch (e) {
          opts.stderr.write(`accord hook pre-tool-use: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}; allowed`.replace(/\\/g, '/') + '\n');
          opts.stdout.write('{}\n');
          setCode(0);
        }
        return;
      }
      // Phase 08.9.2 Ruling-narrow: only an epic role's SubagentStart reads one ticket (its epic block); session start and resume read every ticket for the session line and keep their load (D-07).
      // With no accord repository around the folder, the session still gets the rules; nothing is loaded and nothing is cleaned.
      const root = hookRoot(opts.cwd);
      if (root === undefined) {
        setCode(hookRulesOnly(opts.stdout, event as 'session-start' | 'session-resume' | 'subagent-start'));
        return;
      }
      const ctx = preflight(opts, 'stage', { ...(event === 'subagent-start' ? { only: { active: true } as const } : {}), root });
      setCode(hook(ctx, event as (typeof HOOK_EVENTS)[number]));
      if (event === 'session-start') {
        const notice = await sessionNotice(ctx.root, ctx.snapshot.config?.accord);
        if (notice !== undefined) {
          opts.stdout.write(notice.line + '\nsay the line above to the owner in your first reply of this session\n');
          notice.told();
        }
      }
    });

  return program;
}

export async function runCli(argv: string[], opts: RunOptions): Promise<number> {
  let code = 0;
  const program = buildProgram(opts, (n) => {
    code = n;
  });

  // D-51: an OS or git message can echo a Windows path; no `\` is ever printed.
  const slashed = (message: string) => message.replace(/\\/g, '/') + '\n';
  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (err) {
    if (err instanceof UsageError) {
      opts.stderr.write(slashed(err.message));
      return err.exitCode;
    }
    if (err instanceof CommanderError) {
      // `--version` and `--help` are answered before any action runs, so they never reach preflight
      // and D-95's exemption holds by construction. Every other commander refusal is a bad argument,
      // which STACK Decision 1 puts at exit 2 — exit 1 is reserved for a lint or gate verdict.
      // D-26: `accord help` and `accord help <command>` throw `commander.help` with exit code 0; bare `accord` throws it with exit code 1, which stays a usage error.
      if (err.code === 'commander.help') return err.exitCode === 0 ? 0 : 2;
      return err.code === 'commander.version' || err.code === 'commander.helpDisplayed' ? 0 : 2;
    }
    opts.stderr.write(slashed(err instanceof Error ? err.message : String(err)));
    return 2;
  }
  return code;
}
