// The shapes of history the research rule has something to say about, each read by the batch and by the per-ticket reader, which must give equal answers
// (research-batch.test.ts holds the rest of what the batch owes).
import type { Ticket } from '@accord-dev/accord-core';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, P } from '../../../test/helpers/lane.js';
import { commitMsg, gitRun, mergeMsg, writeFiles } from './helpers/repo.js';
import { at, cleanSandboxes, commit, eachAlone, MAIN, mergeAs, onMain, R1, R2, R3, REC, RECORDS, sw, ticket, ticketFiles, together } from './helpers/research-histories.js';

afterEach(cleanSandboxes);

/** The batched answer equals the per-ticket one for every ticket, in the order of the tickets, at every revision asked (undefined is the working tree). */
function same(repo: string, tickets: Ticket[], revs: (string | undefined)[], label: string): void {
  for (const rev of revs) {
    const want = eachAlone(repo, tickets, rev);
    const got = together(repo, tickets, rev);
    expect(got, `${label} at ${rev ?? 'the working tree'}`).toEqual(want);
    expect(Object.keys(got ?? {}), `${label}: order`).toEqual(tickets.map((t) => t.id));
  }
}

/** Named histories, one per shape the rule has something to say about. Each leaves HEAD on a branch and returns the revisions to read. */
const SCRIPTED: Record<string, () => { repo: string; tickets: Ticket[]; revs: (string | undefined)[] }> = {
  'no claim commit, tickets added after the start, one record edited and put back': () => {
    const repo = onMain(RECORDS);
    commit(repo, 'tickets', ticketFiles('R-1', 'R-2', 'R-3'));
    commit(repo, 'edit', { [REC('one')]: 'second\n', [REC('two')]: 'second\n' }, 2);
    commit(repo, 'back', { [REC('two')]: 'first\n' }, 3);
    sw(repo, '-c', 'side');
    commit(repo, 'side', { [REC('three')]: 'side\n' }, 4);
    writeFiles(repo, { [REC('shared')]: 'not committed\n' });
    return { repo, tickets: [R1, R2, R3], revs: [undefined, MAIN, 'refs/heads/side'] };
  },
  'claims on one branch, the default branch moving and merged into it': () => {
    const repo = onMain({ ...RECORDS, ...ticketFiles('R-1', 'R-2') });
    sw(repo, '-c', 't');
    commit(repo, 'claim: R-1', {}, 1);
    commit(repo, 'edit one', { [REC('one')]: 'second\n' }, 2);
    commit(repo, 'claim: R-2', {}, 3);
    commit(repo, 'edit two', { [REC('two')]: 'second\n' }, 4);
    sw(repo, 'main');
    commit(repo, 'another ticket', { [REC('shared')]: 'main\n' }, 5);
    sw(repo, 't');
    mergeMsg(repo, 'main', 'merge main');
    return { repo, tickets: [R1, R2], revs: [undefined, MAIN, 'refs/heads/t'] };
  },
  'squash merged, read on the default branch and on the branch, then main merged back': () => {
    const repo = onMain({ ...RECORDS, ...ticketFiles('R-1', 'R-2') });
    sw(repo, '-c', 't');
    commit(repo, 'claim: R-1', {}, 1);
    commit(repo, 'claim: R-2', {}, 2);
    commit(repo, 'edit', { [REC('one')]: 'second\n', [REC('two')]: 'second\n' }, 3);
    sw(repo, 'main');
    gitRun(repo, 'merge', '-q', '--squash', 't');
    commitMsg(repo, 'R-1 (#1)', at(4));
    sw(repo, '-c', 'kept', 't');
    sw(repo, 't');
    mergeMsg(repo, 'main', 'merge main back');
    return { repo, tickets: [R1, R2], revs: [undefined, MAIN, 'refs/heads/kept'] };
  },
  'a claim repeated on two branches, both merged': () => {
    const repo = onMain({ ...RECORDS, ...ticketFiles('R-1', 'R-2') });
    sw(repo, '-c', 'a');
    commit(repo, 'claim: R-1', {}, 1);
    commit(repo, 'edit a', { [REC('one')]: 'a\n' }, 2);
    sw(repo, '-c', 'b', 'main');
    commit(repo, 'claim: R-1', {}, 3);
    commit(repo, 'claim: R-2', {}, 4);
    commit(repo, 'edit b', { [REC('two')]: 'b\n' }, 5);
    sw(repo, 'main');
    mergeMsg(repo, 'a', 'merge a');
    sw(repo, '-c', 'c', 'b');
    mergeAs(repo, 'a', {});
    return { repo, tickets: [R1, R2], revs: [MAIN, 'refs/heads/b', 'refs/heads/c'] };
  },
  'a merged stale branch, a dropped edit rewritten in a merge, and an older default text kept': () => {
    const repo = onMain({ ...RECORDS, ...ticketFiles('R-1', 'R-2', 'R-3') });
    gitRun(repo, 'branch', 'stale');
    commit(repo, 'newer', { [REC('one')]: 'at the claim\n' }, 1);
    // one branch for the stale merge
    sw(repo, '-c', 't1');
    commit(repo, 'claim: R-1', {}, 2);
    commit(repo, 'edit', { [REC('one')]: 'edit\n' }, 3);
    sw(repo, 'stale');
    commit(repo, 'stale work', { 'note.txt': 'stale\n' }, 4);
    sw(repo, 't1');
    mergeAs(repo, 'stale', { [REC('one')]: 'first\n' });
    // one branch for the edit dropped and rewritten by hand
    sw(repo, '-c', 't2', 'main');
    commit(repo, 'claim: R-2', {}, 5);
    sw(repo, '-c', 'attempt');
    commit(repo, 'edit', { [REC('two')]: 'edit\n' }, 6);
    sw(repo, 't2');
    commit(repo, 'a', { 'a.txt': 'a\n' }, 7);
    mergeAs(repo, 'attempt', { [REC('two')]: 'first\n' });
    sw(repo, '-c', 'side2');
    commit(repo, 'b', { 'b.txt': 'b\n' }, 8);
    sw(repo, 't2');
    commit(repo, 'c', { 'c.txt': 'c\n' }, 9);
    mergeAs(repo, 'side2', { [REC('two')]: 'written in a merge\n' });
    // one branch for the older default text that a later merge keeps
    sw(repo, '-c', 't3', 'main');
    commit(repo, 'claim: R-3', {}, 10);
    gitRun(repo, 'branch', 'side3');
    commit(repo, 'edit', { [REC('three')]: 'edit\n' }, 11);
    sw(repo, 'main');
    commit(repo, 'main one', { [REC('three')]: 'main one\n' }, 12);
    sw(repo, 'side3');
    mergeMsg(repo, 'main', 'merge main into side');
    sw(repo, 't3');
    mergeAs(repo, 'side3', { [REC('three')]: 'main one\n' });
    sw(repo, 'main');
    commit(repo, 'main two', { [REC('three')]: 'main two\n' }, 13);
    sw(repo, 't3');
    mergeAs(repo, 'main', { [REC('three')]: 'main one\n' });
    return { repo, tickets: [R1, R2, R3], revs: ['refs/heads/t1', 'refs/heads/t2', 'refs/heads/t3', MAIN] };
  },
  'a ticket file added twice, removed, or added by the first commit, beside plain ones': () => {
    const repo = onMain({ ...RECORDS, ...ticketFiles('R-3') });
    commit(repo, 'tickets', ticketFiles('R-1', 'R-2'), 1);
    gitRun(repo, 'rm', '-q', P('R-1'));
    commitMsg(repo, 'dropped', at(2));
    commit(repo, 'added again', ticketFiles('R-1'), 3);
    commit(repo, 'edit', { [REC('one')]: 'second\n', [REC('three')]: 'second\n' }, 4);
    gitRun(repo, 'rm', '-q', REC('two'));
    commitMsg(repo, 'record deleted', at(5));
    return { repo, tickets: [R1, R2, R3, ticket('R-4', [REC('one')])], revs: [undefined, MAIN] };
  },
  'the default branch holds the very text of a record: a rebase merge, the same edit, a copied text, each merged back': () => {
    const repo = onMain({ ...RECORDS, ...ticketFiles('R-1', 'R-2', 'R-3') });
    // the claim and the edit go to the default branch as new commits, as a rebase merge makes them
    sw(repo, '-c', 't1');
    commit(repo, 'claim: R-1', {}, 1);
    commit(repo, 'edit', { [REC('one')]: 'second\n' }, 2);
    sw(repo, 'main');
    commit(repo, 'other work', { 'x.txt': 'x\n' }, 3);
    gitRun(repo, 'cherry-pick', '--allow-empty', 't1~1', 't1');
    sw(repo, 't1');
    mergeMsg(repo, 'main', 'merge main back');
    // the same edit, made on the default branch on its own
    sw(repo, '-c', 't2', 'main');
    commit(repo, 'claim: R-2', {}, 4);
    commit(repo, 'edit', { [REC('two')]: 'the same\n' }, 5);
    sw(repo, 'main');
    commit(repo, 'the same edit', { [REC('two')]: 'the same\n' }, 6);
    sw(repo, 't2');
    mergeMsg(repo, 'main', 'merge main');
    // a commit on the ticket branch that copies the text the default branch holds
    sw(repo, '-c', 't3', 'main');
    commit(repo, 'claim: R-3', {}, 7);
    sw(repo, 'main');
    commit(repo, 'another ticket', { [REC('three')]: 'from main\n' }, 8);
    sw(repo, 't3');
    commit(repo, 'copy', { [REC('three')]: 'from main\n' }, 9);
    mergeMsg(repo, 'main', 'merge main');
    return { repo, tickets: [R1, R2, R3], revs: ['refs/heads/t1', 'refs/heads/t2', 'refs/heads/t3', MAIN] };
  },
  'a ticket file that a merge commit creates while a side branch adds it too': () => {
    const repo = onMain({ ...RECORDS, ...ticketFiles('R-2') });
    gitRun(repo, 'branch', 'side');
    gitRun(repo, 'branch', 'other');
    commit(repo, 'main work', { 'a.txt': 'a\n' }, 1);
    sw(repo, 'other');
    commit(repo, 'other work', { 'b.txt': 'b\n' }, 2);
    sw(repo, 'main');
    mergeAs(repo, 'other', ticketFiles('R-1'));
    sw(repo, 'side');
    commit(repo, 'the side branch adds the ticket', ticketFiles('R-1'), 3);
    sw(repo, 'main');
    mergeMsg(repo, 'side', 'merge side');
    commit(repo, 'edit', { [REC('one')]: 'second\n' }, 4);
    return { repo, tickets: [R1, R2], revs: [undefined, MAIN] };
  },
  'a branch with no commit in common with the default branch': () => {
    const repo = onMain({ ...RECORDS });
    sw(repo, '--orphan', 't');
    commit(repo, 'claim: R-1', { 'accord/config.yml': CONFIG, ...RECORDS, ...ticketFiles('R-1', 'R-2') }, 1);
    commit(repo, 'claim: R-2', {}, 2);
    commit(repo, 'edit', { [REC('one')]: 'second\n', [REC('two')]: 'second\n' }, 3);
    return { repo, tickets: [R1, R2], revs: [undefined, 'refs/heads/t'] };
  },
};

it('risk:regression the batched read answers every scripted history as the per-ticket read does, at the working tree and at branches', () => {
  for (const [name, build] of Object.entries(SCRIPTED)) {
    const { repo, tickets, revs } = build();
    same(repo, tickets, revs, name);
  }
}, 600_000);

// More merge bases than git reads on one line of its comparison input; the base holding another text stands last but one.
it('risk:data-loss the batched read compares every one of thirty merge bases', () => {
  const repo = onMain({ ...RECORDS });
  const root = gitRun(repo, 'rev-parse', 'HEAD').trim();
  const first = gitRun(repo, 'rev-parse', 'HEAD^{tree}').trim();
  commit(repo, 'another text', { [REC('one')]: 'held by one base\n' }, 1);
  const second = gitRun(repo, 'rev-parse', 'HEAD^{tree}').trim();
  const make = (tree: string, message: string, parents: string[]) => gitRun(repo, 'commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message).trim();
  const bases = Array.from({ length: 30 }, (_, i) => make(i === 28 ? second : first, 'base ' + i, [root]));
  gitRun(repo, 'update-ref', MAIN, make(first, 'main', bases));
  gitRun(repo, 'update-ref', 'refs/heads/t', make(first, 'claim: R-1', bases));
  sw(repo, '-f', 't');
  commit(repo, 'claim: R-2', {}, 2);
  commit(repo, 'research', { [REC('one')]: 'held by one base\n', [REC('two')]: 'own\n' }, 3);
  expect(gitRun(repo, 'merge-base', '--all', 'HEAD', 'main').trim().split('\n')).toHaveLength(30);
  same(repo, [R1, R2], [undefined, 'refs/heads/t'], 'thirty bases');
  const facts = together(repo, [R1, R2], 'refs/heads/t')!;
  expect(facts['R-1']).toMatchObject({ changed: {} });
  expect(Object.keys((facts['R-2'] as { changed: Record<string, number> }).changed)).toEqual([REC('two')]);
}, 600_000);
