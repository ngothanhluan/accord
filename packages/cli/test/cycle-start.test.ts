// accord cycle start: one pushed branch, cycle/<name>, holds the one new cycle file, with no checkout touched; every reason the file would not read is a refusal before anything is written.
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { doneTicket, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { commitAll, gitRun, run, writeDoneFolder, writeFiles } from './helpers/repo.js';
import { LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';

const clones: Clone[] = [];
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
});

/** A goal epic with a `## Done when` line, as a cycle's goal is. */
const goalEpic = (id: string): string => laneTicket(id, { lane: 'S', frontmatter: ['status: draft'], body: LANE_S_BODY }).replace('type: story', 'type: epic');
const noDoneWhen = (id: string): string => goalEpic(id).replace(/## Done when\n[^\n]*\n/, '');
const cycleFile = (name: string, start: string, end: string, goals: string[]): string => ['---', `name: ${name}`, `start: ${start}`, `end: ${end}`, `goals: [${goals.join(', ')}]`, '---', ''].join('\n');

/** A clone whose origin/main holds what `fill` writes, committed and pushed. */
function cloneWith(fill: (root: string) => void): Clone {
  const c = makeClone({ tickets: [] });
  clones.push(c);
  fill(c.root);
  commitAll(c.root, 'cycle fixture');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

const goals = (): Record<string, string> => ({ 'accord/tickets/E-1.md': goalEpic('E-1'), 'accord/tickets/E-2.md': goalEpic('E-2') });
const leftovers = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('accord-archive-') || n.startsWith('accord-cycle-'));
const lines = (text: string): string[] => text.split('\n').filter((l) => l !== '');
const remoteRefs = (c: Clone): string => gitRun(c.remote, 'for-each-ref', '--format=%(refname) %(objectname)');
const START = ['--start', '2026-12-07', '--end', '2026-12-18'];

it('risk:regression starting a cycle pushes cycle/<name> with one commit that adds only the cycle file, and touches no checkout', async () => {
  const c = cloneWith((root) => writeFiles(root, goals()));
  const head = c.git('rev-parse', 'HEAD');
  const before = leftovers();
  const r = await run(['cycle', 'start', 'w50', ...START, '--goal', 'E-1', '--goal', 'E-2'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toEqual(['cycle: accord/cycles/w50.md', 'branch: cycle/w50', 'base: main', 'title: cycle: cycle/w50']);

  expect(lines(gitRun(c.remote, 'log', '--format=%s', 'main..cycle/w50'))).toEqual(['cycle: cycle/w50']);
  expect(lines(gitRun(c.remote, 'diff', '--name-status', 'main', 'cycle/w50'))).toEqual(['A\taccord/cycles/w50.md']);
  expect(gitRun(c.remote, 'show', 'cycle/w50:accord/cycles/w50.md')).toBe('---\nname: w50\nstart: 2026-12-07\nend: 2026-12-18\ngoals: [E-1, E-2]\n---\n');

  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain')).toBe('');
  expect(leftovers()).toEqual(before);
  expect(r.out + r.err).not.toContain('\\');
}, 120_000);

it('risk:regression a goal that is not on the default branch, a story, an epic with no done-when line, overlapping days, an existing cycle file and an existing origin branch are each refused with exit 2 and nothing is created', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, { ...goals(), 'accord/tickets/E-3.md': noDoneWhen('E-3'), 'accord/cycles/w48.md': cycleFile('w48', '2026-11-23', '2026-12-04', ['E-1']) });
    writeDoneFolder(root, 'S-1', (id) => doneTicket(id, 'abc1234'));
  });
  // E-9 is an epic on a backlog branch only: the default branch does not know it
  c.git('switch', '-q', '-c', 'backlog/e-9');
  writeFiles(c.root, { 'accord/tickets/E-9.md': goalEpic('E-9') });
  commitAll(c.root, 'queue E-9');
  c.git('push', '-q', 'origin', 'backlog/e-9');
  c.git('switch', '-q', 'main');
  // a branch cycle/w51 that another person pushed
  c.git('push', '-q', 'origin', 'main:refs/heads/cycle/w51');
  c.git('fetch', '-q', 'origin');

  const here = [remoteRefs(c), leftovers(), c.git('branch', '--list')];
  const refuse = async (args: string[], reason: string): Promise<void> => {
    const r = await run(['cycle', 'start', ...args], c.root);
    expect(r.code, `${args.join(' ')}\n${r.out}${r.err}`).toBe(2);
    expect(r.err, args.join(' ')).toContain(reason);
    expect(r.err, args.join(' ')).toContain('nothing was written or pushed');
    expect(r.out).toBe('');
  };
  await refuse(['w50', ...START, '--goal', 'E-9'], 'lint.cycle-file');
  await refuse(['w50', ...START, '--goal', 'S-1'], 'a goal is an epic');
  await refuse(['w50', ...START, '--goal', 'E-3'], 'Done when');
  await refuse(['w50', '--start', '2026-12-01', '--end', '2026-12-10', '--goal', 'E-2'], 'overlap');
  await refuse(['w48', ...START, '--goal', 'E-2'], 'already exists');
  await refuse(['w51', ...START, '--goal', 'E-2'], 'already exists on origin');
  expect([remoteRefs(c), leftovers(), c.git('branch', '--list')]).toEqual(here);
}, 180_000);

it('risk:security a name, a goal id or a day that is not plainly written is refused with exit 2 before any path or branch is built, and nothing is pushed', async () => {
  const c = cloneWith((root) => writeFiles(root, goals()));
  const here = [remoteRefs(c), leftovers()];
  const refuse = async (args: string[], reason: string): Promise<void> => {
    const r = await run(['cycle', 'start', ...args], c.root);
    expect(r.code, `${args.join(' ')}\n${r.out}${r.err}`).toBe(2);
    expect(r.err, args.join(' ')).toContain(reason);
    expect(r.err, args.join(' ')).toContain('nothing was written or pushed');
  };
  await refuse(['../w50', ...START, '--goal', 'E-1'], 'not a cycle name');
  await refuse(['W50', ...START, '--goal', 'E-1'], 'not a cycle name');
  await refuse(['w50', ...START, '--goal', '../E-1'], 'not a safe ticket id');
  await refuse(['w50', '--start', '2026-12-07\nname: x', '--end', '2026-12-18', '--goal', 'E-1'], 'YYYY-MM-DD');
  await refuse(['w50', '--start', '2026-12-07', '--goal', 'E-1'], '--end');
  await refuse(['w50', '--end', '2026-12-18', '--goal', 'E-1'], '--start');
  await refuse(['w50', '--start', '2026-12-18', '--end', '2026-12-07', '--goal', 'E-1'], 'before start');
  await refuse(['w50', '--start', '2026-02-30', '--end', '2026-03-10', '--goal', 'E-1'], 'no day of the calendar');
  await refuse(['w50', ...START, '--goal', 'E-1', '--goal', 'E-1'], 'twice');
  expect([remoteRefs(c), leftovers()]).toEqual(here);
}, 180_000);
