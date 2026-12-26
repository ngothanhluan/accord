// The two batched git readers share one chunker, one log parser and one diff-tree parser (load/git-batch.ts).
// The chunk and parser cases are pure; the last two read real repositories and hold each batch to its per-ticket reader.
import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { laneTicket, P, CONFIG } from '../../../test/helpers/lane.js';
import { creatorOf, creatorsOf } from '../src/load/audit-hygiene.js';
import { rulesetCommitsMany } from '../src/load/claim-facts.js';
import { changedPerMergePair, chunks, namesPerCommit } from '../src/load/git-batch.js';
import { countedSync, spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
  spawnLog.on = false;
  spawnLog.calls = [];
});

const text = (item: string): string => item;
const sizes = (parts: string[][]): number[] => parts.map((p) => p.length);

it('risk:regression a chunk ends at 200 items: 200 make one chunk and 201 make two', () => {
  expect(sizes(chunks(Array.from({ length: 200 }, () => 'a'), text))).toEqual([200]);
  const items = Array.from({ length: 201 }, (_, i) => `a${i}`);
  const parts = chunks(items, text);
  expect(sizes(parts)).toEqual([200, 1]);
  expect(parts.flat(), 'every item once, in order').toEqual(items);
});

it('risk:regression a chunk ends at 24,000 characters, each item counting its text and one separator', () => {
  const item = 'x'.repeat(7999);
  expect(sizes(chunks([item, item, item], text)), 'exactly 24,000').toEqual([3]);
  expect(sizes(chunks([item, item, item + 'x'], text)), 'one more character').toEqual([2, 1]);
  expect(sizes(chunks(['ab', 'cd', 'ef'], text, 200, 6)), 'a smaller limit').toEqual([2, 1]);
});

it('risk:regression one item over the limit stands alone, and no item gives no chunk', () => {
  expect(chunks(['a', 'b'.repeat(30_000), 'c'], text)).toEqual([['a'], ['b'.repeat(30_000)], ['c']]);
  expect(chunks(['b'.repeat(30_000)], text)).toEqual([['b'.repeat(30_000)]]);
  expect(chunks([], text)).toEqual([]);
});

it('risk:regression a count or a limit that is no whole number of at least 1 throws', () => {
  for (const bad of [0, -1, 1.5, Number.NaN]) {
    expect(() => chunks(['a'], text, bad), `count ${bad}`).toThrow(`a chunk of ${bad}`);
    expect(() => chunks(['a'], text, 200, bad), `limit ${bad}`).toThrow(`a chunk of 200 items and ${bad} characters`);
  }
});

const A = 'a'.repeat(40);
const B = 'b'.repeat(64);
const asked = (...names: string[]): Map<string, Set<string>> => new Map(names.map((n): [string, Set<string>] => [n, new Set<string>()]));
const listed = (into: Map<string, Set<string>>): Record<string, string[]> => Object.fromEntries([...into].map(([name, set]) => [name, [...set]]));

it('risk:regression the log parser gives the commits of each name and takes a carriage return at a line end', () => {
  const into = asked('a.md', 'b.md', 'c.md');
  namesPerCommit(`\x01${A}\n\na.md\nb.md\n\x01${B}\r\n\r\na.md\r\n`, into, 'reader');
  expect(listed(into)).toEqual({ 'a.md': [A, B], 'b.md': [A], 'c.md': [] });
  namesPerCommit('', into, 'reader');
  expect(listed(into)['c.md']).toEqual([]);
});

it('risk:regression the log parser throws on a line that is no commit id, on a name nobody asked for and on a name before any commit id', () => {
  expect(() => namesPerCommit('\x01warning: something\n', asked('a.md'), 'reader')).toThrow('reader: unexpected log line "warning: something"');
  expect(() => namesPerCommit(`\x01${A}\n\nz.md\n`, asked('a.md'), 'reader')).toThrow('reader: the log names a file nobody asked about: "z.md"');
  expect(() => namesPerCommit('a.md\n', asked('a.md'), 'reader')).toThrow('reader: unexpected log line "a.md"');
  expect(() => namesPerCommit(`\na.md\n\x01${A}\n`, asked('a.md'), 'reader'), 'an empty first line hides nothing').toThrow('reader: unexpected log line');
});

it('risk:regression the diff-tree parser gives the names per pair of merge and parent', () => {
  const into = asked('a.md', 'b.md');
  changedPerMergePair(`${A} (from ${B}) merge side\r\na.md\r\n${A} (from ${A})\nb.md\n\n`, into, 'reader');
  expect(listed(into)).toEqual({ 'a.md': [`${A} ${B}`], 'b.md': [`${A} ${A}`] });
});

it('risk:regression the diff-tree parser throws on a name before any header and on a line that is neither a header nor an asked name', () => {
  expect(() => changedPerMergePair('a.md\n', asked('a.md'), 'reader')).toThrow('reader: a file name before any merge');
  expect(() => changedPerMergePair(`${A} (from ${B}) m\nz.md\n`, asked('a.md'), 'reader')).toThrow('reader: unexpected diff-tree line "z.md"');
  expect(() => changedPerMergePair(`${A} a commit with no from\n`, asked('a.md'), 'reader')).toThrow('reader: unexpected diff-tree line');
});

/** A moment `n` minutes after a fixed start, so two commits made in one test never share a second. */
const at = (n: number): Date => new Date(Date.UTC(2026, 10, 1, 12, n, 0));
const withRuleset = (id: string): string => laneTicket(id, { frontmatter: ['ruleset: "0.10.0"'] });
const tickets = (ids: readonly string[]): Record<string, string> => Object.fromEntries(ids.map((id) => [P(id), laneTicket(id)]));

function sandbox(): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.name', 'a');
  return repo;
}
const author = (repo: string, email: string): void => {
  gitRun(repo, 'config', 'user.email', email);
};

/** Every commit reachable from HEAD with its parents, oldest first: the parent graph rulesetCommitsMany reads. */
function graphOf(repo: string): Map<string, string[]> {
  const rows = gitRun(repo, 'log', '--topo-order', '--reverse', '--format=%H %P', 'HEAD').split('\n').filter((l) => l.trim() !== '');
  return new Map(rows.map((l): [string, string[]] => { const [sha, ...parents] = l.trim().split(' '); return [sha, parents]; }));
}

/** The per-ticket reader of rulesetCommitsMany: the one-path ruleset log of claim-facts.ts, which is not exported. */
function oneTicketLog(root: string, claim: string, rel: string): string[] {
  const log = execFileSync(
    'git',
    ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '--no-renames', '--topo-order', '--reverse', '--format=%H', '-G^ruleset:', claim + '..HEAD', '--', ':(literal)' + rel],
    { cwd: root, encoding: 'utf8' },
  );
  return log.split(/\r?\n/).filter((l) => l !== '');
}

/** The characters the pathspecs of one git call add up to, each with its separator. */
const pathspecLength = (argv: string[]): number => argv.filter((a) => a.startsWith(':(literal)')).reduce((n, a) => n + a.length + 1, 0);

/** Both batched readers over `repo`, each answer held to its per-ticket reader; returns the git calls each batch started. */
function bothReaders(repo: string, ids: string[], claim: string): { creators: Map<string, string | undefined>; rulesets: Map<string, string[]>; creatorCalls: string[][]; rulesetCalls: string[][] } {
  const creators = countedSync(() => creatorsOf(repo, ids));
  for (const id of ids) expect(creators.value.get(id), id).toBe(creatorOf(repo, id, undefined));
  const graph = graphOf(repo);
  const rulesets = countedSync(() => rulesetCommitsMany(repo, graph, ids.map((id) => ({ rel: P(id), claim }))));
  for (const id of ids) expect(rulesets.value.get(P(id)), id).toEqual(oneTicketLog(repo, claim, P(id)));
  return { creators: creators.value, rulesets: rulesets.value, creatorCalls: creators.argv, rulesetCalls: rulesets.argv };
}

// the per-ticket reads of 150 tickets are some 300 git processes: 40 s on an idle Windows host, several times that on a loaded one
it('risk:data-loss ids whose pathspecs pass 24,000 characters are read with more than one log, and every answer equals the per-ticket reader', () => {
  // 150 ids of 150 characters: below 200 paths, above 24,000 characters of pathspecs
  const ids = Array.from({ length: 150 }, (_, i) => `L-${String(i).padStart(3, '0')}-`.padEnd(150, 'x'));
  const repo = sandbox();
  author(repo, 'first@x.io');
  writeFiles(repo, { 'accord/config.yml': CONFIG, ...tickets(ids.slice(0, 75)) });
  commitMsg(repo, 'add the first half', at(1));
  author(repo, 'second@x.io');
  writeFiles(repo, tickets(ids.slice(75)));
  commitMsg(repo, 'add the second half', at(2));
  const claim = commitMsg(repo, 'claim: batch', at(3), true);
  writeFiles(repo, { [P(ids[0])]: withRuleset(ids[0]), [P(ids[149])]: withRuleset(ids[149]) });
  const wrote = commitMsg(repo, 'write two rulesets', at(4));
  const read = bothReaders(repo, ids, claim);
  expect(read.creators.get(ids[0])).toBe('first@x.io');
  expect(read.creators.get(ids[149])).toBe('second@x.io');
  expect(read.rulesets.get(P(ids[149]))).toEqual([wrote]);
  const added = read.creatorCalls.filter((a) => a.includes('--diff-filter=A'));
  const wroteLogs = read.rulesetCalls.filter((a) => a.includes('-G^ruleset:'));
  for (const logs of [added, wroteLogs]) {
    expect(logs.length, 'more than one log').toBeGreaterThan(1);
    for (const argv of logs) expect(pathspecLength(argv)).toBeLessThanOrEqual(24_000);
    expect(logs.flat().filter((a) => a.startsWith(':(literal)')).length, 'every path asked once').toBe(150);
  }
}, 300_000);

it('risk:data-loss over a history with a merge both batched readers answer as their per-ticket readers do', () => {
  const ids = Array.from({ length: 10 }, (_, i) => `D-${i + 1}`);
  const repo = sandbox();
  author(repo, 'base@x.io');
  writeFiles(repo, { 'accord/config.yml': CONFIG, ...tickets(ids.slice(0, 4)) });
  commitMsg(repo, 'add four drafts', at(1));
  const claim = commitMsg(repo, 'claim: batch', at(2), true);
  gitRun(repo, 'switch', '-q', '-c', 'side');
  author(repo, 'side@x.io');
  writeFiles(repo, { ...tickets(ids.slice(4, 7)), [P('D-1')]: withRuleset('D-1') });
  const onSide = commitMsg(repo, 'side adds drafts', at(3));
  gitRun(repo, 'switch', '-q', 'main');
  author(repo, 'main@x.io');
  writeFiles(repo, { ...tickets(ids.slice(7, 9)), [P('D-2')]: withRuleset('D-2') });
  const onMain = commitMsg(repo, 'main adds drafts', at(4));
  mergeMsg(repo, 'side', 'merge side');
  gitRun(repo, 'switch', '-q', '-c', 'late');
  author(repo, 'late@x.io');
  writeFiles(repo, { [P('D-10')]: withRuleset('D-10') });
  const onLate = commitMsg(repo, 'late adds a draft', at(5));
  gitRun(repo, 'switch', '-q', 'main');
  mergeMsg(repo, 'late', 'merge late');
  const read = bothReaders(repo, ids, claim);
  expect(['D-1', 'D-5', 'D-8', 'D-10'].map((id) => read.creators.get(id))).toEqual(['base@x.io', 'side@x.io', 'main@x.io', 'late@x.io']);
  expect(['D-1', 'D-2', 'D-3', 'D-10'].map((id) => read.rulesets.get(P(id)))).toEqual([[onSide], [onMain], [], [onLate]]);
  for (const calls of [read.creatorCalls, read.rulesetCalls]) expect(calls.some((a) => a.includes('diff-tree')), 'the merges are read by one diff-tree').toBe(true);
});
