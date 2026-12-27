// Spec §8 `accord brief <id> <n>`: the whole brief an executor receives — the ticket verbatim, the plan's preamble, task n of the plan, the task's one test command, then the conventions.
// Never chat history, never a summary. Phase 8.5: a ticket claimed at or after PRODUCT_TEXT_FROM gets the shared layout (the ruleset first, the conventions under `## Conventions`, only lines
// accord writes after them), an older one keeps today's brief (D-21, D-22); `--fix <findings file>` builds the brief of a fix executor in the shared layout for any ticket (D-02, D-31).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { briefText, BUSINESS_RULES_FILE, checkProductText, claimPinBefore, commentProblems, commitRuleLine, commitRuleOf, CONVENTIONS_FILE, FINDING_MAX_LINE, findingsBlock, FIX_REPORT_CONTRACT, FIX_REPORT_KEY_FROM, fixReportContract, GLOSSARY_FILE, judgeProblems, normaliseText, notReadLine, planFile, PRODUCT_RULES_FROM, PRODUCT_TEXT_FROM, REPORT_CONTRACT, stageOff, TASK_REPORT_FROM, TEST_ONLY_LINE, UI_EXECUTOR, withheldLine, workOf } from '@accord-dev/accord-core';
import type { PlanTask, ProductRead, RepoSnapshot } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { UsageError } from '../load/fs.js';
import { cliRuleset, readFindings, readProductText } from '../load/product.js';
import { checkAgentFile, fixReportPath, prepareFixReport, prepareReport, reportPath, writeAgentFile } from '../load/report.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { refuseLaneR, requireLaneTicket, taskNumber } from './lane-args.js';
import { briefWorkRoot, fixWorkRoot, repoWorkRoot } from './task-tree.js';
import { ID } from './worktree.js';

const ONLY = 'This is the only test command the executor runs for this task.';
const FULL_WHY = 'tests.full is printed because accord/config.yml has no tests.affected.';
/** Printed by every brief of the shared layout after its test lines, whether or not they hold a command: the brief is what each executor reads, an installed agent file or not. */
const OS_SKIP_RULE = "An assertion that should run only on some operating systems goes in a test of its own, skipped on the others through the test runner's own skip; never behind an early return or a branch on the operating system inside a test.";
const NO_COMMAND = 'No test command is configured: accord/config.yml has no tests.affected and no tests.full.';
const NO_PATHS = 'No test command is configured for this task: its files: and verify: lines name no path for {files}.';

// A path that starts with a dash gets `./` first, so a command never reads it as an option; a path with a shell metacharacter is then single-quoted, an inner quote written '\''.
export const quote = (p: string): string => {
  const path = p.startsWith('-') ? './' + p : p;
  return /^[A-Za-z0-9._/@+=:-]+$/.test(path) ? path : "'" + path.replace(/'/g, "'\\''") + "'";
};

/** The paths a task's test command runs: its `files:` and the part of each `verify:` id before `#` that names a file. */
function taskPaths(ctx: CommandContext, t: PlanTask): string[] {
  const paths = [...new Set(t.files)];
  for (const v of t.verify) {
    const i = v.indexOf('#');
    const prefix = i < 0 ? v : v.slice(0, i);
    if ((ctx.snapshot.tree.includes(prefix) || t.files.includes(prefix)) && !paths.includes(prefix)) paths.push(prefix);
  }
  return paths;
}

/** Phase 10.1.1 D-19: the architecture command of the task's repository as one brief line, empty when its config sets none, so a brief without the key is what it was. The CLI prints it and runs nothing. */
const architectureLine = (command: string | undefined): string => (command === undefined ? '' : 'Architecture command: ' + command + '\n');

// ST-LN-64: the one test command the executor runs, from config.yml, then (D-19) the architecture command of tests.architecture. The CLI prints it and runs nothing.
const testBlock = (ctx: CommandContext, t: PlanTask): string => testCommandBlock(ctx, t) + architectureLine(ctx.snapshot.config?.tests?.architecture);

function testCommandBlock(ctx: CommandContext, t: PlanTask): string {
  const tests = ctx.snapshot.config?.tests;
  if (tests?.affected !== undefined) {
    const paths = taskPaths(ctx, t);
    if (tests.affected.includes('{files}') && paths.length === 0) return NO_PATHS + '\n';
    // split/join, never String.replace, so a `$` in a path is not read as a replacement pattern.
    return 'Test command: ' + tests.affected.split('{files}').join(paths.map(quote).join(' ')) + '\n' + ONLY + '\n';
  }
  if (tests?.full !== undefined) return 'Test command: ' + tests.full + '\n' + ONLY + '\n' + FULL_WHY + '\n';
  return NO_COMMAND + '\n';
}

const repoNoPaths = (repo: string): string => `No test command is configured for this task: its files: line names no path of repository ${repo} for {files}.`;

/** Phase 08.9.3 D-06: the paths a task's test command runs in ANOTHER repository: the `<name>:<path>` tokens of its `files:` line that name `repo`, as that repository's own paths. */
function repoTaskPaths(t: PlanTask, repo: string): string[] {
  return [...new Set((t.repoFiles ?? []).filter((f) => f.repo === repo).map((f) => f.path))];
}

/**
 * Phase 08.9.3 D-06: the one test command the executor of a task of repository `repo` runs, from `repos.<repo>` of THIS repository's config: `affected` filled with the task's paths of that repository, else `tests`
 * with the full-suite note, else a line saying none is configured. The CLI prints it and runs nothing; the other repository's own accord is never read (D-03).
 */
function repoTestBlock(ctx: CommandContext, t: PlanTask, repo: string): string {
  const entry = ctx.snapshot.config?.repos !== undefined && Object.hasOwn(ctx.snapshot.config.repos, repo) ? ctx.snapshot.config.repos[repo] : undefined;
  return repoCommandBlock(t, repo, entry) + architectureLine(entry?.architecture); // D-19 widened: repos.<repo>.architecture of THIS repository's config, never tests.architecture
}

function repoCommandBlock(t: PlanTask, repo: string, entry: { tests?: string; affected?: string } | undefined): string {
  if (entry?.affected !== undefined) {
    const paths = repoTaskPaths(t, repo);
    if (entry.affected.includes('{files}') && paths.length === 0) return repoNoPaths(repo) + '\n';
    return 'Test command: ' + entry.affected.split('{files}').join(paths.map(quote).join(' ')) + '\n' + ONLY + '\n';
  }
  if (entry?.tests !== undefined) return 'Test command: ' + entry.tests + '\n' + ONLY + '\n' + `repos.${repo}.tests is printed because accord/config.yml has no repos.${repo}.affected.\n`;
  return `No test command is configured for repository ${repo}: accord/config.yml has no repos.${repo}.tests.\n`;
}

const NO_FILES = 'No file list applies: the plan stage is off, so no task names files; {files} is left out of the command.';

/** The plan-off form of testBlock: the whole ticket is the task, so tests.affected runs with no file list. */
const ticketTestBlock = (ctx: CommandContext): string => ticketCommandBlock(ctx) + architectureLine(ctx.snapshot.config?.tests?.architecture);

function ticketCommandBlock(ctx: CommandContext): string {
  const tests = ctx.snapshot.config?.tests;
  if (tests?.affected !== undefined) {
    const note = tests.affected.includes('{files}') ? NO_FILES + '\n' : '';
    return 'Test command: ' + tests.affected.split('{files}').join('').trim() + '\n' + ONLY + '\n' + note;
  }
  if (tests?.full !== undefined) return 'Test command: ' + tests.full + '\n' + ONLY + '\n' + FULL_WHY + '\n';
  return NO_COMMAND + '\n';
}

/**
 * ST-LN-92 D-03, D-18: the rule printed right under `Work dir:`. The brief is the only text a build dispatch passes, and only Claude Code installs accord-executor, so the
 * executor of codex, cursor or copilot learns where to work from this line (RESEARCH Pitfall 10).
 */
export const WORK_DIR_RULE = 'Work only in this folder: run every command and make every commit there, give every path as an absolute path under it, and never merge, rebase or push.';

/**
 * ST-LN-59 D-07, D-16: the `Report file:` line and the report contract under it, and the one write that goes with them (the folder, its `.gitignore`, this task's old report removed).
 * Empty, with nothing written, for a ticket claimed before TASK_REPORT_FROM, so its brief is today's byte for byte; a failed claim read is false in claimPinBefore, so it gets the lines
 * (fail closed). `claimed` is the snapshot with the claim read, the same read task-done's check makes.
 * ST-LN-92 D-03, D-16: above them, `Work dir:` and WORK_DIR_RULE when `workRoot` is defined (a ticket not claimed before 0.6.0, `briefWorkRoot`, which refuses a
 * checkout on neither the ticket branch nor the task's own); the report then lies under that folder, the task worktree while one exists, so the executor writes only where
 * it works (the report-place Ruling).
 * Phase 08.9.3 D-04, D-05: for a task of ANOTHER repository (`repo`) `Repository: <name>` is printed above `Work dir:`, which is that repository's worktree (`repoWorkRoot`), and the report lies under it.
 */
function reportBlock(ctx: CommandContext, claimed: RepoSnapshot, id: string, n: number, workRoot: string | undefined, repo?: string): string {
  const dir = (repo === undefined ? '' : 'Repository: ' + repo + '\n') + (workRoot === undefined ? '' : 'Work dir: ' + workRoot + '\n' + WORK_DIR_RULE + '\n');
  if (claimPinBefore(claimed, id, TASK_REPORT_FROM)) return dir;
  const root = workRoot ?? ctx.root;
  prepareReport(root, id, n);
  return dir + 'Report file: ' + reportPath(root, id, n) + '\n' + REPORT_CONTRACT + '\n';
}

const BOM = '\uFEFF';

/**
 * R-1, D-08: the conventions text of a ticket claimed before PRODUCT_TEXT_FROM, still appended raw after a bare `---` (ST-LN-8 D-04: from disk, so a BOM or CRLF reaches the brief as
 * written), but through the same reader and line check as every other delivery: a file that is a link is the not-read line and no byte of its target, and a line `checkProductText`
 * withholds has its content, up to its own line end, replaced by its placeholder. A file with no refused line (a comment of ordinary words is not one) is returned byte for byte.
 */
function conventionsTail(ctx: CommandContext): string {
  const read = readProductText(ctx.root, { from: 'working' });
  if (read.kind === 'absent') return '';
  if (read.kind === 'not-regular') return '\n---\n\n' + notReadLine(CONVENTIONS_FILE) + '\n';
  // trim() strips whitespace and the byte order mark alike: a file with nothing else is no file, as before, so a stray mark in it is not a refused line
  if (read.text.trim() === '') return '';
  // a line that holds a comment is judged as written too: the tail prints raw lines, so the words inside a comment reach the model (review CR-02)
  const refused = new Set([...checkProductText(read.text).problems, ...commentProblems(read.text)].map((p) => p.line));
  let conv = read.text;
  if (refused.size > 0) {
    const bom = read.text.startsWith(BOM) ? BOM : '';
    // the capture group keeps each line end as written; the numbering is checkProductText's (one BOM dropped, CRLF, a lone CR and LF end a line)
    const parts = read.text.slice(bom.length).split(/(\r\n|\r|\n)/);
    for (let i = 0, n = 1; i < parts.length; i += 2, n++) if (refused.has(n)) parts[i] = withheldLine(CONVENTIONS_FILE, n);
    conv = bom + parts.join('');
  }
  return '\n---\n\n' + conv;
}

/**
 * Phase 8.1 D-05: the commit rule the team set in `commits.message`, as a `---` separated block of at most five lines: the rule, one first line that passes it, the exemptions, the check
 * to run before each commit, and (with a `command`) how to build the message. Empty when `commits.message` is unset, so the brief is then today's byte for byte; a pattern that is not in
 * force is named with `accord lint`. The model reads the rule when it writes the message, as it reads the title rule of Phase 7 D-08b.
 */
function commitRuleLines(ctx: CommandContext, id: string): string[] {
  const rule = commitRuleOf(ctx.snapshot.config);
  if (rule === undefined) return [];
  if ('problem' in rule) return [`Commit rule: commits.message is not in force (${shown(rule.problem)}); run accord lint.`];
  return [
    `Commit rule: ${commitRuleLine(rule)}.`,
    ...(rule.example === '' ? [] : [`Example that passes: ${shown(rule.example)}`]),
    'Merge commits and Revert "..." subjects are exempt.',
    'Check each message with accord commit check <file> before you commit it; accord task-done refuses a commit that breaks the rule.',
    ...(ctx.snapshot.config?.commits?.message?.command === undefined ? [] : [`Build each message with accord commit message ${id} and commit with git commit -F <the message-file it prints> --cleanup=verbatim.`]),
  ];
}

/** The legacy tail: the lines of `commitRuleLines` as a `---` separated block, empty when `commits.message` is unset. */
function commitRuleTail(ctx: CommandContext, id: string): string {
  const lines = commitRuleLines(ctx, id);
  return lines.length === 0 ? '' : '\n---\n\n' + lines.join('\n') + '\n';
}

/** The non-blank lines of a block of CLI-written text: every line the legacy brief joins with `\n` ends, so the shared layout prints the same words. */
const linesOf = (block: string): string[] => block.split('\n').filter((l) => l !== '');

/**
 * The task brief of a ticket claimed at or after PRODUCT_TEXT_FROM (D-21): the ruleset, the ticket, the section (the plan's preamble and the task, or the plan-off line), the conventions of
 * the working branch (D-06), then only lines accord writes: Work dir, the report file and its contract, the test command, the commit rule. The legacy layout is `legacyBrief`.
 */
function sharedBrief(ctx: CommandContext, ticket: string, section: string, cli: readonly string[], withRules: boolean): string {
  return briefText({ role: 'executor', ruleset: cliRuleset(), ticket, section, conventions: readProductText(ctx.root, { from: 'working' }), ...productReads(ctx, withRules), cli });
}

/**
 * The glossary and the business rules of the working branch, read the way the conventions are, for a ticket claimed at or after PRODUCT_RULES_FROM: they follow the conventions block in the brief.
 * A ticket claimed under an older pin gets none, so its brief is the one it always had. The claim pin is read through claimPinBefore, never from the working-tree pin.
 */
function productReads(ctx: CommandContext, withRules: boolean): { glossary?: ProductRead; rules?: ProductRead } {
  if (!withRules) return {};
  return { glossary: readProductText(ctx.root, { from: 'working' }, GLOSSARY_FILE), rules: readProductText(ctx.root, { from: 'working' }, BUSINESS_RULES_FILE) };
}

/** True when the ticket was claimed at or after PRODUCT_RULES_FROM, so its executor is given the glossary and the rule index. */
const withRulesOf = (claimed: RepoSnapshot, id: string): boolean => !claimPinBefore(claimed, id, PRODUCT_RULES_FROM);

// ST-LN-50 D-08 Ruling: with the plan stage off the whole ticket is task 1, briefed from the ticket itself; no plan.md is read, whatever it holds.
function briefTicket(ctx: CommandContext, claimed: RepoSnapshot, id: string, n: number, file: string, lane: string | undefined): string {
  if (n !== 1) {
    throw new UsageError(`the plan stage is off for lane ${lane} (strictness.stages.${lane}.plan): the whole ticket is task 1, there is no task ${n}`);
  }
  const text = normaliseText(readFileSync(join(ctx.root, file), 'utf8'));
  const line = `The plan stage is off for lane ${lane}: build the whole ticket as task 1; every scenario that is not @ui needs one test that proves it.`;
  const report = reportBlock(ctx, claimed, id, n, briefWorkRoot(ctx.root, claimed, id, n));
  const legacy = claimPinBefore(claimed, id, PRODUCT_TEXT_FROM);
  return legacy ? legacyPlanOffBrief(ctx, id, text, line, report) : sharedBrief(ctx, text, line, [...linesOf(report), ...linesOf(ticketTestBlock(ctx)), OS_SKIP_RULE, ...commitRuleLines(ctx, id)], withRulesOf(claimed, id));
}

/** D-22: today's plan-off brief, byte for byte for a safe conventions file: the ticket, the plan-off line, the lines accord writes, the commit rule, the raw conventions (R-1). */
function legacyPlanOffBrief(ctx: CommandContext, id: string, ticket: string, line: string, report: string): string {
  return ticket.replace(/\n*$/, '\n') + '\n---\n\n' + line + '\n\n---\n\n' + report + ticketTestBlock(ctx) + commitRuleTail(ctx, id) + conventionsTail(ctx);
}

/** D-22: today's task brief, byte for byte for a safe conventions file: the ticket, the preamble and the task, the lines accord writes, the commit rule, the raw conventions (R-1). */
function legacyBrief(ctx: CommandContext, id: string, ticket: string, rules: string, section: string, report: string, t: PlanTask): string {
  return ticket.replace(/\n*$/, '\n') + '\n---\n\n' + rules + section.replace(/\n*$/, '\n') + '\n---\n\n' + report + testBlock(ctx, t) + commitRuleTail(ctx, id) + conventionsTail(ctx);
}

/** What `accord brief` may be given besides the ticket and a task: the findings file of a fix, where to write the brief, and the test-only ending of a fix brief. */
export interface BriefOptions {
  fix?: string;
  out?: string;
  testOnly?: boolean;
}

/** D-23: the brief goes to stdout, or with `--out` into `.accord-reports/<id>/<file>` (UTF-8, no byte order mark, LF), and stdout then holds only the `file:` line. */
function emit(ctx: CommandContext, id: string, text: string, out: string | undefined, agent?: string): number {
  // Phase 11 D-07: `agent: <name>` is its own stdout line after the `file:` line, or after the brief text with no `--out`; the brief itself is never changed by it.
  const line = agent === undefined ? '' : 'agent: ' + agent + '\n';
  ctx.stdout.write(out === undefined ? (agent === undefined || text.endsWith('\n') ? text : text + '\n') + line : 'file: ' + writeAgentFile(ctx.root, id, out, text) + '\n' + line);
  return 0;
}

/** Phase 11 D-07 (R15): the executor agent a brief names. A `ui: true` ticket with `ui.build` set is built by `accord-executor-ui`; every other ticket gets no `agent:` line and the session uses the plain executor. */
const agentOf = (ctx: CommandContext, ticket: { frontmatter?: { ui?: boolean } }): string | undefined =>
  ticket.frontmatter?.ui === true && ctx.snapshot.config?.ui?.build !== undefined ? UI_EXECUTOR : undefined;

const NEED_TASK = 'give a task number, or --fix <findings file>';
const FIX_ONLY = 'This is the only test command the executor runs for these findings.';
const FIX_NO_COMMAND = 'No test command is configured for this fix: run only the test files you write or change.';
const FIX_NO_PATHS = 'No test command is configured for this fix: its findings name no tracked path for {files}; run only the test files you write or change.';
const MAX_FINDING_PATHS = 200;

/** The tracked files the findings name, as `path` or `path:line` (and `path:line:column`), in the order they first appear, at most 200; a withheld line names none. */
function findingPaths(findings: string, tree: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const line of checkProductText(findings, { maxLine: FINDING_MAX_LINE }).lines) {
    if (line.withheld) continue;
    for (const word of line.text.split(/\s+/)) {
      const token = word.replace(/^[(["'`<{]+/, '').replace(/[)\]"'`>},;.]+$/, '');
      const path = /^(.+?)(?::[0-9]+(?::[0-9]+)?)?$/.exec(token)?.[1];
      if (path !== undefined && tree.has(path) && !out.includes(path)) out.push(path);
      if (out.length >= MAX_FINDING_PATHS) return out;
    }
  }
  return out;
}

/**
 * Phase 08.9.3 D-06: the test lines of a fix brief for a task of repository `repo`: `repos.<repo>.affected` filled with the task's paths of that repository; `repos.<repo>.tests` is never printed (executor rule, as `tests.full`). The findings add no path: the other
 * repository's tracked files are not known here (D-03), and a path a model wrote into a finding must not reach a shell command, so only the paths the plan gave the task are run.
 */
function repoFixTestLines(ctx: CommandContext, repo: string, paths: readonly string[]): string[] {
  const entry = ctx.snapshot.config?.repos !== undefined && Object.hasOwn(ctx.snapshot.config.repos, repo) ? ctx.snapshot.config.repos[repo] : undefined;
  if (entry?.affected === undefined) return [FIX_NO_COMMAND];
  if (entry.affected.includes('{files}') && paths.length === 0) return [`No test command is configured for this fix: the task's files: line names no path of repository ${repo} for {files}; run only the test files you write or change.`];
  return ['Test command: ' + entry.affected.split('{files}').join(paths.map(quote).join(' ')), FIX_ONLY];
}

/** The test lines of a fix brief: `tests.affected` filled with the tracked paths the task and the findings name; `tests.full` is never printed (executor rule). */
function fixTestLines(ctx: CommandContext, paths: readonly string[]): string[] {
  const affected = ctx.snapshot.config?.tests?.affected;
  if (affected === undefined) return [FIX_NO_COMMAND];
  if (affected.includes('{files}') && paths.length === 0) return [FIX_NO_PATHS];
  return ['Test command: ' + affected.split('{files}').join(paths.map(quote).join(' ')), FIX_ONLY];
}

/**
 * Phase 8.5 D-02, D-13, D-21, R-11: `accord brief <id> [task] --fix <findings file>`, the brief of the executor that fixes review, debug or comment findings: the ruleset, the ticket, the
 * findings after the line check, the conventions of the working branch, then only lines accord writes. It has one layout for any claim pin (D-31): no CLI-built fix brief existed before.
 * With no task the work dir is the ticket's own checkout and the fix report is the next `fix-<k>.md`; with a task its worktree and the task's files join the test command. Nothing is
 * written before the findings are read and the task is found.
 * The report contract follows the claim pin too: a ticket claimed at or after FIX_REPORT_KEY_FROM is shown the qualified `places checked:` line (round, number, and from cycle 2 the review record's cycle), an older claim FIX_REPORT_CONTRACT.
 * One thing follows the claim pin: a ticket claimed at or after PRODUCT_RULES_FROM gets the glossary and the rule index after the conventions, as its task brief does; an older claim gets the fix brief it always had.
 */
function briefFix(ctx: CommandContext, id: string, n: number | undefined, ticketFile: string, lane: string | undefined, findingsArg: string, cwd: string, testOnly: boolean): string {
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  // Phase 10 D-11, 10-ac-15: no fix brief is built while a new Must or Should of the review record has no judge verdict (a ticket claimed before JUDGE_FROM, and a lane S ticket, are not asked); refused before anything is read or written.
  const unjudged = judgeProblems(claimed, id);
  if (unjudged.length > 0) throw new UsageError(unjudged.map((p) => p.reason).join('; '));
  const findings = readFindings(resolve(cwd, findingsArg));
  let dir: string;
  let paths: string[] = [];
  // Phase 08.9.3 D-04, D-06, Ruling R15: the repository of a task built elsewhere, whose worktree is the work dir and whose test command is `repos.<name>.affected`
  let repo: string | undefined;
  if (n === undefined) dir = fixWorkRoot(ctx.root, claimed, id);
  else {
    let workDir: string | undefined;
    if (stageOff(ctx.snapshot, id, 'plan')) {
      if (n !== 1) throw new UsageError(`the plan stage is off for lane ${lane} (strictness.stages.${lane}.plan): the whole ticket is task 1, there is no task ${n}`);
    } else {
      const plan = workOf(ctx.snapshot, id)?.plan;
      if (plan === undefined) throw new UsageError('no plan at ' + planFile(id));
      const t = plan.tasks.find((x) => x.n === n);
      if (t === undefined) throw new UsageError(`${planFile(id)} has no "## Task ${n}"`);
      workDir = repoWorkRoot(ctx.root, claimed, id, n, `accord brief ${id} ${n} --fix`);
      repo = workDir === undefined ? undefined : t.repo;
      paths = repo === undefined ? taskPaths(ctx, t) : repoTaskPaths(t, repo);
    }
    dir = (workDir ?? briefWorkRoot(ctx.root, claimed, id, n) ?? ctx.root).replace(/\\/g, '/');
  }
  const named = repo === undefined ? findingPaths(findings, new Set(ctx.snapshot.tree)).filter((p) => !paths.includes(p)) : [];
  const k = prepareFixReport(dir, id);
  const cli = [
    ...(repo === undefined ? [] : ['Repository: ' + repo]),
    'Work dir: ' + dir,
    WORK_DIR_RULE,
    'Report file: ' + fixReportPath(dir, id, k),
    ...(claimPinBefore(claimed, id, FIX_REPORT_KEY_FROM) ? FIX_REPORT_CONTRACT : fixReportContract(workOf(ctx.snapshot, id)?.rounds?.cycles.length ?? 1)).split('\n').filter((l) => l !== ''),
    ...(repo === undefined ? fixTestLines(ctx, [...paths, ...named]) : repoFixTestLines(ctx, repo, paths)),
    OS_SKIP_RULE,
    ...(repo === undefined ? commitRuleLines(ctx, id) : []),
    // R-7: the last line accord writes, so executor.md's last-line rule holds and no skill appends a line to a brief by hand
    ...(testOnly ? [TEST_ONLY_LINE] : []),
  ];
  const ticket = normaliseText(readFileSync(join(ctx.root, ticketFile), 'utf8'));
  return briefText({ role: 'fix-executor', ruleset: cliRuleset(), ticket, section: findingsBlock(findings), conventions: readProductText(ctx.root, { from: 'working' }), ...productReads(ctx, withRulesOf(claimed, id)), cli });
}

export function brief(ctx: CommandContext, id: string, task: string | undefined, options: BriefOptions, cwd: string): number {
  if (task === undefined && options.fix === undefined) throw new UsageError(NEED_TASK);
  if (options.testOnly === true && options.fix === undefined) throw new UsageError('--test-only works only with --fix');
  const n = task === undefined ? undefined : taskNumber(task);
  const ticket = requireLaneTicket(ctx, id);
  // T-04-12: the id names the report path; a ticket file `accord/tickets/...md` loads under the key `..`. Checked after the lookup, so an unknown id
  // keeps its `no ticket` refusal.
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  refuseLaneR(ticket, id, 'plan tasks');
  // D-23: the name is checked before anything is written, so a refused one leaves no report folder behind
  if (options.out !== undefined) checkAgentFile(ctx.root, id, options.out);
  if (options.fix !== undefined) {
    if (ticket.frontmatter?.lane === 'S') throw new UsageError('lane S has no executor: the session fixes the findings itself');
    return emit(ctx, id, briefFix(ctx, id, n, ticket.file, ticket.frontmatter?.lane, options.fix, cwd, options.testOnly === true), options.out, agentOf(ctx, ticket));
  }
  if (n === undefined) throw new UsageError(NEED_TASK);
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  if (stageOff(ctx.snapshot, id, 'plan')) return emit(ctx, id, briefTicket(ctx, claimed, id, n, ticket.file, ticket.frontmatter?.lane), options.out, agentOf(ctx, ticket));
  const plan = workOf(ctx.snapshot, id)?.plan;
  if (plan === undefined) throw new UsageError('no plan at ' + planFile(id));
  const t = plan.tasks.find((x) => x.n === n);
  if (t === undefined) throw new UsageError(`${planFile(id)} has no "## Task ${n}"`);
  const text = normaliseText(readFileSync(join(ctx.root, ticket.file), 'utf8'));
  const section = [`## Task ${t.n}: ${t.title}`, ...t.lines.map((l) => l.text)].join('\n');
  // Blank edge lines go, so a plan with no preamble gives the brief it always did.
  const pre = plan.preamble.split('\n');
  while (pre.length > 0 && pre[0].trim() === '') pre.shift();
  while (pre.length > 0 && pre[pre.length - 1].trim() === '') pre.pop();
  const rules = pre.length > 0 ? pre.join('\n') + '\n\n' : '';
  // Phase 08.9.3 D-04, D-06, Ruling R15: a task of another repository is briefed in that repository's worktree with its test command and no commit rule of this repository (D-03: its conventions are its own)
  const workDir = repoWorkRoot(ctx.root, claimed, id, n);
  const repo = workDir === undefined ? undefined : t.repo;
  const report = reportBlock(ctx, claimed, id, n, workDir ?? briefWorkRoot(ctx.root, claimed, id, n), repo);
  const legacy = repo === undefined && claimPinBefore(claimed, id, PRODUCT_TEXT_FROM);
  const tests = repo === undefined ? testBlock(ctx, t) : repoTestBlock(ctx, t, repo);
  const body = legacy ? legacyBrief(ctx, id, text, rules, section, report, t) : sharedBrief(ctx, text, rules + section, [...linesOf(report), ...linesOf(tests), OS_SKIP_RULE, ...(repo === undefined ? commitRuleLines(ctx, id) : [])], withRulesOf(claimed, id));
  return emit(ctx, id, body, options.out, agentOf(ctx, ticket));
}
