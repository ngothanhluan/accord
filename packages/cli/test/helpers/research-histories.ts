// What the tests of the batched research read share: how a ticket is read one by one and together, a frozen copy of the reader the rule replaced, and the
// generated histories. They are judged by the per-ticket reader, by a model of the rule that reads no git answer about contents, and against the frozen copy.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ResearchFact, Ticket } from '@accord-dev/accord-core';
import { expect } from 'vitest';
import { CONFIG, laneTicket, P } from '../../../../test/helpers/lane.js';
import { claimCommitOf, gitResearchFact, researchFactsFor } from '../../src/load/research-facts.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, writeFiles } from './repo.js';

export const MAIN = 'refs/heads/main';
export const NOW = 2_000_000_000;
export const REC = (name: string) => `accord/research/2026-11-20-${name}.md`;

/** A ticket as the readers see it: only its id, lane and listed records are read. */
export const ticket = (id: string, records: string[]): Ticket => ({ id, frontmatter: { lane: 'R', research: records } }) as unknown as Ticket;
export const byId = (tickets: Ticket[]): Record<string, Ticket> => Object.fromEntries(tickets.map((t) => [t.id, t]));

export const eachAlone = (repo: string, tickets: Ticket[], rev: string | undefined, ref: string | undefined = MAIN): Record<string, ResearchFact> =>
  Object.fromEntries(tickets.map((t) => [t.id, gitResearchFact(repo, t, { ref, ...(rev === undefined ? {} : { rev }), now: NOW })]));
export const together = (repo: string, tickets: Ticket[], rev: string | undefined, ref: string | undefined = MAIN) =>
  researchFactsFor(repo, byId(tickets), { ref, ...(rev === undefined ? {} : { rev }), now: NOW });

export const R1 = ticket('R-1', [REC('one'), REC('shared')]);
export const R2 = ticket('R-2', [REC('two'), REC('shared')]);

const dirs: string[] = [];
/** Removes every sandbox onMain made in the test that just ran. */
export function cleanSandboxes(): void {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
}

/** A sandbox on main with a fixture identity, holding the config and `files` in one commit. */
export function onMain(files: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', MAIN);
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  gitRun(repo, 'config', 'core.autocrlf', 'false');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, ...files });
  commitMsg(repo, 'base', at(0));
  return repo;
}

/** A moment `n` minutes after a fixed start, so two commits made in one test never share a second. */
export const at = (n: number): Date => new Date(Date.UTC(2026, 10, 1, 12, n, 0));
export const commit = (repo: string, message: string, files: Record<string, string> = {}, minute = 1) => {
  writeFiles(repo, files);
  return commitMsg(repo, message, at(minute), Object.keys(files).length === 0);
};
export const sw = (repo: string, ...args: string[]) => gitRun(repo, 'switch', '-q', ...args);
/** Merges `ref`, then writes `files` over whatever git made of the two sides. */
export const mergeAs = (repo: string, ref: string, files: Record<string, string>) => {
  try {
    gitRun(repo, 'merge', '-q', '--no-ff', '--no-commit', ref);
  } catch {
    // a conflict: the files below resolve it
  }
  writeFiles(repo, files);
  commitMsg(repo, 'merge ' + ref, at(20));
};

export const R3 = ticket('R-3', [REC('three')]);
export const RECORDS = { [REC('one')]: 'first\n', [REC('two')]: 'first\n', [REC('shared')]: 'first\n', [REC('three')]: 'first\n' };
export const ticketFiles = (...ids: string[]) => Object.fromEntries(ids.map((id) => [P(id), laneTicket(id, { lane: 'R' })]));

const GIT = { encoding: 'utf8' as const, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } };
const git = (root: string, ...args: string[]): string => execFileSync('git', args, { cwd: root, ...GIT, stdio: ['ignore', 'pipe', 'pipe'] });

/** What the frozen reader answered, and where it counted from, so a test need not ask git that again. */
export interface Before {
  fact: ResearchFact;
  claim?: { sha: string; offDefault: boolean };
  added?: string;
}

/**
 * The research reader as it stood before the rule changed, frozen here so the generated histories can show where the two differ: it listed a record
 * that git's default log for the path named, with the first time that log printed. It is a copy on purpose and is not to follow the reader.
 */
export function readerBefore(root: string, t: Ticket, o: { ref: string; rev?: string; now: number }): Before {
  try {
    const records = [...new Set(t.frontmatter?.research ?? [])];
    const rev = o.rev ?? 'HEAD';
    const found = claimCommitOf(root, t.id, o.ref, rev);
    let adding: string | undefined;
    let range: string[];
    if (found === undefined) {
      const added = git(root, '--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--no-renames', '--diff-filter=A', '--topo-order', '--format=%H', rev, '--', P(t.id))
        .split('\n')[0]
        .trim();
      if (added === '') return { fact: { error: 'none' } };
      adding = added;
      range = [rev, '--not', added + '^@'];
    } else range = [`${found.claim.sha}..${rev}`, ...(found.offDefault ? ['--not', o.ref] : [])];
    const changed: Record<string, number> = {};
    const log = git(root, '--literal-pathspecs', '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--no-renames', '-z', '--format=%x01%at', '--name-only', ...range, '--', ...records);
    let time: number | undefined;
    for (const field of log.split('\0')) {
      const item = field.startsWith('\n') ? field.slice(1) : field;
      if (item.startsWith('\u0001')) time = Number(item.slice(1));
      else if (item !== '' && time !== undefined && records.includes(item) && !Object.hasOwn(changed, item)) changed[item] = time;
    }
    if (o.rev === undefined) {
      const entries = git(root, '--literal-pathspecs', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...records).split('\0');
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (e.length < 4) continue;
        if (records.includes(e.slice(3))) changed[e.slice(3)] = Math.max(changed[e.slice(3)] ?? 0, o.now);
        if (e[0] === 'R' || e[0] === 'C') i++;
      }
    }
    const fact = { ...(found === undefined ? {} : { claimTime: found.claim.time }), changed };
    return { fact, ...(found === undefined ? { added: adding } : { claim: { sha: found.claim.sha, offDefault: found.offDefault } }) };
  } catch {
    return { fact: { error: 'git' } };
  }
}

/** A small seeded generator (mulberry32), so a failing history can be built again from its seed. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Node {
  mark: number;
  parents: Node[];
  files: Map<string, string>;
  time: number;
  /** The record contents a squash commit brought over from a branch. */
  squashed?: Set<string>;
}

interface History {
  seed: number;
  stream: string[];
  tickets: Ticket[];
  /** The branch the history is read at. */
  read: string;
  nodes: Map<number, Node>;
  heads: Map<string, Node>;
}

const ancestorsOf = (from: Node): Set<Node> => {
  const seen = new Set<Node>();
  const stack = [from];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (seen.has(node)) continue;
    seen.add(node);
    stack.push(...node.parents);
  }
  return seen;
};
/** The common ancestors of the two that are no ancestor of another common ancestor, as `git merge-base --all` names them. */
const mergeBasesOf = (a: Node, b: Node): Node[] => {
  const other = ancestorsOf(b);
  const common = [...ancestorsOf(a)].filter((n) => other.has(n));
  return common.filter((n) => !common.some((m) => m !== n && ancestorsOf(m).has(n)));
};

const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}`;

/** One history of branches, merges, squash merges, reverts, repeated claims and tickets with no claim, as a `git fast-import` stream. */
function history(seed: number, firstMark: number): History {
  const rand = random(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
  const chance = (p: number) => rand() < p;
  const stream: string[] = [];
  const nodes = new Map<number, Node>();
  const heads = new Map<string, Node>();
  const tickets = [R1, R2];
  const paths = [REC('one'), REC('two'), REC('shared')];
  let mark = firstMark;
  let version = 0;
  const fresh = (): string => `text ${seed} ${++version}\n`;
  // author times are shuffled, so the newest commit of a log is not always the latest one
  const time = (): number => 1_700_000_000 + Math.floor(rand() * 1_000_000);

  const write = (branch: string, message: string, parents: Node[], files: Map<string, string>): Node => {
    const node: Node = { mark: ++mark, parents, files, time: time() };
    const who = `a <a@x.io> ${node.time} +0000`;
    stream.push(
      `commit refs/heads/h${seed}/${branch}\n`,
      `mark :${node.mark}\n`,
      `author ${who}\n`,
      `committer ${who}\n`,
      data(message) + '\n',
      ...(parents.length === 0 ? [] : [`from :${parents[0].mark}\n`]),
      ...parents.slice(1).map((p) => `merge :${p.mark}\n`),
      'deleteall\n',
      ...[...files].map(([path, text]) => `M 100644 inline ${path}\n${data(text)}\n`),
      '\n',
    );
    nodes.set(node.mark, node);
    heads.set(branch, node);
    return node;
  };

  const start = new Map<string, string>([['accord/config.yml', CONFIG], ...paths.map((p): [string, string] => [p, fresh()])]);
  const root = write('main', 'base', [], start);
  const withTickets = new Map(root.files);
  for (const t of tickets) withTickets.set(P(t.id), `ticket ${t.id}\n`);
  const added = write('main', 'tickets', [root], withTickets);
  // the shape most tickets have: a branch with its claim, while the default branch moves on; one branch is left behind on the older records
  write('stale', 'stale work', [added], new Map(added.files));
  const moved = write('main', 'records', [added], paths.reduce((files, p) => files.set(p, fresh()), new Map(added.files)));
  for (const t of tickets) if (chance(0.7)) write('t' + t.id, 'claim: ' + t.id, [moved], new Map(moved.files));

  const branches = () => [...heads.keys()];
  /** Merges `other` into `branch`, or squashes it there: a 3-way result for each record, and now and then a resolution by hand. */
  const merge = (branch: string, other: Node, squash: boolean): void => {
    const head = heads.get(branch)!;
    const files = new Map(head.files);
    const base = mergeBasesOf(head, other)[0];
    for (const p of paths) {
      const ours = head.files.get(p);
      const theirs = other.files.get(p);
      const was = base?.files.get(p);
      let text = ours === theirs || theirs === was ? ours : ours === was ? theirs : pick([ours, theirs]);
      // a resolution by hand: either side, what the common commit or the first one held, or a new text
      if (!squash && chance(0.25)) text = pick([ours, theirs, was, root.files.get(p), added.files.get(p), fresh()]);
      if (text === undefined) files.delete(p);
      else files.set(p, text);
    }
    const node = write(branch, squash ? 'squash' : 'merge', squash ? [head] : [head, other], files);
    if (squash) node.squashed = new Set(paths.flatMap((p) => (files.get(p) !== head.files.get(p) && files.has(p) ? [files.get(p)!] : [])));
  };
  const steps = 6 + Math.floor(rand() * 12);
  for (let step = 0; step < steps; step++) {
    const branch = pick(branches());
    const head = heads.get(branch)!;
    const path = pick(paths);
    const files = new Map(head.files);
    const what = rand();
    if (what < 0.12) write(branch, 'claim: ' + pick(tickets).id, [head], files);
    else if (what < 0.3) write(branch, 'edit', [head], files.set(path, fresh()));
    else if (what < 0.38) {
      // a revert: the text the record had at an earlier commit of the branch, or none
      let earlier = head;
      for (let back = 1 + Math.floor(rand() * 3); back > 0 && earlier.parents.length > 0; back--) earlier = earlier.parents[0];
      const text = earlier.files.get(path);
      if (text === undefined) files.delete(path);
      else files.set(path, text);
      write(branch, 'revert', [head], files);
    } else if (what < 0.41) {
      files.delete(path);
      write(branch, 'delete', [head], files);
    } else if (what < 0.52) {
      const name = 'b' + branches().length;
      const from = chance(0.5) ? head : heads.get('main')!;
      write(name, chance(0.5) ? 'claim: ' + pick(tickets).id : 'branch', [from], new Map(from.files));
    } else if (what < 0.56) write(branch, 'work', [head], files);
    else {
      const others = branches().filter((b) => b !== branch);
      const name = chance(0.4) && branch !== 'main' ? 'main' : pick(others);
      const other = heads.get(name)!;
      if (ancestorsOf(head).has(other)) continue;
      const squash = chance(0.25);
      merge(branch, other, squash);
      // after a squash merge of a branch, that branch now and then merges the default branch back
      if (squash && branch === 'main' && chance(0.6)) merge(name, heads.get('main')!, false);
    }
  }
  const off = branches().filter((b) => b !== 'main');
  const read = off.length > 0 && chance(0.8) ? pick(off) : 'main';
  return { seed, stream, tickets, read, nodes, heads };
}

/** What the rule says, from the model of the history alone: which listed records count at `head`, judged from `start`. */
function ruleSays(head: Node, start: Node, main: Node, offDefault: boolean, records: readonly string[]) {
  const behind = ancestorsOf(start);
  const onDefault = offDefault ? ancestorsOf(main) : new Set<Node>();
  const range = [...ancestorsOf(head)].filter((n) => !behind.has(n) && !onDefault.has(n));
  const bases = offDefault ? mergeBasesOf(head, main) : [];
  const counts = new Set(
    records.filter((p) => {
      const byACommit = range.some((n) => n.parents.length < 2 && n.files.get(p) !== n.parents[0]?.files.get(p));
      return byACommit && [start, ...bases].every((n) => n.files.get(p) !== head.files.get(p));
    }),
  );
  return { counts, range, bases };
}

/**
 * Builds the histories of seeds `first` to `last` in one repository and judges each: the batched answer equals the per-ticket one, the counted records are
 * those the model of the rule names, and each difference from the frozen reader is of a class the rule accepts.
 */
export function runHistories(first: number, last: number): void {
  const histories: History[] = [];
  let mark = 0;
  for (let seed = first; seed <= last; seed++) {
    const h = history(seed, mark);
    mark = Math.max(...h.nodes.keys());
    histories.push(h);
  }
  const repo = makeEmptyRepo();
  try {
    judge(repo, histories, `seeds ${first} to ${last}`);
  } finally {
    cleanup(repo);
  }
}

function judge(repo: string, histories: readonly History[], what: string): void {
  gitRun(repo, 'config', 'core.autocrlf', 'false');
  const marks = join(repo, '.git', 'marks');
  execFileSync('git', ['fast-import', '--quiet', '--export-marks=' + marks], { cwd: repo, ...GIT, input: histories.flatMap((h) => h.stream).join('') });
  const shas = new Map(readFileSync(marks, 'utf8').trim().split('\n').map((l): [string, number] => { const [m, sha] = l.split(' '); return [sha, Number(m.slice(1))]; }));

  const classes: Record<string, number> = {};
  const bump = (name: string) => (classes[name] = (classes[name] ?? 0) + 1);
  const unexplained: string[] = [];
  for (const h of histories) {
    const ref = `refs/heads/h${h.seed}/main`;
    let rev: string | undefined = `refs/heads/h${h.seed}/${h.read}`;
    const worktree = h.seed % 8 === 0;
    const uncommitted: string[] = [];
    if (worktree) {
      gitRun(repo, 'switch', '-q', '-f', `h${h.seed}/${h.read}`);
      uncommitted.push(REC(h.seed % 16 === 0 ? 'one' : 'shared'));
      writeFiles(repo, { [uncommitted[0]]: 'not committed\n' });
      rev = undefined;
    }
    const where = `seed ${h.seed}, read at ${h.read}${worktree ? ' with its working tree' : ''}`;
    const alone = eachAlone(repo, h.tickets, rev, ref);
    expect(together(repo, h.tickets, rev, ref), where).toEqual(alone);
    const head = h.heads.get(h.read)!;
    const main = h.heads.get('main')!;
    for (const t of h.tickets) {
      const fact = alone[t.id];
      const before = readerBefore(repo, t, { ref, ...(rev === undefined ? {} : { rev }), now: NOW });
      const old = before.fact;
      if ('error' in fact || 'error' in old) {
        expect('error' in fact, `${where}, ${t.id}: ${JSON.stringify([fact, old])}`).toBe('error' in old);
        bump('no commit to count from, in both');
        continue;
      }
      const records = t.frontmatter!.research!;
      const start = before.claim !== undefined ? h.nodes.get(shas.get(before.claim.sha)!)! : h.nodes.get(shas.get(before.added!)!)!.parents[0];
      const said = ruleSays(head, start, main, before.claim?.offDefault === true, records);
      const committed = Object.keys(fact.changed).filter((p) => !uncommitted.includes(p));
      expect(committed.sort(), `${where}, ${t.id}: the rule`).toEqual([...said.counts].filter((p) => !uncommitted.includes(p)).sort());
      for (const p of records) {
        const now = Object.hasOwn(fact.changed, p);
        const was = Object.hasOwn(old.changed, p);
        if (uncommitted.includes(p)) {
          expect([now, was], `${where}, ${t.id}, ${p}: uncommitted`).toEqual([true, true]);
          continue;
        }
        if (now && was) {
          bump(fact.changed[p] === old.changed[p] ? 'counts in both, same time' : 'counts in both, later time');
          expect(fact.changed[p], `${where}, ${t.id}, ${p}: time`).toBeGreaterThanOrEqual(old.changed[p]);
        } else if (now) {
          // the accepted family: a merge dropped an edit, and the record still differs from the start and from every merge base
          expect(said.range.some((n) => n.parents.length > 1), `${where}, ${t.id}, ${p}: counts anew with no merge in the range`).toBe(true);
          expect(said.counts.has(p), `${where}, ${t.id}, ${p}`).toBe(true);
          bump('counts anew: a merge dropped an edit');
        } else if (was) {
          const text = head.files.get(p);
          if (text === start.files.get(p)) bump('no longer counts: put back as it was');
          // the default branch holds exactly this text where the two last shared history, however it came to hold it
          else if (said.bases.some((b) => b.files.get(p) === text)) {
            const bySquash = [...ancestorsOf(main)].some((n) => n.squashed?.has(text!) === true);
            bump('no longer counts: a merge base holds the same text, ' + (bySquash ? 'after a squash merge of the branch' : 'reached another way'));
          } else unexplained.push(`${where}, ${t.id}, ${p}: differs from the start and every base, yet no longer counts`);
        }
      }
    }
    // back to a clean tree for the next switch: the record as the branch holds it, or gone when the branch has none
    if (worktree && head.files.has(uncommitted[0])) gitRun(repo, 'checkout', '-q', '--', uncommitted[0]);
    else if (worktree) rmSync(join(repo, uncommitted[0]));
  }
  console.log(`${histories.length} generated histories, ${what}:`, JSON.stringify(classes));
  expect(unexplained).toEqual([]);
}
