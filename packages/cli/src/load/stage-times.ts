// The boundary commits of a ticket's stages, read from git for `accord show <id> --json` and the dashboard's `currentDetail`: at most two logs, both over the commits HEAD holds
// and the default ref lacks. Display only: no gate, lint rule or round command reads any of it. Core does the arithmetic (status/stage-times.ts); this file only says which commit ends which stage.
import { execFileSync } from 'node:child_process';
import type { ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { matchesSubject, parseLedger, SAFE_ID, stageOff, stageTimes, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot, StageTime } from '@accord-dev/accord-core';
import { doneRef } from './fs.js';

/** A commit of the branch: its sha, author time in epoch seconds and subject. Author time, since a rebase rewrites the committer's. */
interface Commit {
  sha: string;
  at: number;
  subject: string;
}

/** A line a commit added to a file of the ticket, with that commit's author time. */
interface Added {
  at: number;
  file: string;
  text: string;
}

// The lines that can mark a boundary; git reads this as an extended regular expression and shows only the files whose change holds one.
const BOUNDARY_LINE = '^(approved_hash|ac_hash|verified_hash|verdict):|^[[:space:]]*[-*+][[:space:]]+task[[:space:]]+[1-9][0-9]*[[:space:]]+done[[:space:]]';

const OPTIONS: ExecFileSyncOptionsWithStringEncoding = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };

function branchCommits(root: string, ref: string): Commit[] {
  const raw = execFileSync(
    'git',
    // the two flags that keep log.showSignature out of the output sit next to `log` as spawn-surface.test.ts reads them
    ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--format=%H%x09%at%x09%s', 'HEAD', `^${ref}`, '--'],
    { ...OPTIONS, cwd: root, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } },
  );
  const out: Commit[] = [];
  for (const line of raw.split('\n')) {
    const m = /^([0-9a-f]{40,64})\t([0-9]+)\t(.*)$/.exec(line.replace(/\r$/, ''));
    if (m !== null) out.push({ sha: m[1], at: Number(m[2]), subject: m[3] });
  }
  return out;
}

/** The added lines of one `git log -p` output; each commit starts with a `\x01<author time>` line, and the flags fix the `a/` and `b/` prefixes whatever the user's diff config says. */
function addedLines(raw: string): Added[] {
  const out: Added[] = [];
  let at = 0;
  let file = '';
  let inHunk = false;
  for (const line of raw.split('\n')) {
    if (line.startsWith('\x01')) {
      at = Number(line.slice(1));
      inHunk = false;
    } else if (line.startsWith('diff --git ')) {
      inHunk = false;
    } else if (!inHunk && line.startsWith('+++ ')) {
      file = line.slice(6).replace(/\t?\r?$/, '');
    } else if (line.startsWith('@@ ')) {
      inHunk = true;
    } else if (inHunk && line.startsWith('+')) {
      out.push({ at, file, text: line.slice(1).replace(/\r$/, '') });
    }
  }
  return out;
}

/** The boundary lines each commit of the branch added to the ticket's file and folder, newest commit first. */
function boundaryLines(root: string, ref: string, id: string): Added[] {
  const raw = execFileSync(
    'git',
    [
      '--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--format=%x01%at', '-p', `-G${BOUNDARY_LINE}`,
      '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=100000', '--src-prefix=a/', '--dst-prefix=b/',
      'HEAD', `^${ref}`, '--', `accord/tickets/${id}.md`, `accord/tickets/${id}/`,
    ],
    { ...OPTIONS, cwd: root, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } },
  );
  return addedLines(raw);
}

/**
 * Where the build ends: the newest of the commits the plan tasks' done lines name. A named commit that is no longer on the branch (a rebase leaves the old sha in the record) is replaced by the oldest
 * commit that added that line. Undefined while a task has no done line, or neither commit can be found.
 */
function buildEnd(tasks: number[], done: Record<string, string>, id: string, commits: Commit[], added: Added[]): number | undefined {
  const ledger = `accord/tickets/${id}/ledger.md`;
  let end: number | undefined;
  for (const n of tasks) {
    if (!Object.hasOwn(done, String(n))) return undefined;
    const sha = done[String(n)].toLowerCase();
    let at = commits.find((c) => c.sha.startsWith(sha))?.at;
    if (at === undefined) {
      const recorded = added.filter((a) => a.file === ledger && parseLedger(ledger, a.text).done[String(n)]?.toLowerCase() === sha);
      at = recorded[recorded.length - 1]?.at;
    }
    if (at === undefined) return undefined;
    end = end === undefined ? at : Math.max(end, at);
  }
  return end;
}

/**
 * The figures of ticket `id` in the checkout `root`. `known` is the default ref the caller's load already resolved. None for an id that is no safe id (no git process is started for it), no default ref,
 * a branch with no claim commit, or any git failure: the figures are display only and never fail the command that shows them.
 */
export function readStageTimes(root: string, snapshot: RepoSnapshot, id: string, known?: string): StageTime[] {
  if (!SAFE_ID.test(id) || !Object.hasOwn(snapshot.tickets, id)) return [];
  try {
    const ref = known ?? doneRef(root);
    if (ref === undefined) return [];
    const commits = branchCommits(root, ref);
    // git lists newest first: the oldest claim commit is where the first stage begins
    const claim = commits.filter((c) => matchesSubject(snapshot.config, 'claim', id, c.subject)).at(-1);
    if (claim === undefined) return [];
    const added = boundaryLines(root, ref, id);
    const work = workOf(snapshot, id);
    const tasks = stageOff(snapshot, id, 'plan') ? [1] : (work?.plan?.tasks.map((t) => t.n) ?? []);
    const build = tasks.length === 0 ? undefined : buildEnd(tasks, work?.ledger?.done ?? {}, id, commits, added);
    const plan = commits.find((c) => matchesSubject(snapshot.config, 'plan_ready', id, c.subject) && (build === undefined || c.at <= build))?.at;
    return stageTimes(
      { start: claim.at, stages: [{ stage: 'intent', end: undefined }, { stage: 'plan', end: plan }, { stage: 'build', end: build }] },
      commits.map((c) => c.at),
    );
  } catch {
    return [];
  }
}
