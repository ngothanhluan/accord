// ST-LN-94 CR-01, CR-02: the research fact of a lane R ticket, read from git: its claim commit's time, and which listed records the branch changed
// after that commit (with no claim commit, from the commit that added the ticket file on), each with the time of its last change. Every git failure is `{ error }`, which core reads as no record of the
// ticket's own (fail closed). This module imports nothing from fs.ts, so fs.ts and claim-facts.ts may both use it.
import { execFileSync } from 'node:child_process';
import { isResearchRecord, subjectsFor } from '@accord-dev/accord-core';
import type { AccordConfig, ResearchFact, Ticket } from '@accord-dev/accord-core';
import { changedPerMergePair } from './git-batch.js';

const GIT = {
  encoding: 'utf8' as const,
  stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
};

/**
 * One `claim: <id>` commit: its sha and its author time in seconds since the epoch (ST-LN-94 D-11: the research clock starts there). REVIEW2
 * WR-03: the author time, which a rebase keeps; a rebase or `git pull --rebase` sets the committer time to now.
 */
export interface Claim {
  sha: string;
  time: number;
}

/**
 * The commits reachable from `rev` (and not from the `notIn` refs) whose subject is exactly one of `subjects` (ST-LN-50 D-06: the claim subjects of the ticket,
 * the current template's and every legacy one's, from subjectsFor(config, 'claim', id)), oldest first (topological: a claim is never listed before its ancestor,
 * whatever the commit dates).
 */
export function claimsOf(root: string, subjects: readonly string[], notIn: string[], rev = 'HEAD'): Claim[] {
  // `--grep` only narrows the log (it also matches `claim: <id>0` and a body line; git ORs several), so each subject is compared exactly.
  const log = execFileSync(
    'git',
    ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--fixed-strings', ...subjects.map((s) => '--grep=' + s), '--topo-order', '--reverse', '--format=%H %at %s', rev, ...notIn],
    { cwd: root, ...GIT },
  );
  const wanted = new Set(subjects);
  const hits: Claim[] = [];
  for (const line of log.split('\n')) {
    const space = line.indexOf(' ');
    const second = space > 0 ? line.indexOf(' ', space + 1) : -1;
    if (second > 0 && wanted.has(line.slice(second + 1))) {
      hits.push({ sha: line.slice(0, space).toLowerCase(), time: Number(line.slice(space + 1, second)) });
    }
  }
  return hits;
}

/**
 * The commit a ticket's claim is read at (ST-LN-91 D-15): the newest `claim: <id>` commit reachable from `rev` (HEAD by default) and not from
 * the default ref `ref`, else the newest one overall. `offDefault` says which: the first is a claim on a working branch, whose own commits are
 * those not on `ref`. At `ref` itself only the second is asked. `config` is the team's `commits.subjects` and `commits.legacy_subjects`; undefined looks for today's subject only.
 */
export function claimCommitOf(
  root: string,
  id: string,
  ref: string | undefined,
  rev = 'HEAD',
  config?: Pick<AccordConfig, 'commits'>,
): { claim: Claim; offDefault: boolean } | undefined {
  const subjects = subjectsFor(config, 'claim', id);
  const off = ref === rev ? [] : claimsOf(root, subjects, ref === undefined ? [] : ['--not', ref], rev);
  if (off.length > 0) return { claim: off[off.length - 1], offDefault: ref !== undefined };
  const any = ref === undefined ? [] : claimsOf(root, subjects, [], rev);
  return any.length > 0 ? { claim: any[any.length - 1], offDefault: false } : undefined;
}

/** REVIEW2 CR-01: the newest commit reachable from `rev` that adds `path` (topological order) and its first parent; undefined when none does. Pathspec literal. */
function addedBy(root: string, rev: string, path: string): { sha: string; parent: string | undefined } | undefined {
  const log = execFileSync(
    'git',
    ['--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--no-renames', '--diff-filter=A', '--topo-order', '--format=%H %P', rev, '--', path],
    { cwd: root, ...GIT },
  );
  const [sha, parent] = log.split('\n')[0].trim().split(' ');
  return sha === '' ? undefined : { sha, parent };
}

/** What `git merge-base --all` prints for `rev` and the default ref `ref`: empty when the two histories share no commit. */
function mergeBases(root: string, rev: string, ref: string): string[] {
  try {
    return execFileSync('git', ['merge-base', '--all', rev, ref], { cwd: root, ...GIT }).split('\n').map((l) => l.trim()).filter((l) => l !== '');
  } catch (e) {
    if ((e as { status?: number }).status === 1) return []; // exit 1 is no common commit
    throw e;
  }
}

/**
 * For each of `records`, the commits of `points` it differs from at `rev`, as `<rev> <point>`; all commit ids are full. One `git diff-tree`, which compares
 * object names only, so a clone without file contents is enough. Each point has an input line of its own: git reads about a thousand characters of a
 * line and drops the comparisons past them without an error, so the lines stay short, and `--always` gets one block back for every line, which the
 * parser counts. The first substitute parent on a line is `rev` itself, since with one alone git names no parent. Names are NUL-separated, never quoted.
 */
export function differingFrom(root: string, rev: string, points: readonly string[], records: readonly string[]): Map<string, Set<string>> {
  const differs = new Map(records.map((r) => [r, new Set<string>()]));
  const out = execFileSync('git', ['--literal-pathspecs', 'diff-tree', '--stdin', '--always', '-m', '-r', '-z', '--name-only', '--no-renames', '--pretty=oneline', '--', ...records], {
    cwd: root,
    ...GIT,
    stdio: ['pipe', 'pipe', 'pipe'],
    input: points.map((p) => rev + ' ' + rev + ' ' + p + '\n').join(''),
  });
  changedPerMergePair(out, differs, 'differingFrom', { rev, points });
  return differs;
}

/** Which of `records` hold another content at `rev` than at `start` and at every commit of `bases`; all commit ids are full. */
export function countedRecords(root: string, rev: string, start: string, bases: readonly string[], records: readonly string[]): Set<string> {
  const points = [...new Set([start, ...bases])];
  const differs = differingFrom(root, rev, points, records);
  return new Set(records.filter((r) => points.every((p) => differs.get(r)!.has(rev + ' ' + p))));
}

const why = (e: unknown): string => {
  const err = e as { stderr?: string | Buffer; message?: string };
  const text = (typeof err.stderr === 'string' ? err.stderr : err.stderr?.toString('utf8')) ?? '';
  return (text.trim() || err.message || String(e)).split('\n')[0];
};

/**
 * CR-01, CR-02: the research fact of lane R ticket `t` at `rev`: HEAD and its working tree (`rev` undefined), the default ref, or (REVIEW2
 * WR-01) the tip of the claimed branch the main checkout reads the ticket from. A listed record counts as changed when both hold: a commit that is
 * no merge, among the ticket's own, changed it; and at `rev` it differs from what it was where those commits start (the claim commit, or the parent of
 * the commit that added the ticket file) and, for a claim the default ref does not hold, from what every merge base of `rev` and that ref holds. So a
 * record edited and then put back does not count. Neither question needs git's history simplification, which drops commits behind a merge.
 * - The claim is the one accord budget clocks from (claimCommitOf at `rev`). A claim off the default ref counts only the commits after it that
 *   the default ref does not hold, so a record another ticket merged into the default branch is not this ticket's; a claim the default ref holds
 *   counts every commit after it on `rev` (the ticket's branch merged).
 * - REVIEW2 CR-01: with no claim commit reachable from `rev` (the default branch after a squash merge, or a rebase merge that dropped an empty
 *   claim commit), the commits counted are the one that added the ticket file on `rev` and every later one, and the fact has no `claimTime`, so
 *   the record's Spent line alone judges the timebox. A record last changed before the ticket file was added is still evidence. No such commit
 *   is an error. When that commit has no parent there is nothing to compare with, and a changed record counts when `rev` holds it.
 * - At HEAD, a listed record with a change not yet committed (staged, unstaged or untracked) counts as changed at `now` (seconds).
 * The time of a record's change is the latest author time (REVIEW2 WR-03, kept by a rebase) among the commits that changed it. File names are
 * read NUL-separated and unquoted (REVIEW2 WR-02). Pathspecs are literal.
 */
export function gitResearchFact(root: string, t: Ticket, o: { ref: string | undefined; rev?: string; now: number; config?: Pick<AccordConfig, 'commits'> }): ResearchFact {
  try {
    const records = [...new Set((t.frontmatter?.research ?? []).filter(isResearchRecord))];
    const rev = o.rev ?? 'HEAD';
    const found = claimCommitOf(root, t.id, o.ref, rev, o.config);
    let range: string[];
    let start: string | undefined;
    if (found === undefined) {
      const ticketPath = 'accord/tickets/' + t.id + '.md';
      const added = addedBy(root, rev, ticketPath);
      if (added === undefined) return { error: `${t.id} has no claim: ${t.id} commit, and no commit adds ${ticketPath}, to count its research from` };
      range = [rev, '--not', added.sha + '^@'];
      start = added.parent;
    } else {
      range = [`${found.claim.sha}..${rev}`, ...(found.offDefault && o.ref !== undefined ? ['--not', o.ref] : [])];
      start = found.claim.sha;
    }
    const claimTime = found === undefined ? {} : { claimTime: found.claim.time };
    const changed: Record<string, number> = Object.create(null);
    if (records.length === 0) return { ...claimTime, changed: { ...changed } };
    const log = execFileSync(
      'git',
      ['--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--no-renames', '--full-history', '--no-merges', '-z', '--format=%x01%at', '--name-only',
        ...range, '--', ...records],
      { cwd: root, ...GIT },
    );
    // With -z each commit reads \x01<time>, NUL, then a newline and its paths, each NUL-terminated.
    let time: number | undefined;
    const latest = new Map<string, number>();
    for (const field of log.split('\0')) {
      const item = field.startsWith('\n') ? field.slice(1) : field;
      if (item.startsWith('\u0001')) time = Number(item.slice(1));
      else if (item !== '' && time !== undefined && records.includes(item)) latest.set(item, Math.max(latest.get(item) ?? 0, time));
    }
    if (latest.size > 0) {
      const full = execFileSync('git', ['rev-parse', '--verify', rev + '^{commit}'], { cwd: root, ...GIT }).trim();
      const touched = [...latest.keys()];
      const kept =
        start === undefined
          ? new Set(execFileSync('git', ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--name-only', full, '--', ...touched], { cwd: root, ...GIT }).split('\0'))
          : countedRecords(root, full, start, found?.offDefault === true && o.ref !== undefined ? mergeBases(root, full, o.ref) : [], touched);
      for (const [path, at] of latest) if (kept.has(path)) changed[path] = at;
    }
    if (o.rev === undefined) {
      const status = execFileSync('git', ['--literal-pathspecs', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', ...records], { cwd: root, ...GIT });
      const entries = status.split('\0');
      for (const e of entries) {
        if (e.length < 4) continue;
        const path = e.slice(3);
        if (records.includes(path)) changed[path] = Math.max(changed[path] ?? 0, o.now);
      }
    }
    return { ...claimTime, changed: { ...changed } };
  } catch (e) {
    return { error: `git failed reading the research of ${t.id}: ${why(e)}` };
  }
}

/** CR-01: the research facts of every lane R ticket of `tickets` that lists a research path, read at HEAD (`rev` undefined) or at `rev`. */
export function researchFactsFor(
  root: string,
  tickets: Record<string, Ticket>,
  o: { ref: string | undefined; rev?: string; now?: number; config?: Pick<AccordConfig, 'commits'> },
): Record<string, ResearchFact> | undefined {
  const now = o.now ?? Math.floor(Date.now() / 1000);
  const out: Record<string, ResearchFact> = {};
  for (const t of Object.values(tickets)) {
    if (t.frontmatter?.lane !== 'R' || (t.frontmatter.research ?? []).length === 0) continue;
    out[t.id] = gitResearchFact(root, t, { ref: o.ref, ...(o.rev === undefined ? {} : { rev: o.rev }), now, ...(o.config === undefined ? {} : { config: o.config }) });
  }
  return Object.keys(out).length === 0 ? undefined : out;
}
