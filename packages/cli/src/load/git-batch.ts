// What the batched git readers share: how a list of paths is cut into command lines, one parser for each of the two answers git gives them, and the one log
// that tells which claim commit every ticket has.
// A parser throws on any line it does not expect and never skips one, so the reader falls back to its per-ticket read instead of answering from half an answer.
import { execFileSync } from 'node:child_process';
import { FULL_SHA, FULL_SHA_SOURCE, subjectsFor } from '@accord-dev/accord-core';
import type { AccordConfig } from '@accord-dev/accord-core';
import type { Claim } from './research-facts.js';

const GIT = {
  encoding: 'utf8' as const,
  stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
};

/** A path made only of characters git prints unquoted and a command line takes as they are, so a name in git's output is compared by exact equality. */
export const PLAIN_PATH = /^[A-Za-z0-9._/-]+$/;

/** The line `git diff-tree --stdin -m --pretty=oneline` prints before the names that differ between one merge and one of its parents. */
const MERGE_HEADER = new RegExp(`^(${FULL_SHA_SOURCE}) \\(from (${FULL_SHA_SOURCE})\\)(?: |$)`);

/**
 * `items` in order, cut into chunks of one git call each: a chunk ends at `count` items or at `chars` characters, whichever comes first.
 * `textOf` gives an item as it stands on the command line, and each item also takes one separator. An item longer than `chars` is a chunk of its own.
 * Windows allows 32,767 characters for the whole command line; 24,000 for the paths leaves room for the rest of the line.
 */
export function chunks<T>(items: readonly T[], textOf: (item: T) => string, count = 200, chars = 24_000): T[][] {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(chars) || chars < 1) throw new Error(`chunks: a chunk of ${count} items and ${chars} characters`);
  const parts: T[][] = [];
  let part: T[] = [];
  let used = 0;
  for (const item of items) {
    const length = textOf(item).length + 1;
    if (part.length > 0 && (part.length >= count || used + length > chars)) {
      parts.push(part);
      part = [];
      used = 0;
    }
    part.push(item);
    used += length;
  }
  if (part.length > 0) parts.push(part);
  return parts;
}

/** Reads `git log --format=%x01%H --name-only`: adds each commit to the set `into` holds for every name listed under it. `who` names the reader in an error. */
export function namesPerCommit(text: string, into: ReadonlyMap<string, Set<string>>, who: string): void {
  for (const record of text.split('\x01')) {
    const lines = record.split('\n').map((l) => l.replace(/\r$/, ''));
    const sha = lines[0].trim().toLowerCase();
    if (sha === '' && lines.every((l) => l === '')) continue;
    if (!FULL_SHA.test(sha)) throw new Error(`${who}: unexpected log line ${JSON.stringify(lines[0])}`);
    for (const name of lines.slice(1)) {
      if (name === '') continue;
      const commits = into.get(name);
      if (commits === undefined) throw new Error(`${who}: the log names a file nobody asked about: ${JSON.stringify(name)}`);
      commits.add(sha);
    }
  }
}

/**
 * Reads `git diff-tree --stdin -m -r --name-only --pretty=oneline`: adds `<merge> <parent>` to the set `into` holds for every name that differs between the two.
 *
 * With `asked`, the text is the NUL-separated form (`-z --always`) of one input line `<rev> <rev> <point>` for each of `asked.points`, in their order. Git
 * then answers each line with one block, headed `<rev> (from <point>)` when names differ and a bare `<rev>` when none does. A missing, extra or other
 * block throws, so a line git did not compare is never read as one with no difference. A name under a folder that has the name of an asked path is left out:
 * the pathspec lists it, but it is not that path.
 */
export function changedPerMergePair(text: string, into: ReadonlyMap<string, Set<string>>, who: string, asked?: { rev: string; points: readonly string[] }): void {
  let pair: string | undefined;
  let blocks = 0;
  for (const raw of text.split(asked === undefined ? '\n' : '\0')) {
    const line = asked === undefined ? raw.replace(/\r$/, '') : raw;
    if (line === '') continue;
    const pairs = into.get(line);
    if (pairs !== undefined) {
      if (pair === undefined) throw new Error(`${who}: a file name before any merge`);
      pairs.add(pair);
      continue;
    }
    const header = MERGE_HEADER.exec(line);
    if (asked !== undefined) {
      if (header === null && [...into.keys()].some((name) => line.startsWith(name + '/'))) continue;
      const point = asked.points[blocks++];
      const differs = header !== null && header[1] === asked.rev && header[2] === point;
      const same = header === null && point !== undefined && (line === asked.rev || line.startsWith(asked.rev + ' '));
      if (!differs && !same) throw new Error(`${who}: unexpected diff-tree line ${JSON.stringify(line)}`);
      pair = differs ? asked.rev + ' ' + point : undefined;
      continue;
    }
    if (header === null) throw new Error(`${who}: unexpected diff-tree line ${JSON.stringify(line)}`);
    pair = header[1] + ' ' + header[2];
  }
  if (asked !== undefined && blocks !== asked.points.length) throw new Error(`${who}: git answered ${blocks} of ${asked.points.length} comparisons`);
}

/** One commit of the whole-history log claimsFromLog reads: its sha, author time and parents (a root commit has none). */
interface Hit {
  sha: string;
  time: number;
  parents: string[];
}

/** The answer claimsFromLog gives per id: a claim, no claim, or `read` (claimCommitOf must choose). */
export type Chosen = Claim | undefined | 'read';

/**
 * Which claim commit each id has at `rev`, from one log of the whole history of `rev` and (with a default ref) one `rev-list` of that ref: two git processes for
 * any number of ids. claimCommitOf's answer is the last `claim: <id>` commit of `rev` outside the default ref, else the last one overall; both are the last hit of
 * a topological log. A filtered log and the whole-history one order two commits that are not ancestor-related differently, so the last hit counts only when it
 * descends from every other hit of the same set (a descendant comes after its ancestors in every topological order); otherwise that id is `read` alone by
 * claimCommitOf. No `--grep` here: a subject counts by exact equality with subjectsFor, as claimsOf compares it.
 * `onRef` is the set of commits of the default ref (undefined with no default ref): a claim in it is its own merge base with the ref. `graph` maps every commit of
 * `rev` to its parents, oldest first (the order of this log), so `rev` itself is its last key.
 */
export function claimsFromLog(
  root: string,
  ids: readonly string[],
  ref: string | undefined,
  config: Pick<AccordConfig, 'commits'> | undefined,
  rev: string,
): { chosen: Map<string, Chosen>; onRef: Set<string> | undefined; graph: Map<string, string[]> } {
  const byId = new Map<string, Hit[]>(ids.map((id) => [id, []]));
  const bySubject = new Map<string, string[]>();
  for (const id of ids) {
    for (const subject of subjectsFor(config, 'claim', id)) bySubject.set(subject, [...(bySubject.get(subject) ?? []), id]);
  }
  const log = execFileSync(
    'git',
    ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--topo-order', '--reverse', '--format=%H%x00%P%x00%at%x00%s', rev],
    { cwd: root, ...GIT },
  );
  const graph = new Map<string, string[]>();
  for (const line of log.split('\n')) {
    if (line === '') continue;
    const fields = line.split('\0');
    if (fields.length !== 4 || !FULL_SHA.test(fields[0])) throw new Error(`claimsFromLog: unexpected log line ${JSON.stringify(line)}`);
    const sha = fields[0].toLowerCase();
    const parents = fields[1].split(' ').filter((p) => p !== '').map((p) => p.toLowerCase());
    graph.set(sha, parents);
    const named = bySubject.get(fields[3]);
    if (named === undefined) continue;
    const hit: Hit = { sha, time: Number(fields[2]), parents };
    for (const id of named) byId.get(id)!.push(hit);
  }
  const onRef = ref === undefined ? undefined : new Set(execFileSync('git', ['rev-list', ref], { cwd: root, ...GIT }).split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l !== ''));
  const descendsFromAll = (last: Hit, others: Hit[]): boolean => {
    const missing = new Set(others.map((h) => h.sha));
    const seen = new Set<string>([last.sha]);
    const stack = [...last.parents];
    while (missing.size > 0 && stack.length > 0) {
      const next = stack.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      missing.delete(next);
      stack.push(...(graph.get(next) ?? []));
    }
    return missing.size === 0;
  };
  const chosen = new Map<string, Chosen>();
  for (const id of ids) {
    const all = byId.get(id)!;
    const off = onRef === undefined ? all : all.filter((h) => !onRef.has(h.sha));
    const set = off.length > 0 ? off : all;
    if (set.length === 0) {
      chosen.set(id, undefined);
      continue;
    }
    const last = set[set.length - 1];
    chosen.set(id, set.length === 1 || descendsFromAll(last, set.slice(0, -1)) ? { sha: last.sha, time: last.time } : 'read');
  }
  return { chosen, onRef, graph };
}
