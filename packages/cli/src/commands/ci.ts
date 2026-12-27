// Phase 10 D-14, 10-ac-23: `accord ci <id>` waits for the workflow runs on a commit with `gh` and runs no model, as `accord pr wait` does, and ends with one verdict. It asks on a rhythm (the loop of pr-wait.ts), reads only (`gh run list`
// today, and with --required `gh run view`, `gh repo view` and three `gh api` reads, all GETs), and writes nothing: no ticket, record, ref or GitHub setting. It leaves out the workflow named in `.github/workflows/accord.yml`
// unless --with-accord, because its run on the commit it gates is red by construction (verify-ci.md); the limits are verify-ci.md's: no run within ten minutes of the start, a run not completed thirty minutes after it was first seen.
// The last stdout line of a run is one final line: `ci: passed <sha>: <n> runs`, `ci: failed <sha>: <names>` and `ci: not checked: <reason>` with exit 0, and `ci: unavailable: <reason>` with exit 2 (`gh` missing, logged out, or
// five polls in a row failed). A failed read is never taken for a result. Every name printed passes `checkName`.
// With --only-accord the same wait counts the accord workflow's run alone, then reads that run's jobs and, when it failed, its failed log (`gh run view`), and ends with `accord check on <sha>: ...`.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FULL_SHA, accordJobOf, accordRunVerdict, CI_APPEAR_LIMIT_MS, CI_COMPLETE_LIMIT_MS, ciVerdict, failingRules, requiredLine, usableBranch, workflowNameOf } from '@accord-dev/accord-core';
import type { CiRun, CiVerdict, Read, WaitVerdict } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { ghFirstLine, ghRun } from '../load/gh.js';
import type { CommandContext } from '../run.js';
import { PR_WAIT_EVERY_MS, PR_WAIT_FAIL_STREAK, PR_WAIT_HOST_STOP_MINUTES, PR_WAIT_MARGIN_MINUTES, waitLoop } from './pr-wait.js';
import { ID } from './worktree.js';

/** The whole wait ends before the host stops a background command, less the margin of `accord pr wait`: verify-ci.md's ten and thirty minutes fit in it with room. */
export const CI_LIMIT_MS = (PR_WAIT_HOST_STOP_MINUTES - PR_WAIT_MARGIN_MINUTES) * 60_000;
const WORKFLOWS = '.github/workflows';
const ACCORD_FILE = 'accord.yml';
const SHA = /^[0-9a-fA-F]{7,64}$/;
/** An answer of `gh` that no later poll can mend: `gh` is not installed, or it is not logged in. */
const NO_GH = /gh auth login|not logged in|GH_TOKEN/i;

export interface CiOptions {
  commit?: string;
  withAccord?: boolean;
  required?: boolean;
  onlyAccord?: boolean;
}

/** A synchronous sleep, as pr-wait.ts: the commands of the CLI are synchronous. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** `gh` by name with an argument array and no shell, from this checkout (`ghRun` of load/gh.ts). */
function gh(ctx: CommandContext, args: string[]): string {
  return ghRun(ctx.root, args, ctx.env);
}

/** The full id of the commit `arg` names (HEAD when none is given): a hexadecimal id only, which `git rev-parse --verify` must resolve to a commit of this repository. A usage error otherwise, before `gh` is asked. */
function commitOf(root: string, arg: string | undefined): string {
  if (arg !== undefined && !SHA.test(arg)) throw new UsageError('not a commit id (give the hexadecimal id): ' + arg.slice(0, 80).replace(/[^\x20-\x7e]/g, ''));
  let out: string;
  try {
    out = execFileSync('git', ['-c', 'log.showSignature=false', 'rev-parse', '--verify', '--quiet', `${arg ?? 'HEAD'}^{commit}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 }).trim();
  } catch {
    throw new UsageError(arg === undefined ? 'this repository has no commit to wait for' : `not a commit of this repository: ${arg}`);
  }
  if (!FULL_SHA.test(out)) throw new UsageError('git did not name a commit');
  return out;
}

/** What `.github/workflows/` holds: the workflow files (regular files, never a link), the accord one's text, and the name its runs go by. */
interface Workflows {
  /** Workflow files other than `accord.yml`. */
  others: number;
  accordText?: string;
  /** The `name:` of accord.yml, else its path: how `gh run list` names its runs. */
  accordName?: string;
}

function workflowsOf(root: string): Workflows {
  const dir = join(root, WORKFLOWS);
  let names: string[] = [];
  try {
    if (lstatSync(dir).isDirectory()) names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && /\.ya?ml$/i.test(e.name)).map((e) => e.name);
  } catch {
    names = [];
  }
  const others = names.filter((n) => n !== ACCORD_FILE).length;
  if (!names.includes(ACCORD_FILE)) return { others };
  let text: string | undefined;
  try {
    text = readFileSync(join(dir, ACCORD_FILE), 'utf8');
  } catch {
    text = undefined;
  }
  return { others, ...(text === undefined ? {} : { accordText: text, accordName: workflowNameOf(text) ?? `${WORKFLOWS}/${ACCORD_FILE}` }) };
}

/** The runs `gh run list --json` printed. An answer that is not a list of runs is a failed read: a half-read list is never taken for a quiet one. */
function runsOf(text: string): CiRun[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error('gh printed no list of runs');
  return list.map((e): CiRun => {
    const r = e as { databaseId?: unknown; workflowName?: unknown; status?: unknown; conclusion?: unknown };
    if (typeof r.workflowName !== 'string' || typeof r.status !== 'string') throw new Error('gh printed a run with no workflow name or status');
    return { ...(typeof r.databaseId === 'number' ? { databaseId: r.databaseId } : {}), workflowName: r.workflowName, status: r.status, conclusion: typeof r.conclusion === 'string' ? r.conclusion : null };
  });
}

function listRuns(ctx: CommandContext, sha: string): CiRun[] {
  return runsOf(gh(ctx, ['run', 'list', '--commit', sha, '--limit', '100', '--json', 'databaseId,workflowName,status,conclusion']));
}

/** The one line a verdict is printed as. */
function finalLine(v: Exclude<CiVerdict, { kind: 'pending' }>, short: string): string {
  switch (v.kind) {
    case 'passed':
      return `ci: passed ${short}: ${v.runs} runs`;
    case 'failed':
      return `ci: failed ${short}: ${v.names.join(', ')}`;
    case 'not-checked':
      return `ci: not checked: ${v.reason}`;
  }
}

/** One read of `gh`: its answer parsed as JSON, or the first line of what it said when the call failed or printed no JSON. A failed read is never taken for an answer. */
function readJson(ctx: CommandContext, args: string[]): Read<unknown> {
  try {
    return { ok: true, value: JSON.parse(gh(ctx, args)) as unknown };
  } catch (err) {
    return { ok: false, message: ghFirstLine(err) };
  }
}

/**
 * The accord check's name (verify-ci.md, Required check step 1): the job of the run of the accord workflow listed on the commit, from `gh run view <id> --json jobs`; with no such run listed, the job in
 * `.github/workflows/accord.yml`. A run with more than one job names no check.
 */
function checkNameOf(ctx: CommandContext, sha: string, flows: Workflows): Read<string> {
  const fromFile = (): Read<string> => (flows.accordText === undefined ? { ok: false, message: 'no accord workflow file' } : accordJobOf(flows.accordText));
  let runId: number | undefined;
  try {
    runId = listRuns(ctx, sha).find((r) => r.workflowName === flows.accordName && typeof r.databaseId === 'number' && Number.isSafeInteger(r.databaseId) && r.databaseId > 0)?.databaseId;
  } catch {
    runId = undefined; // the list could not be read: the file is the one source left (the reads below say what `gh` says)
  }
  if (runId === undefined) return fromFile();
  const view = readJson(ctx, ['run', 'view', String(runId), '--json', 'jobs']);
  if (!view.ok) return { ok: false, message: view.message };
  const jobs = (view.value as { jobs?: unknown } | null)?.jobs;
  const names = Array.isArray(jobs) ? jobs.flatMap((j) => (typeof (j as { name?: unknown } | null)?.name === 'string' ? [(j as { name: string }).name] : [])) : [];
  if (names.length === 1) return { ok: true, value: names[0] };
  return { ok: false, message: names.length === 0 ? 'the accord run lists no job' : 'the accord run has more than one job' };
}

/** verify-ci.md, Required check, steps 2 and 3: the default branch, then three plain reads of that one branch; the line itself is `requiredLine` of core. */
function requiredOf(ctx: CommandContext, sha: string, flows: Workflows): string {
  const job = checkNameOf(ctx, sha, flows);
  let branch: string;
  let first: Read<unknown>;
  try {
    branch = gh(ctx, ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name']).trim();
    first = usableBranch(branch) ? { ok: true, value: null } : { ok: false, message: 'default branch name not usable' };
  } catch (err) {
    branch = '';
    first = { ok: false, message: ghFirstLine(err) };
  }
  if (!first.ok) return requiredLine({ job, rules: first, protection: first, strict: first });
  return requiredLine({
    job,
    rules: readJson(ctx, ['api', `repos/{owner}/{repo}/rules/branches/${branch}`]),
    protection: readJson(ctx, ['api', `repos/{owner}/{repo}/branches/${branch}`, '--jq', '.protection']),
    // the last read prints `true` or `false`, which is JSON as well
    strict: readJson(ctx, ['api', `repos/{owner}/{repo}/branches/${branch}/protection`, '--jq', '.required_status_checks.strict']),
  });
}

/** How one wait on the runs of a commit ended: with what `judge` made of them, with a `gh` that gives no answer, or at the limit. */
type Waited<T> = { kind: 'found'; value: T } | { kind: 'unavailable'; said: string } | { kind: 'limit'; waitedMs: number };

/** Ask for the runs of `sha` until `judge` returns something; each run carries how long ago the wait first listed it, told apart by its id (the thirty-minute clock of verify-ci.md). */
function waitForRuns<T>(ctx: CommandContext, sha: string, judge: (runs: CiRun[], waitedMs: number) => T | undefined): Waited<T> {
  const start = Date.now();
  const seen = new Map<string, number>();
  const result: { found?: { value: T }; unavailable?: string } = {};
  const pending: WaitVerdict = { kind: 'pending', ignored: 0 };
  // the loop of pr-wait.ts ends on any verdict that is not `pending`; what this wait found is kept here and the loop is told to stop
  const stop: WaitVerdict = { kind: 'closed', number: 0 };
  const poll = (): WaitVerdict => {
    let list: CiRun[];
    try {
      list = listRuns(ctx, sha);
    } catch (err) {
      const said = ghFirstLine(err);
      if ((err as { code?: unknown }).code === 'ENOENT' || NO_GH.test(said)) {
        result.unavailable = said;
        return stop;
      }
      throw err;
    }
    const now = Date.now();
    const aged = list.map((r, i): CiRun => {
      const key = r.databaseId === undefined ? `${r.workflowName}#${i}` : String(r.databaseId);
      if (!seen.has(key)) seen.set(key, now);
      return { ...r, ageMs: now - (seen.get(key) as number) };
    });
    const value = judge(aged, now - start);
    if (value === undefined) return pending;
    result.found = { value };
    return stop;
  };
  const end = waitLoop({ poll, now: Date.now, sleep: sleepSync, everyMs: PR_WAIT_EVERY_MS, limitMs: CI_LIMIT_MS, failStreak: PR_WAIT_FAIL_STREAK });
  if (result.unavailable !== undefined) return { kind: 'unavailable', said: result.unavailable };
  if (end.kind === 'unreadable') return { kind: 'unavailable', said: `${end.streak} polls in a row failed (last: ${end.last}); check gh auth status and gh --version` };
  if (result.found !== undefined) return { kind: 'found', value: result.found.value };
  return { kind: 'limit', waitedMs: end.kind === 'limit' ? end.waitedMs : Date.now() - start };
}

/** Why the failed run failed: the rule ids of its failed log and, quoted, the refusal that has none, or else the failing line. A log that cannot be read says so; the run stays failed. */
function failedWhy(ctx: CommandContext, id: number): string {
  let log: string;
  try {
    log = gh(ctx, ['run', 'view', String(id), '--log-failed']);
  } catch {
    return '(the log could not be read)';
  }
  const { rules, line } = failingRules(log);
  const why = [rules.join(', '), line === undefined ? '' : `"${line}"`].filter((part) => part !== '').join('; ');
  return why === '' ? '(the log holds no failing line)' : why;
}

/**
 * `--only-accord`: wait for the accord workflow's run on the commit alone, judge it by its jobs and end with the line verify copies, `accord check on <sha>: passed`, `failed: <why>` or `not checked: <reason>`,
 * exit 0 for each. A failed run's id is on a `run:` line before it. A job list that cannot be read is never passed.
 */
function onlyAccord(ctx: CommandContext, sha: string, flows: Workflows): number {
  const short = sha.slice(0, 7);
  const say = (line: string): void => void ctx.stdout.write(line + '\n');
  const told = (verdict: string): number => {
    say(`accord check on ${short}: ${verdict}`);
    return 0;
  };
  const name = flows.accordName;
  if (name === undefined) return told('not checked: no accord workflow');
  say(`ci: waiting for the accord run on ${short}, limit ${CI_LIMIT_MS / 60_000} minutes`);
  const end = waitForRuns<CiRun | string>(ctx, sha, (runs, waitedMs) => {
    // a later run of the same commit replaces an earlier one, which the workflow's concurrency cancels
    const newest = runs.filter((r) => r.workflowName === name).sort((a, b) => (b.databaseId ?? 0) - (a.databaseId ?? 0))[0];
    if (newest === undefined) return waitedMs >= CI_APPEAR_LIMIT_MS ? `no accord run on ${short} within ten minutes` : undefined;
    if (newest.status === 'completed') return newest;
    return (newest.ageMs ?? 0) >= CI_COMPLETE_LIMIT_MS ? 'still running after thirty minutes' : undefined;
  });
  if (end.kind === 'unavailable') {
    say(`ci: unavailable: ${end.said}`);
    return 2;
  }
  if (end.kind === 'limit') return told(`not checked: still waiting after ${Math.round(end.waitedMs / 60_000)} minutes`);
  if (typeof end.value === 'string') return told(`not checked: ${end.value}`);
  const id = end.value.databaseId;
  if (id === undefined || !Number.isSafeInteger(id) || id <= 0) return told('not checked: gh named no id for the accord run');
  const view = readJson(ctx, ['run', 'view', String(id), '--json', 'jobs']);
  if (!view.ok) return told(`not checked: the jobs of run ${id} cannot be read (${view.message})`);
  const verdict = accordRunVerdict((view.value as { jobs?: unknown } | null)?.jobs, end.value.conclusion);
  if (verdict.kind === 'passed') return told('passed');
  if (verdict.kind === 'not-checked') return told(`not checked: ${verdict.reason}`);
  say(`run: ${id}`);
  return told(`failed: ${failedWhy(ctx, id)}`);
}

/**
 * Wait for the runs on a commit of ticket `id`'s checkout and print the verdict. Exit 0 with one final line (passed, failed or not checked), exit 2 with `ci: unavailable: ...` when `gh` is missing, not logged in, or five polls in a
 * row failed, and a usage error for an id or a commit that is not one. The verb reads no claim pin: it applies to every ticket.
 */
export function ci(ctx: CommandContext, id: string, o: CiOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  const beside = [...(o.withAccord === true ? ['--with-accord'] : []), ...(o.required === true ? ['--required'] : [])];
  if (o.onlyAccord === true && beside.length > 0) throw new UsageError(`--only-accord waits for the accord run alone: give it without ${beside.join(' and ')}`);
  const sha = commitOf(ctx.root, o.commit);
  const short = sha.slice(0, 7);
  const flows = workflowsOf(ctx.root);
  if (o.onlyAccord === true) return onlyAccord(ctx, sha, flows);
  // --required reads whether the accord check is a merge gate: one line, no wait, exit 0 (a failed read is told in the line)
  if (o.required === true) {
    ctx.stdout.write(requiredOf(ctx, sha, flows) + '\n');
    return 0;
  }
  if (flows.others === 0 && !(o.withAccord === true && flows.accordText !== undefined)) {
    ctx.stdout.write(`ci: not checked: ${o.withAccord === true ? 'no workflow file' : "no workflow other than accord's"}\n`);
    return 0;
  }

  ctx.stdout.write(`ci: waiting for the runs on ${short}, limit ${CI_LIMIT_MS / 60_000} minutes\n`);
  const end = waitForRuns(ctx, sha, (runs, waitedMs) => {
    const v = ciVerdict(runs, { ...(flows.accordName === undefined ? {} : { accord: flows.accordName }), ...(o.withAccord === true ? { withAccord: true } : {}), sha: short, waitedMs });
    return v.kind === 'pending' ? undefined : v;
  });
  if (end.kind === 'unavailable') {
    ctx.stdout.write(`ci: unavailable: ${end.said}\n`);
    return 2;
  }
  // at the limit with no verdict: every run is told by verify-ci.md's own limits before this, so this ends a wait that went on for another reason
  ctx.stdout.write(end.kind === 'found' ? finalLine(end.value, short) + '\n' : `ci: not checked: still waiting after ${Math.round(end.waitedMs / 60_000)} minutes\n`);
  return 0;
}
