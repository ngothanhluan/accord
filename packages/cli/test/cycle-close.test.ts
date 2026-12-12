// accord cycle close: one pushed branch holds the goal epic edits, the report and, in a second commit, the archive renames, with no checkout touched.
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { setFrontmatterKey } from '@accord-dev/accord-core';
import { doneTicket, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { commitAll, gitRun, run, writeDoneFolder, writeFiles } from './helpers/repo.js';
import { LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';

const clones: Clone[] = [];
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
});

const doneText = (id: string): string => doneTicket(id, 'abc1234');

/** A goal epic with a `## Done when` line, as a cycle's goal is; `status` is draft unless the caller says otherwise. */
const goalEpic = (id: string, status = 'draft'): string => laneTicket(id, { lane: 'S', frontmatter: [`status: ${status}`], body: LANE_S_BODY }).replace('type: story', 'type: epic');

const cycleFile = (name: string, goals: string[]): string => ['---', `name: ${name}`, 'start: 2026-12-07', 'end: 2026-12-18', `goals: [${goals.join(', ')}]`, '---', '', 'Ship the export.', ''].join('\n');

/** A clone whose origin/main holds what `fill` writes, committed and pushed. */
function cloneWith(fill: (root: string) => void): Clone {
  const c = makeClone({ tickets: [] });
  clones.push(c);
  fill(c.root);
  commitAll(c.root, 'cycle fixture');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

const leftovers = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('accord-archive-') || n.startsWith('accord-cycle-'));
const lines = (text: string): string[] => text.split('\n').filter((l) => l !== '');

it('risk:regression closing a cycle with one goal done moves the goal with its children on one pushed branch of two commits', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, { 'accord/cycles/w50.md': cycleFile('w50', ['E-1']), 'accord/tickets/E-1.md': goalEpic('E-1') });
    writeDoneFolder(root, 'S-1', doneText, { parent: 'E-1' });
    writeDoneFolder(root, 'U-1', doneText);
  });
  const head = c.git('rev-parse', 'HEAD');
  const before = leftovers();
  const r = await run(['cycle', 'close', 'w50', '--done', 'E-1'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toEqual([
    'closed: E-1',
    'moved: E-1 (closed)',
    'moved: S-1 (done)',
    'moved: U-1 (done)',
    'report: accord/cycles/w50.md',
    'branch: cycle/w50-close',
    'base: main',
    'title: cycle: cycle/w50-close',
  ]);

  const subjects = lines(gitRun(c.remote, 'log', '--format=%s', 'main..cycle/w50-close'));
  expect(subjects).toEqual(['cycle: cycle/w50-close', 'cycle: cycle/w50-close']);
  const first = gitRun(c.remote, 'rev-parse', 'cycle/w50-close~1').trim();
  const second = gitRun(c.remote, 'rev-parse', 'cycle/w50-close').trim();

  // commit 1: the epic changes in its status line only, and the cycle file gains its report
  expect(lines(gitRun(c.remote, 'diff', '--name-status', 'main', first)).sort()).toEqual(['M\taccord/cycles/w50.md', 'M\taccord/tickets/E-1.md']);
  expect(gitRun(c.remote, 'diff', '--numstat', 'main', first, '--', 'accord/tickets/E-1.md').trim()).toBe('1\t1\taccord/tickets/E-1.md');
  expect(gitRun(c.remote, 'show', `${first}:accord/tickets/E-1.md`)).toBe(setFrontmatterKey(goalEpic('E-1'), 'status', 'closed'));
  const report = gitRun(c.remote, 'show', `${first}:accord/cycles/w50.md`);
  expect(report.startsWith(cycleFile('w50', ['E-1']).trimEnd())).toBe(true);
  expect(report).toContain('\n## Report\n');
  expect(report).toContain('- Goals done: E-1 "Export"');

  // commit 2: renames only, against commit 1, of the edited epic, S-1 and U-1 with their folders
  const diff = lines(gitRun(c.remote, 'diff', '-M', '--name-status', first, second));
  expect(diff.length).toBeGreaterThan(8);
  expect(diff.every((l) => l.startsWith('R100\t')), diff.join('\n')).toBe(true);
  const moved = diff.map((l) => l.split('\t')[1]);
  expect(moved).toContain('accord/tickets/E-1.md');
  for (const id of ['S-1', 'U-1']) {
    expect(moved).toContain(`accord/tickets/${id}.md`);
    expect(moved).toContain(`accord/tickets/${id}/evidence/shot.png`);
  }
  expect(gitRun(c.remote, 'show', `${second}:accord/archive/E-1.md`)).toBe(gitRun(c.remote, 'show', `${first}:accord/tickets/E-1.md`));

  // this checkout is what it was
  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain')).toBe('');
  expect(leftovers()).toEqual(before);
  expect(r.out + r.err).not.toContain('\\');
}, 120_000);

const remoteRefs = (c: Clone): string => gitRun(c.remote, 'for-each-ref', '--format=%(refname) %(objectname)');

it('risk:security a goal with no answer, an unsafe id and an unsafe cycle name are refused with exit 2 before any branch is built, and nothing is pushed', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, { 'accord/cycles/w50.md': cycleFile('w50', ['E-1', 'E-2']), 'accord/tickets/E-1.md': goalEpic('E-1'), 'accord/tickets/E-2.md': goalEpic('E-2') });
  });
  const here = [remoteRefs(c), leftovers()];
  const unanswered = await run(['cycle', 'close', 'w50', '--done', 'E-1'], c.root);
  expect(unanswered.code).toBe(2);
  expect(unanswered.err).toContain('E-2 has no answer');
  expect(unanswered.err).toContain('nothing was written or pushed');
  const unsafeId = await run(['cycle', 'close', 'w50', '--done', '../E-1', 'E-2'], c.root);
  expect(unsafeId.code).toBe(2);
  expect(unsafeId.err).toContain('not a safe ticket id');
  const unsafeName = await run(['cycle', 'close', '../w50', '--done', 'E-1', 'E-2'], c.root);
  expect(unsafeName.code).toBe(2);
  expect(unsafeName.err).toContain('not a cycle name');
  const missing = await run(['cycle', 'close', 'w99', '--done', 'E-1'], c.root);
  expect(missing.code).toBe(2);
  expect(missing.err).toContain('no accord/cycles/w99.md');
  expect([remoteRefs(c), leftovers()]).toEqual(here);
}, 120_000);

/** A ticket under a goal: a lane S story with its `## Done when`, `status` as given and `parent` the goal. */
const child = (id: string, parent: string, status: string): string => laneTicket(id, { lane: 'S', frontmatter: [`status: ${status}`, `parent: ${parent}`], body: LANE_S_BODY });

const NEXT = ['--next', 'w52', '--next-start', '2026-12-21', '--next-end', '2027-01-08'];

/** Three goals: E-1 done with a done child, E-2 carried with a done child, E-3 dropped with a done child and two unfinished ones (S-7 claimed on origin, S-8 not). */
function threeGoals(): Clone {
  const c = makeClone({ tickets: [] });
  clones.push(c);
  writeFiles(c.root, {
    'accord/cycles/w50.md': cycleFile('w50', ['E-1', 'E-2', 'E-3']),
    'accord/tickets/E-1.md': goalEpic('E-1'),
    'accord/tickets/E-2.md': goalEpic('E-2'),
    'accord/tickets/E-3.md': goalEpic('E-3'),
    'accord/tickets/S-7.md': child('S-7', 'E-3', 'open'),
    'accord/tickets/S-8.md': child('S-8', 'E-3', 'draft'),
  });
  writeDoneFolder(c.root, 'S-1', doneText, { parent: 'E-1' });
  writeDoneFolder(c.root, 'S-3', doneText, { parent: 'E-3' });
  writeDoneFolder(c.root, 'S-6', doneText, { parent: 'E-2' });
  commitAll(c.root, 'cycle fixture');
  c.git('push', '-q', 'origin', 'main');
  // the claim branch of S-7: a teammate pushed it, so this checkout reads it as claimed
  c.git('push', '-q', 'origin', 'main:refs/heads/t/S-7');
  c.git('fetch', '-q', 'origin');
  return c;
}

it('risk:regression a three-answer close is pushed in order, names the unfinished children of the dropped goal and leaves them and the carried goal alone', async () => {
  const c = threeGoals();
  const head = c.git('rev-parse', 'HEAD');
  const before = leftovers();
  const r = await run(['cycle', 'close', 'w50', '--done', 'E-1', '--carry', 'E-2', '--drop', 'E-3=no longer needed', ...NEXT], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const out = lines(r.out);
  expect(out.slice(0, 6)).toEqual([
    'closed: E-1',
    'carried: E-2 (to w52)',
    'dropped: E-3',
    'unfinished under dropped E-3: S-7 (open, claimed)',
    'unfinished under dropped E-3: S-8 (draft, not claimed)',
    'next cycle: accord/cycles/w52.md (new)',
  ]);
  expect(out.slice(-4)).toEqual(['report: accord/cycles/w50.md', 'branch: cycle/w50-close', 'base: main', 'title: cycle: cycle/w50-close']);
  const moved = out.filter((l) => l.startsWith('moved: ')).map((l) => l.split(' ')[1]);
  expect(moved).toEqual(['E-1', 'E-3', 'S-1', 'S-3']);
  // the lines of the archive come after the next cycle line and before the report line
  expect(out.indexOf('next cycle: accord/cycles/w52.md (new)')).toBeLessThan(out.findIndex((l) => l.startsWith('moved: ')));

  const first = gitRun(c.remote, 'rev-parse', 'cycle/w50-close~1').trim();
  const second = gitRun(c.remote, 'rev-parse', 'cycle/w50-close').trim();
  // commit 1: the two goal epics, the closed cycle's file and the new next cycle's file, and nothing else
  expect(lines(gitRun(c.remote, 'diff', '--name-status', 'main', first)).sort()).toEqual(['A\taccord/cycles/w52.md', 'M\taccord/cycles/w50.md', 'M\taccord/tickets/E-1.md', 'M\taccord/tickets/E-3.md']);
  expect(gitRun(c.remote, 'show', `${first}:accord/cycles/w52.md`)).toBe('---\nname: w52\nstart: 2026-12-21\nend: 2027-01-08\ngoals: [E-2]\n---\n');
  const dropped = gitRun(c.remote, 'show', `${first}:accord/tickets/E-3.md`);
  expect(dropped).toMatch(/^status: "?dropped"?$/m);
  expect(dropped).toContain('## Dropped\nno longer needed');
  // commit 2 moves E-1, E-3 and their finished children; the carried goal, its child and the unfinished children are in no commit of the branch
  const touched = lines(gitRun(c.remote, 'diff', '--name-only', 'main', second));
  for (const id of ['E-2', 'S-6', 'S-7', 'S-8']) expect(touched.filter((p) => p.includes(`/${id}.md`) || p.includes(`/${id}/`)), id).toEqual([]);
  for (const id of ['S-7', 'S-8']) expect(gitRun(c.remote, 'show', `${second}:accord/tickets/${id}.md`)).toBe(gitRun(c.remote, 'show', `main:accord/tickets/${id}.md`));
  expect(gitRun(c.remote, 'diff', '-M', '--name-status', first, second).split('\n').filter((l) => l !== '').every((l) => l.startsWith('R100\t'))).toBe(true);
  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain')).toBe('');
  expect(leftovers()).toEqual(before);
  expect(r.out + r.err).not.toContain('\\');
}, 120_000);
