// ST-LN-94 CR-01, CR-02: the research fact of a lane R ticket, read from git: its claim commit's time, and which listed records the branch changed
// after that commit (with no claim commit, from the commit that added the ticket file on), each with the time of its last change. Every git failure is `{ error }`, which core reads as no record of the
// ticket's own (fail closed). This module imports nothing from fs.ts, so fs.ts and claim-facts.ts may both use it.
import { execFileSync } from 'node:child_process';
import { isResearchRecord, subjectsFor } from '@accord-dev/accord-core';
import type { AccordConfig, ResearchFact, Ticket } from '@accord-dev/accord-core';
import { changedPerMergePair, chunks, claimsFromLog, PLAIN_PATH } from './git-batch.js';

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

/** Those of `records` with a change not yet committed. No renames are paired: with several records git would pair a deleted one with a new one of another. */
function uncommittedOf(root: string, records: readonly string[]): string[] {
  const status = execFileSync('git', ['--literal-pathspecs', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', ...records], { cwd: root, ...GIT });
  return status.split('\0').flatMap((e) => (e.length >= 4 && records.includes(e.slice(3)) ? [e.slice(3)] : []));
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
    if (o.rev === undefined) for (const path of uncommittedOf(root, records)) changed[path] = Math.max(changed[path] ?? 0, o.now);
    return { ...claimTime, changed: { ...changed } };
  } catch (e) {
    return { error: `git failed reading the research of ${t.id}: ${why(e)}` };
  }
}

/** How a ticket is read in the batch: where its commits start, whether the default ref's commits are left out, and its claim's time. */
interface Batched {
  id: string;
  records: string[];
  start: string;
  offDefault: boolean;
  claimTime?: number;
  /** The ticket file, for a ticket with no claim commit: it must differ from the start, or the adding commit is not the one the per-ticket walk would find. */
  added?: string;
}

/** Every commit reachable from `from`, itself included, over the parent graph. */
function reachable(graph: ReadonlyMap<string, readonly string[]>, from: string): Set<string> {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const sha = stack.pop()!;
    if (seen.has(sha)) continue;
    seen.add(sha);
    stack.push(...(graph.get(sha) ?? []));
  }
  return seen;
}

/**
 * The one commit that adds each of `paths` in the history of `rev`, one log for each chunk. A path is left out when it is added more than once, deleted, or
 * created by a merge commit itself (absent from every parent): the walk of the per-ticket reader can then end at that merge and find no adding commit, where
 * the full history still shows one. A merge is shown by its combined diff, which lists a file only when it differs from every parent.
 */
function addedOnce(root: string, rev: string, paths: readonly string[]): Map<string, string> {
  const added = new Map<string, string[]>(paths.map((p) => [p, []]));
  const unsure = new Set<string>();
  for (const part of chunks(paths, (p) => p)) {
    const log = execFileSync(
      'git',
      ['--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--no-renames', '--full-history', '--diff-merges=combined', '--diff-filter=AD', '--name-status', '-z',
        '--format=%x01%H', rev, '--', ...part],
      { cwd: root, ...GIT },
    );
    // With -z each commit reads \x01<sha>, NUL, then a newline (an empty field for a merge) and pairs of a status and a path, each NUL-terminated. A status is one
    // letter, or for a merge one letter for each parent.
    let sha: string | undefined;
    let status: string | undefined;
    for (const field of log.split('\0')) {
      const item = field.startsWith('\n') ? field.slice(1) : field;
      if (item === '') continue;
      if (status !== undefined) {
        const commits = added.get(item);
        if (commits !== undefined && status === 'A') commits.push(sha!);
        else if (commits !== undefined && (status === 'D' || /^A+$/.test(status))) unsure.add(item);
        else if (commits === undefined && !paths.some((p) => item.startsWith(p + '/'))) throw new Error(`addedOnce: the log names a file nobody asked about: ${JSON.stringify(item)}`);
        status = undefined;
      } else if (item.startsWith('\u0001')) sha = item.slice(1).toLowerCase();
      else if (/^[A-Z]+$/.test(item) && sha !== undefined) status = item;
      else throw new Error(`addedOnce: unexpected log field ${JSON.stringify(item)}`);
    }
  }
  return new Map([...added].flatMap(([path, commits]): [string, string][] => (commits.length === 1 && !unsure.has(path) ? [[path, commits[0]]] : [])));
}

/** For each of `records`, the commits of the history of `rev` that are no merge and changed it, each with its author time. One log for each chunk. */
function changesOf(root: string, rev: string, records: readonly string[]): Map<string, { sha: string; time: number }[]> {
  const changes = new Map(records.map((p) => [p, [] as { sha: string; time: number }[]]));
  for (const part of chunks(records, (p) => p)) {
    const log = execFileSync(
      'git',
      ['--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--no-renames', '--full-history', '--no-merges', '-z', '--format=%x01%H %at', '--name-only',
        rev, '--', ...part],
      { cwd: root, ...GIT },
    );
    let commit: { sha: string; time: number } | undefined;
    for (const field of log.split('\0')) {
      const item = field.startsWith('\n') ? field.slice(1) : field;
      if (item === '') continue;
      if (item.startsWith('\u0001')) {
        const [sha, time] = item.slice(1).split(' ');
        commit = { sha: sha.toLowerCase(), time: Number(time) };
        continue;
      }
      const seen = changes.get(item);
      if (commit !== undefined && seen !== undefined) seen.push(commit);
      else if (!records.some((p) => item.startsWith(p + '/'))) throw new Error(`changesOf: unexpected log field ${JSON.stringify(item)}`);
    }
  }
  return changes;
}

/**
 * The facts of `tickets`, each equal to what gitResearchFact gives, from a number of git calls that does not grow with the tickets: one log of the history and
 * one rev-list of the default ref for the claims, one log of the ticket files for the tickets with no claim, one log of the records, one merge base, one
 * comparison and, for the working tree, one status. Which commits are a ticket's own is read off the parent graph by ancestry alone. A ticket this cannot
 * read is left to gitResearchFact by being absent from the answer. Throws when a step fails or prints a line it should not.
 */
function batchedFacts(
  root: string,
  tickets: readonly Ticket[],
  o: { ref: string | undefined; rev?: string; now: number; config?: Pick<AccordConfig, 'commits'> },
): Map<string, ResearchFact> {
  const rev = o.rev ?? 'HEAD';
  const plain = tickets.flatMap((t) => {
    const records = [...new Set((t.frontmatter?.research ?? []).filter(isResearchRecord))];
    return ['accord/tickets/' + t.id + '.md', ...records].every((p) => PLAIN_PATH.test(p)) ? [{ id: t.id, records }] : [];
  });
  const facts = new Map<string, ResearchFact>();
  if (plain.length === 0) return facts;
  const { chosen, onRef, graph } = claimsFromLog(root, plain.map((t) => t.id), o.ref, o.config, rev);
  const full = [...graph.keys()].at(-1)!;
  const claimless = plain.filter((t) => chosen.get(t.id) === undefined).map((t) => 'accord/tickets/' + t.id + '.md');
  const adding = claimless.length === 0 ? new Map<string, string>() : addedOnce(root, rev, claimless);
  const batch: Batched[] = plain.flatMap(({ id, records }): Batched[] => {
    const claim = chosen.get(id);
    if (claim === 'read') return [];
    if (claim !== undefined) return [{ id, records, start: claim.sha, offDefault: onRef !== undefined && !onRef.has(claim.sha), claimTime: claim.time }];
    const path = 'accord/tickets/' + id + '.md';
    const commit = adding.get(path);
    const parent = commit === undefined ? undefined : graph.get(commit)?.[0];
    return parent === undefined ? [] : [{ id, records, start: parent, offDefault: false, added: path }];
  });
  if (batch.length === 0) return facts;

  const records = [...new Set(batch.flatMap((t) => t.records))];
  const changes = records.length === 0 ? new Map<string, { sha: string; time: number }[]>() : changesOf(root, rev, records);
  const behind = new Map<string, Set<string>>();
  const latestOf = batch.map((t) => {
    let before = behind.get(t.start);
    if (before === undefined) behind.set(t.start, (before = reachable(graph, t.start)));
    const latest = new Map<string, number>();
    for (const path of t.records) {
      for (const { sha, time } of changes.get(path)!) {
        if (!graph.has(sha)) throw new Error(`batchedFacts: commit ${sha} is not in the history of ${rev}`);
        if (!before.has(sha) && !(t.offDefault && onRef!.has(sha))) latest.set(path, Math.max(latest.get(path) ?? 0, time));
      }
    }
    return latest;
  });

  const bases = batch.some((t, i) => t.offDefault && latestOf[i].size > 0) ? mergeBases(root, full, o.ref!) : [];
  const points = [...new Set([...batch.flatMap((t, i) => (latestOf[i].size > 0 || t.added !== undefined ? [t.start] : [])), ...bases])];
  const asked = [...new Set([...latestOf.flatMap((latest) => [...latest.keys()]), ...batch.flatMap((t) => (t.added === undefined ? [] : [t.added]))])];
  const differs = new Map<string, Set<string>>();
  if (points.length > 0 && asked.length > 0) {
    for (const part of chunks(asked, (p) => p)) for (const [path, pairs] of differingFrom(root, full, points, part)) differs.set(path, pairs);
  }
  const differsFrom = (path: string, point: string): boolean => differs.get(path)!.has(full + ' ' + point);

  const uncommitted = new Set<string>();
  if (o.rev === undefined) {
    for (const part of chunks(records, (p) => p)) for (const path of uncommittedOf(root, part)) uncommitted.add(path);
  }

  batch.forEach((t, i) => {
    if (t.added !== undefined && !differsFrom(t.added, t.start)) return;
    const changed: Record<string, number> = Object.create(null);
    const points = [t.start, ...(t.offDefault ? bases : [])];
    for (const [path, at] of latestOf[i]) if (points.every((p) => differsFrom(path, p))) changed[path] = at;
    for (const path of t.records) if (uncommitted.has(path)) changed[path] = Math.max(changed[path] ?? 0, o.now);
    facts.set(t.id, { ...(t.claimTime === undefined ? {} : { claimTime: t.claimTime }), changed: { ...changed } });
  });
  return facts;
}

/**
 * CR-01: the research facts of every lane R ticket of `tickets` that lists a research path, read at HEAD (`rev` undefined) or at `rev`, in the order of the
 * tickets. Two or more are read together (batchedFacts); a ticket the batch leaves out, and every ticket when a shared step fails, is read by gitResearchFact,
 * so no ticket is ever answered from a part of what git was asked.
 */
export function researchFactsFor(
  root: string,
  tickets: Record<string, Ticket>,
  o: { ref: string | undefined; rev?: string; now?: number; config?: Pick<AccordConfig, 'commits'> },
): Record<string, ResearchFact> | undefined {
  const asked = Object.values(tickets).filter((t) => t.frontmatter?.lane === 'R' && (t.frontmatter.research ?? []).length > 0);
  if (asked.length === 0) return undefined;
  const read = { ref: o.ref, ...(o.rev === undefined ? {} : { rev: o.rev }), now: o.now ?? Math.floor(Date.now() / 1000), ...(o.config === undefined ? {} : { config: o.config }) };
  let together = new Map<string, ResearchFact>();
  if (asked.length > 1) {
    try {
      together = batchedFacts(root, asked, read);
    } catch {
      // every ticket is read on its own below
    }
  }
  return Object.fromEntries(asked.map((t) => [t.id, together.get(t.id) ?? gitResearchFact(root, t, read)]));
}
