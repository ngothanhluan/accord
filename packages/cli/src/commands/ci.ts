// Phase 10 D-14, 10-ac-23: `accord ci <id>` waits for the workflow runs on a commit with `gh` and runs no model, as `accord pr wait` does, and ends with one verdict. It asks on a rhythm (the loop of pr-wait.ts), reads only (`gh run list`
// today, and with --required `gh run view`, `gh repo view` and three `gh api` reads, all GETs), and writes nothing: no ticket, record, ref or GitHub setting. It leaves out the workflow named in `.github/workflows/accord.yml`
// unless --with-accord, because its run on the commit it gates is red by construction (verify-ci.md); the limits are verify-ci.md's: no run within ten minutes of the start, a run not completed thirty minutes after it was first seen.
// The last stdout line of a run is one final line: `ci: passed <sha>: <n> runs`, `ci: failed <sha>: <names>` and `ci: not checked: <reason>` with exit 0, and `ci: unavailable: <reason>` with exit 2 (`gh` missing, logged out, or
// five polls in a row failed). A failed read is never taken for a result. Every name printed passes `checkName`.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ciVerdict, workflowNameOf } from '@accord-dev/accord-core';
import type { CiRun, CiVerdict, WaitVerdict } from '@accord-dev/accord-core';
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
  if (!/^[0-9a-f]{40,64}$/.test(out)) throw new UsageError('git did not name a commit');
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

/**
 * Wait for the runs on a commit of ticket `id`'s checkout and print the verdict. Exit 0 with one final line (passed, failed or not checked), exit 2 with `ci: unavailable: ...` when `gh` is missing, not logged in, or five polls in a
 * row failed, and a usage error for an id or a commit that is not one. The verb reads no claim pin: it applies to every ticket.
 */
export function ci(ctx: CommandContext, id: string, o: CiOptions): number {
  if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  const sha = commitOf(ctx.root, o.commit);
  const short = sha.slice(0, 7);
  const flows = workflowsOf(ctx.root);
  if (flows.others === 0 && !(o.withAccord === true && flows.accordText !== undefined)) {
    ctx.stdout.write(`ci: not checked: ${o.withAccord === true ? 'no workflow file' : "no workflow other than accord's"}\n`);
    return 0;
  }

  ctx.stdout.write(`ci: waiting for the runs on ${short}, limit ${CI_LIMIT_MS / 60_000} minutes\n`);
  const start = Date.now();
  // the thirty-minute clock of a run starts at the first poll that lists it (verify-ci.md); a run is told apart by its id
  const seen = new Map<string, number>();
  const result: { verdict?: Exclude<CiVerdict, { kind: 'pending' }>; unavailable?: string } = {};
  const pending: WaitVerdict = { kind: 'pending', ignored: 0 };
  // the loop of pr-wait.ts ends on any verdict that is not `pending`; a verdict of this command is kept here and the loop is told to stop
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
    const v = ciVerdict(aged, { ...(flows.accordName === undefined ? {} : { accord: flows.accordName }), ...(o.withAccord === true ? { withAccord: true } : {}), sha: short, waitedMs: now - start });
    if (v.kind === 'pending') return pending;
    result.verdict = v;
    return stop;
  };
  const end = waitLoop({ poll, now: Date.now, sleep: sleepSync, everyMs: PR_WAIT_EVERY_MS, limitMs: CI_LIMIT_MS, failStreak: PR_WAIT_FAIL_STREAK });
  if (result.unavailable !== undefined) {
    ctx.stdout.write(`ci: unavailable: ${result.unavailable}\n`);
    return 2;
  }
  if (end.kind === 'unreadable') {
    ctx.stdout.write(`ci: unavailable: ${end.streak} polls in a row failed (last: ${end.last}); check gh auth status and gh --version\n`);
    return 2;
  }
  if (result.verdict !== undefined) {
    ctx.stdout.write(finalLine(result.verdict, short) + '\n');
    return 0;
  }
  // the limit passed with no verdict: every run is told by verify-ci.md's own limits before this, so this ends a wait that went on for another reason
  ctx.stdout.write(`ci: not checked: still waiting after ${Math.round((end.kind === 'limit' ? end.waitedMs : Date.now() - start) / 60_000)} minutes\n`);
  return 0;
}
