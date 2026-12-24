// The boundary commits of a ticket's stages, read from git for `accord show <id> --json` and the dashboard's `currentDetail`: at most two logs, both over the commits HEAD holds
// and the default ref lacks. Display only: no gate, lint rule or round command reads any of it. Core does the arithmetic (status/stage-times.ts); this file only says which commit ends which stage.
import { execFileSync } from 'node:child_process';
import type { ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { finishedStages, matchesSubject, parseLedger, progressOf, SAFE_ID, stageOff, stageTimes, workOf } from '@accord-dev/accord-core';
import type { RepoSnapshot, Stage, StageTime } from '@accord-dev/accord-core';
import { doneRef } from './fs.js';

/** A commit of the branch: its sha, author time in epoch seconds and subject. Author time, since a rebase rewrites the committer's. */
interface Commit {
  sha: string;
  at: number;
  subject: string;
}

/** A line a commit added to a file of the ticket, with that commit's author time; `front` when it stands in the file's frontmatter. */
interface Added {
  at: number;
  file: string;
  text: string;
  front: boolean;
}

// The lines that can mark a boundary; git reads this as an extended regular expression and shows only the files whose change holds one.
const BOUNDARY_LINE = [
  '^(approved_hash|ac_hash|verified_hash|verdict):',
  '^[[:space:]]*[-*+][[:space:]]+task[[:space:]]+[1-9][0-9]*[[:space:]]+done[[:space:]]',
  '^##[[:space:]]+Round[[:space:]]+[0-9]+[[:space:]]+head[[:space:]]',
].join('|');
const ROUND_HEADING = /^##\s+Round\s+[0-9]+\s+head\s+/i;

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

/** The boundary lines the branch added, and the frontmatter lines its commits took away. */
interface Changed {
  added: Added[];
  removed: Added[];
}

/** One side of a file's diff, the old or the new, fed that side's lines in order from line `start`: true for a line that stands in the frontmatter. */
function frontmatterSide(start: number): (body: string) => boolean {
  let line = start;
  let open = false;
  let closed = false;
  return (body) => {
    if (line === 1) open = body.replace(/^\uFEFF/, '').trimEnd() === '---';
    else if (open && !closed && body.trimEnd() === '---') closed = true;
    line++;
    return open && !closed;
  };
}

/**
 * The added lines, and the removed frontmatter lines, of one `git log -p` output that carries each file whole: a commit starts with a `\x01<author time>` line, and the lines of the old and the new file are each
 * counted from 1, so a line between the opening `---` and the closing one is known to be frontmatter. A line of the text that only reads like a key is not.
 */
function changedLines(raw: string): Changed {
  const out: Added[] = [];
  const removed: Added[] = [];
  let at = 0;
  let file = '';
  let inHunk = false;
  // two sides: when every line of a file changes, as with its line endings, git prints every `-` line before the first `+` line
  let before = frontmatterSide(0);
  let after = frontmatterSide(0);
  for (const row of raw.split('\n')) {
    const text = row.replace(/\r$/, '');
    if (text.startsWith('\x01')) {
      at = Number(text.slice(1));
      inHunk = false;
    } else if (text.startsWith('diff --git ')) {
      inHunk = false;
    } else if (!inHunk && text.startsWith('+++ ')) {
      file = text.slice(6).replace(/\t$/, '');
    } else if (text.startsWith('@@ ')) {
      inHunk = true;
      before = frontmatterSide(Number(/-([0-9]+)/.exec(text)?.[1] ?? '0'));
      after = frontmatterSide(Number(/\+([0-9]+)/.exec(text)?.[1] ?? '0'));
    } else if (inHunk && !text.startsWith('-') && !text.startsWith('\\')) {
      // a context line, an added one, or a blank context line that diff.suppressBlankEmpty left without its space
      const body = text.slice(1);
      const front = after(body);
      if (text.startsWith('+')) out.push({ at, file, text: body, front });
      else before(body);
    } else if (inHunk && text.startsWith('-') && before(text.slice(1))) {
      removed.push({ at, file, text: text.slice(1), front: true });
    }
  }
  return { added: out, removed };
}

/** The boundary lines each commit of the branch added to the ticket's file and folder, or took out of a frontmatter. */
function boundaryLines(root: string, ref: string, id: string): Changed {
  const raw = execFileSync(
    'git',
    [
      '--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--format=%x01%at', '-p', `-G${BOUNDARY_LINE}`,
      '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=100000', '--src-prefix=a/', '--dst-prefix=b/',
      'HEAD', `^${ref}`, '--', `accord/tickets/${id}.md`, `accord/tickets/${id}/`,
    ],
    { ...OPTIONS, cwd: root, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } },
  );
  return changedLines(raw);
}

// By author time, never by the order git listed them: a rebase gives its commits one committer time, and git then has no order to keep.
const earliest = (times: number[]): number | undefined => (times.length === 0 ? undefined : Math.min(...times));
const latest = (times: number[]): number | undefined => (times.length === 0 ? undefined : Math.max(...times));

/**
 * The time of the commit a record names by `sha`. A named commit that is no longer on the branch (a rebase leaves the old sha in the record) is replaced by the first commit that added
 * the line that names it, the lines `names` picks.
 */
function namedAt(sha: string, commits: Commit[], added: Added[], names: (line: Added) => boolean): number | undefined {
  const prefix = sha.toLowerCase();
  return commits.find((c) => c.sha.startsWith(prefix))?.at ?? earliest(added.filter(names).map((a) => a.at));
}

/** Where the build ends on a lane with a plan: the newest of the commits the tasks' done lines name. Undefined while a task has no done line, or its commit cannot be found. */
function tasksEnd(tasks: number[], done: Record<string, string>, ledger: string, commits: Commit[], added: Added[]): number | undefined {
  const ends: number[] = [];
  for (const n of tasks) {
    if (!Object.hasOwn(done, String(n))) return undefined;
    const sha = done[String(n)];
    const end = namedAt(sha, commits, added, (a) => a.file === ledger && parseLedger(ledger, a.text).done[String(n)] === sha);
    if (end === undefined) return undefined;
    ends.push(end);
  }
  return latest(ends);
}

/**
 * The figures of ticket `id` in the checkout `root`. `known` is the default ref the caller's load already resolved. None for an id that is no safe id or a ticket with no finished stage (no git
 * process is started for either), no default ref, a branch with no claim commit, or any git failure: the figures are display only and never fail the command that shows them.
 */
export function readStageTimes(root: string, snapshot: RepoSnapshot, id: string, known?: string): StageTime[] {
  if (!SAFE_ID.test(id) || !Object.hasOwn(snapshot.tickets, id)) return [];
  try {
    const ticket = snapshot.tickets[id];
    const lane = ticket.frontmatter?.lane;
    const progress = progressOf(snapshot, ticket);
    if (lane === undefined || progress === undefined) return [];
    const stages = finishedStages(lane, progress.stage, (stage) => stageOff(snapshot, id, stage));
    if (stages.length === 0) return [];
    const ref = known ?? doneRef(root);
    if (ref === undefined) return [];
    const commits = branchCommits(root, ref);
    const subjectOf = (name: 'claim' | 'plan_ready'): number[] => commits.filter((c) => matchesSubject(snapshot.config, name, id, c.subject)).map((c) => c.at);
    const start = earliest(subjectOf('claim'));
    if (start === undefined) return [];
    const { added, removed } = boundaryLines(root, ref, id);
    const file = `accord/tickets/${id}.md`;
    const review = `accord/tickets/${id}/review.md`;
    const keyIn = (lines: Added[], name: string): number[] => lines.filter((a) => a.file === file && a.front && a.text.startsWith(name + ':')).map((a) => a.at);
    const key = (name: string): number[] => keyIn(added, name);
    // An approval that stood before this branch: its first commit to touch the key takes the old line away. What the branch records is then a later approval, and timing intent to it
    // would count the build a second time, so the stage is left blank.
    const approval = lane === 'S' || lane === 'R' ? 'ac_hash' : 'approved_hash';
    const approved = earliest(key(approval));
    const replaced = earliest(keyIn(removed, approval));
    const work = workOf(snapshot, id);
    let build: number | undefined;
    if (lane === 'S') {
      // lane S has no tasks: its build ends at the commit the first review round was given
      const head = work?.rounds?.cycles.flatMap((c) => c.rounds).find((r) => r.head !== undefined)?.head;
      build = head === undefined ? undefined : namedAt(head, commits, added, (a) => a.file === review && ROUND_HEADING.test(a.text) && a.text.includes(head));
    } else {
      const tasks = stageOff(snapshot, id, 'plan') ? [1] : (work?.plan?.tasks.map((t) => t.n) ?? []);
      build = tasksEnd(tasks, work?.ledger?.done ?? {}, `accord/tickets/${id}/ledger.md`, commits, added);
    }
    const ends: Partial<Record<Stage, number>> = {
      intent: approved !== undefined && replaced !== undefined && replaced <= approved ? undefined : approved,
      plan: latest(subjectOf('plan_ready').filter((at) => build === undefined || at <= build)),
      build,
      review: latest(added.filter((a) => a.file === review && a.text.startsWith('verdict:')).map((a) => a.at)),
      verify: earliest(key('verified_hash')),
    };
    return stageTimes({ start, stages: stages.map((stage) => ({ stage, end: ends[stage] })) }, commits.map((c) => c.at));
  } catch {
    return [];
  }
}
