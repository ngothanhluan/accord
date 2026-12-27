// The research facts of all tickets come from one set of git calls (researchFactsFor), with the per-ticket reader (gitResearchFact) as its oracle: the two
// must give equal answers on every history. This file holds what the batched read owes its callers: the same calls for any number of tickets, and the
// per-ticket answer when a step fails. research-batch-shapes pins the history shapes we know, and the two research-batch-histories files look for others.
import { statusRows } from '@accord-dev/accord-core';
import type { Ticket } from '@accord-dev/accord-core';
import { afterEach, expect, it, vi } from 'vitest';
import { laneTicket, P } from '../../../test/helpers/lane.js';
import { defaultTicketsWithRecords } from '../src/load/archive-facts.js';
import { snapshotAt } from '../src/load/fs.js';
import { changedPerMergePair } from '../src/load/git-batch.js';
import { gitResearchFact } from '../src/load/research-facts.js';
import { countedSync, spawnLog } from './helpers/git-spawns.js';
import { cleanSandboxes, commit, eachAlone, MAIN, NOW, onMain, R1, R2, readerBefore, REC, RECORDS, sw, ticket, ticketFiles, together } from './helpers/research-histories.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

afterEach(() => {
  cleanSandboxes();
  spawnLog.on = false;
  spawnLog.calls = [];
  delete spawnLog.fail;
});

it('risk:regression the callers get the batched answers: the default branch snapshot and the archive read carry the per-ticket facts', () => {
  for (const ids of [['R-1', 'R-2'], ['R-1', 'R-2', 'R-3']]) {
    const records: Record<string, string[]> = { 'R-1': [REC('one')], 'R-2': [REC('two')], 'R-3': [REC('three')] };
    const files = Object.fromEntries(ids.map((id) => [P(id), laneTicket(id, { lane: 'R', frontmatter: [`research: ["${records[id][0]}"]`] })]));
    const repo = onMain({ ...RECORDS, ...files });
    for (const id of ids) commit(repo, `claim: ${id}`, {}, 1);
    commit(repo, 'research', { [REC('one')]: 'second\n', [REC('three')]: 'second\n' }, 2);
    const want = Object.fromEntries(ids.map((id) => [id, gitResearchFact(repo, ticket(id, records[id]), { ref: MAIN, rev: MAIN, now: NOW })]));
    for (const [name, read] of [['snapshotAt', () => snapshotAt(repo, MAIN, ids)], ['defaultTicketsWithRecords', () => defaultTicketsWithRecords(repo, MAIN)]] as const) {
      const { value, argv } = countedSync(read);
      expect(value.researchFacts, `${name} with ${ids.length}`).toEqual(want);
      expect(statusRows(value).map((r) => [r.id, r.stage === 'done'])).toHaveLength(ids.length);
      // the shared log of the claims has no --grep, and no ticket was asked for on its own
      expect(argv.filter((a) => a.some((x) => x.startsWith('--grep='))), name).toEqual([]);
    }
  }
}, 600_000);

/**
 * `count` research tickets in turn with no claim, claimed on branch t, and claimed on the default branch. Two already hold both kinds that need a step of
 * their own, so the calls of two and of twelve can be compared.
 */
function many(count: number): { repo: string; tickets: Ticket[] } {
  const ids = Array.from({ length: count }, (_, i) => `R-${i + 1}`);
  const records = Object.fromEntries(ids.map((id) => [REC(id), 'first\n']));
  const repo = onMain(records);
  commit(repo, 'tickets', ticketFiles(...ids), 1);
  ids.forEach((id, i) => i % 3 === 2 && commit(repo, `claim: ${id}`, {}, 2));
  sw(repo, '-c', 't');
  ids.forEach((id, i) => i % 3 === 1 && commit(repo, `claim: ${id}`, {}, 3));
  commit(repo, 'research', Object.fromEntries(ids.map((id) => [REC(id), 'second\n'])), 4);
  return { repo, tickets: ids.map((id) => ticket(id, [REC(id)])) };
}

it('risk:regression the number of git calls does not grow with the number of research tickets', () => {
  const seen: Record<string, number> = {};
  for (const count of [1, 2, 3, 12]) {
    const { repo, tickets } = many(count);
    for (const rev of [undefined, 'refs/heads/t']) {
      const counted = countedSync(() => together(repo, tickets, rev));
      const alone = countedSync(() => eachAlone(repo, tickets, rev));
      expect(counted.value, `${count} at ${rev}`).toEqual(alone.value);
      seen[`${count} ${rev ?? 'working tree'}`] = counted.argv.length;
      seen[`${count} ${rev ?? 'working tree'} alone`] = alone.argv.length;
      seen[`${count} ${rev ?? 'working tree'} before the rule`] = countedSync(() => tickets.map((t) => readerBefore(repo, t, { ref: MAIN, ...(rev === undefined ? {} : { rev }), now: NOW }))).argv.length;
    }
  }
  console.log('git calls, batched and one by one:', JSON.stringify(seen));
  for (const rev of ['working tree', 'refs/heads/t']) {
    expect(seen[`12 ${rev}`], rev).toBe(seen[`2 ${rev}`]);
    expect(seen[`3 ${rev}`], rev).toBe(seen[`2 ${rev}`]);
  }
}, 600_000);

it('risk:regression one research ticket starts exactly the calls of the per-ticket reader, and none starts none', () => {
  const { repo, tickets } = many(2);
  for (const rev of [undefined, 'refs/heads/t']) {
    for (const t of tickets) expect(countedSync(() => together(repo, [t], rev)).argv).toEqual(countedSync(() => eachAlone(repo, [t], rev)).argv);
  }
  const none = [{ id: 'T-1', frontmatter: { lane: 'M' } } as unknown as Ticket, ticket('R-9', [])];
  const counted = countedSync(() => together(repo, none, undefined));
  expect(counted.argv).toEqual([]);
  expect(counted.value).toBeUndefined();
}, 600_000);

it('risk:data-loss each shared step made to fail in turn gives every ticket the per-ticket answer, never an empty one', () => {
  const { repo, tickets } = many(3);
  const want = eachAlone(repo, tickets, undefined);
  expect(Object.values(want).every((f) => !('error' in f) && Object.keys(f.changed).length === 1), JSON.stringify(want)).toBe(true);
  const shared = countedSync(() => together(repo, tickets, undefined)).argv;
  // the claims and the graph, the default branch, the ticket files, the records, the merge bases, the comparison and the status
  expect(shared.length, JSON.stringify(shared)).toBeGreaterThanOrEqual(7);
  shared.forEach((argv, step) => {
    let call = 0;
    spawnLog.fail = () => call++ === step;
    const { value, argv: run } = countedSync(() => together(repo, tickets, undefined));
    delete spawnLog.fail;
    expect(value, `step ${step}: ${argv.join(' ')}`).toEqual(want);
    expect(run.length, `step ${step} fell back`).toBeGreaterThan(shared.length);
  });
}, 600_000);

it('risk:data-loss a comparison git did not answer is never read as no difference', () => {
  const rev = 'a'.repeat(40);
  const points = ['b'.repeat(40), 'c'.repeat(40)];
  const read = (...blocks: string[]) => {
    const into = new Map([[REC('one'), new Set<string>()]]);
    changedPerMergePair(blocks.map((b) => b + '\0').join(''), into, 'test', { rev, points });
    return [...into.get(REC('one'))!];
  };
  expect(read(`${rev} (from ${points[0]}) subject`, REC('one'), `${rev} subject`)).toEqual([`${rev} ${points[0]}`]);
  for (const blocks of [
    [`${rev} subject`],
    [`${rev} subject`, `${rev} subject`, `${rev} subject`],
    [`${rev} (from ${points[1]}) subject`, `${rev} subject`],
    [REC('one'), `${rev} subject`, `${rev} subject`],
    ['b'.repeat(30) + ' ' + 'c'.repeat(40), `${rev} subject`, `${rev} subject`],
  ]) expect(() => read(...blocks), JSON.stringify(blocks)).toThrow();
});

it('risk:security a ticket whose record path holds a quote, a line break or a non-ASCII letter is read alone and changes no other answer', () => {
  const CAFE = REC('café');
  const repo = onMain({ ...RECORDS, [CAFE]: 'first\n' });
  for (const id of ['R-1', 'R-2', 'R-3', 'R-4', 'R-5']) commit(repo, `claim: ${id}`, {}, 1);
  commit(repo, 'research', { [CAFE]: 'second\n', [REC('one')]: 'second\n', [REC('two')]: 'second\n' }, 2);
  const odd = [ticket('R-3', [REC('a"b'), REC('one')]), ticket('R-4', [REC('a\nb'), REC('two')]), ticket('R-5', [CAFE])];
  const tickets = [R1, R2, ...odd];
  const counted = countedSync(() => together(repo, tickets, undefined));
  expect(counted.value).toEqual(eachAlone(repo, tickets, undefined));
  expect(Object.keys((counted.value!['R-5'] as { changed: Record<string, number> }).changed)).toEqual([CAFE]);
  const alone = counted.argv.flatMap((a) => a.filter((x) => x.startsWith('--grep=claim: ')));
  expect([...new Set(alone)].sort()).toEqual(['--grep=claim: R-3', '--grep=claim: R-4', '--grep=claim: R-5']);
}, 600_000);
