// accord cycle close: one pushed branch holds the goal epic edits, the report and, in a second commit, the archive renames, with no checkout touched.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { setFrontmatterKey } from '@accord-dev/accord-core';
import { doneTicket, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { commitAll, commitMsg, gitRun, run, writeDoneFolder, writeFiles } from './helpers/repo.js';
import { LANE_BODY, LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';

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

const noBranch = (c: Clone): string => c.git('branch', '--list', 'cycle/*').trim();

it('risk:regression a goal answered done with unfinished children prints one line for each, on a dry run and on a real one, and the close goes through', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, {
      'accord/cycles/w50.md': cycleFile('w50', ['E-1']),
      'accord/tickets/E-1.md': goalEpic('E-1'),
      'accord/tickets/S-4.md': child('S-4', 'E-1', 'open'),
      'accord/tickets/S-5.md': child('S-5', 'E-1', 'draft'),
    });
    writeDoneFolder(root, 'S-1', doneText, { parent: 'E-1' });
  });
  c.git('push', '-q', 'origin', 'main:refs/heads/t/S-4');
  c.git('fetch', '-q', 'origin');
  const open = ['unfinished under done E-1: S-4 (open, claimed)', 'unfinished under done E-1: S-5 (draft, not claimed)'];
  const dry = await run(['cycle', 'close', 'w50', '--done', 'E-1', '--dry-run'], c.root);
  expect(dry.code, dry.out + dry.err).toBe(0);
  expect(lines(dry.out).slice(0, 3)).toEqual(['closed: E-1', ...open]);
  const r = await run(['cycle', 'close', 'w50', '--done', 'E-1'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toEqual(['closed: E-1', ...open, 'moved: E-1 (closed)', 'moved: S-1 (done)', 'report: accord/cycles/w50.md', 'branch: cycle/w50-close', 'base: main', 'title: cycle: cycle/w50-close']);
  expect(dry.out.startsWith(r.out)).toBe(true);
}, 240_000);

it('risk:regression a goal epic that carries approved_hash is edited in commit 1 and left in accord/tickets/ with its finished child, and both are named', async () => {
  const c = cloneWith((root) => {
    const epic = laneTicket('E-5', { frontmatter: ['status: draft', 'approved_hash: "fnv1a64:0000000000000000"'], body: LANE_BODY + '\n## Done when\nPressing export saves report.csv.\n' }).replace('type: story', 'type: epic');
    writeFiles(root, { 'accord/cycles/w50.md': cycleFile('w50', ['E-5']), 'accord/tickets/E-5.md': epic });
    writeDoneFolder(root, 'S-9', doneText, { parent: 'E-5' });
  });
  const r = await run(['cycle', 'close', 'w50', '--done', 'E-5'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)).toEqual([
    'closed: E-5',
    'held: E-5 - carries approved_hash, which the CI check protects; it moves with its children at the next accord archive',
    'held: S-9 - its epic E-5 moves at the next accord archive',
    'report: accord/cycles/w50.md',
    'branch: cycle/w50-close',
    'base: main',
    'title: cycle: cycle/w50-close',
  ]);
  // one commit: the status edit and the report, no rename
  expect(lines(gitRun(c.remote, 'log', '--format=%s', 'main..cycle/w50-close'))).toHaveLength(1);
  expect(lines(gitRun(c.remote, 'diff', '--name-status', 'main', 'cycle/w50-close')).sort()).toEqual(['M\taccord/cycles/w50.md', 'M\taccord/tickets/E-5.md']);
  expect(gitRun(c.remote, 'show', 'cycle/w50-close:accord/tickets/E-5.md')).toMatch(/^status: "?closed"?$/m);
  expect(gitRun(c.remote, 'ls-tree', '--name-only', 'cycle/w50-close', 'accord/tickets/S-9.md').trim()).toBe('accord/tickets/S-9.md');
}, 120_000);

it('risk:regression every refusal of the answers exits 2 with its reason and leaves no branch and nothing pushed', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, {
      'accord/cycles/w50.md': cycleFile('w50', ['E-1', 'E-2']),
      'accord/cycles/w49.md': cycleFile('w49', ['E-1']).replace('start: 2026-12-07', 'start: 2026-11-23').replace('end: 2026-12-18', 'end: 2026-12-04') + '\n## Report\n\nClosed.\n',
      'accord/cycles/w48.md': cycleFile('w48', ['E-1']).replace('start: 2026-12-07', 'start: 2026-11-09').replace('end: 2026-12-18', 'end: 2026-11-20').replace('goals:', 'colour: red\ngoals:'),
      'accord/tickets/E-1.md': goalEpic('E-1'),
      'accord/tickets/E-2.md': goalEpic('E-2'),
    });
  });
  const here = [remoteRefs(c), leftovers()];
  const refused = async (args: string[], reason: string): Promise<void> => {
    const r = await run(['cycle', 'close', ...args], c.root);
    expect(r.code, args.join(' ') + '\n' + r.out + r.err).toBe(2);
    expect(r.err, args.join(' ')).toContain(reason);
    expect(r.err, args.join(' ')).toContain('nothing was written or pushed');
    expect(r.out, args.join(' ')).toBe('');
    expect([remoteRefs(c), leftovers(), noBranch(c)], args.join(' ')).toEqual([...here, '']);
  };
  await refused(['w50', '--done', 'E-1'], 'E-2 has no answer');
  await refused(['w50', '--done', 'E-1', 'E-2', '--drop', 'E-2=not needed'], 'E-2 is answered twice');
  await refused(['w50', '--done', 'E-1', '--drop', 'E-2=a', '--drop', 'E-2=b'], 'E-2 is answered twice');
  await refused(['w50', '--done', 'E-1', 'E-2', 'E-9'], 'E-9 is no goal of the cycle');
  await refused(['w50', '--done', 'E-1', '--carry', 'E-2'], 'carried but no next cycle is named');
  await refused(['w50', '--done', 'E-1', '--carry', 'E-2', '--next', 'w50', '--next-start', '2026-12-21', '--next-end', '2027-01-08'], 'the cycle being closed');
  await refused(['w50', '--done', 'E-1', '--carry', 'E-2', '--next', 'w52'], 'needs --next-start and --next-end');
  await refused(['w50', '--done', 'E-1', '--carry', 'E-2', '--next-start', '2026-12-21'], '--next-start and --next-end belong to --next');
  await refused(['w50', '--done', 'E-1', '--drop', 'E-2='], 'must be one line of plain text');
  await refused(['w49', '--done', 'E-1'], 'is already closed');
  await refused(['w48', '--done', 'E-1'], 'does not read');
  await refused(['w48', '--done', 'E-1'], 'lint.cycle-file');
  await refused(['w48', '--done', 'E-1'], 'colour');
}, 240_000);

it('risk:regression a second close while its unmerged branch is on origin is refused naming no delete command', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, { 'accord/cycles/w50.md': cycleFile('w50', ['E-1', 'E-2']), 'accord/tickets/E-1.md': goalEpic('E-1'), 'accord/tickets/E-2.md': goalEpic('E-2') });
  });
  const first = await run(['cycle', 'close', 'w50', '--done', 'E-1', 'E-2'], c.root);
  expect(first.code, first.out + first.err).toBe(0);
  const here = remoteRefs(c);
  const second = await run(['cycle', 'close', 'w50', '--done', 'E-1', 'E-2'], c.root);
  expect(second.code).toBe(2);
  expect(second.err).toContain('cycle/w50-close already exists on origin and the default branch does not hold it - merge or close its pull request, or ask whoever pushed it, then try again');
  expect(second.err).not.toContain('--delete');
  expect(second.err).toContain('nothing was written or pushed');
  expect(remoteRefs(c)).toBe(here);
}, 240_000);

it('risk:regression a would-be next cycle that overlaps another cycle is refused through the lint of the would-be default branch', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, {
      'accord/cycles/w50.md': cycleFile('w50', ['E-1', 'E-2']),
      'accord/cycles/w51.md': cycleFile('w51', ['E-2']).replace('start: 2026-12-07', 'start: 2026-12-21').replace('end: 2026-12-18', 'end: 2027-01-01'),
      'accord/tickets/E-1.md': goalEpic('E-1'),
      'accord/tickets/E-2.md': goalEpic('E-2'),
    });
  });
  const here = [remoteRefs(c), leftovers()];
  const r = await run(['cycle', 'close', 'w50', '--done', 'E-1', '--carry', 'E-2', '--next', 'w52', '--next-start', '2026-12-28', '--next-end', '2027-01-08'], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('would fail lint after the close');
  expect(r.err).toContain('lint.cycle-file');
  expect(r.err).toContain('accord/cycles/w52.md');
  expect(r.err).toContain('nothing was written or pushed');
  expect([remoteRefs(c), leftovers(), noBranch(c)]).toEqual([...here, '']);
  // the same close with days that touch no other cycle goes through
  const fine = await run(['cycle', 'close', 'w50', '--done', 'E-1', '--carry', 'E-2', '--next', 'w52', '--next-start', '2027-01-04', '--next-end', '2027-01-15'], c.root);
  expect(fine.code, fine.out + fine.err).toBe(0);
}, 240_000);

it('risk:regression --dry-run prints the lines a real run prints, then the report, and creates no branch, object or temporary folder', async () => {
  const c = threeGoals();
  const answers = ['--done', 'E-1', '--carry', 'E-2', '--drop', 'E-3=no longer needed', ...NEXT];
  const objects = c.git('count-objects', '-v');
  const before = [remoteRefs(c), leftovers(), c.git('rev-parse', 'HEAD'), c.git('status', '--porcelain')];
  const dry = await run(['cycle', 'close', 'w50', ...answers, '--dry-run'], c.root);
  expect(dry.code, dry.out + dry.err).toBe(0);
  expect([remoteRefs(c), leftovers(), c.git('rev-parse', 'HEAD'), c.git('status', '--porcelain')]).toEqual(before);
  expect(noBranch(c)).toBe('');
  expect(c.git('count-objects', '-v')).toBe(objects);
  expect(dry.out).toContain('unfinished under dropped E-3: S-7 (open, claimed)');
  expect(dry.out).toContain('moved: E-3 (dropped)');
  expect(dry.out).toContain('held: S-6 - ');
  expect(dry.out).toContain('dry run: nothing was created, written or pushed');
  expect(dry.out).toContain('- Goals dropped: E-3 "Export" (no longer needed)');
  const real = await run(['cycle', 'close', 'w50', ...answers], c.root);
  expect(real.code, real.out + real.err).toBe(0);
  expect(dry.out.startsWith(real.out)).toBe(true);
  expect(dry.out + dry.err).not.toContain('\\');
}, 240_000);

it('risk:security an id or a name with .., a slash or a space, and an answer with no =, is refused before any path is built', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, { 'accord/cycles/w50.md': cycleFile('w50', ['E-1']), 'accord/tickets/E-1.md': goalEpic('E-1') });
  });
  const here = [remoteRefs(c), leftovers()];
  for (const [args, reason] of [
    [['w50', '--done', 'E 1'], 'not a safe ticket id'],
    [['w50', '--done', 'a/b'], 'not a safe ticket id'],
    [['w50', '--carry', '../E-1', '--next', 'w52'], 'not a safe ticket id'],
    [['w50', '--drop', '../E-1=x'], 'not a safe ticket id'],
    [['w50', '--drop', 'E-1'], 'not an answer'],
    [['w50', '--done', 'E-1', '--next', '../w52'], 'not a cycle name'],
    [['w50', '--done', 'E-1', '--next', 'w 52'], 'not a cycle name'],
    [['w/50', '--done', 'E-1'], 'not a cycle name'],
  ] as Array<[string[], string]>) {
    const r = await run(['cycle', 'close', ...args], c.root);
    expect(r.code, args.join(' ') + r.out + r.err).toBe(2);
    expect(r.err, args.join(' ')).toContain(reason);
    expect(r.out + r.err).not.toContain('\\');
  }
  expect([remoteRefs(c), leftovers()]).toEqual(here);
}, 240_000);

/** An empty claim commit authored at `iso` (UTC), as a ticket's claim leaves on the default branch. */
const claimAt = (c: Clone, id: string, iso: string): void => {
  commitMsg(c.root, `claim: ${id}`, new Date(iso), true);
};

it('risk:regression the report counts the work claimed within the cycle days from the claim commits of the default branch, archived and squash-merged tickets included, and names a goal carried through two cycles', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, {
      'accord/cycles/w50.md': cycleFile('w50', ['E-1', 'E-2']),
      'accord/cycles/w48.md': cycleFile('w48', ['E-2']).replace('start: 2026-12-07', 'start: 2026-11-23').replace('end: 2026-12-18', 'end: 2026-12-04') + '\n## Report\n\nClosed.\n',
      'accord/tickets/E-1.md': goalEpic('E-1'),
      'accord/tickets/E-2.md': goalEpic('E-2'),
      'accord/archive/A-1.md': setFrontmatterKey(doneText('A-1'), 'parent', 'E-1'),
    });
    writeDoneFolder(root, 'S-1', doneText, { parent: 'E-1' });
    writeDoneFolder(root, 'U-1', doneText);
    writeDoneFolder(root, 'X-1', doneText);
  });
  claimAt(c, 'E-1', '2026-12-07T00:00:00Z');
  claimAt(c, 'S-1', '2026-12-08T09:00:00Z');
  claimAt(c, 'A-1', '2026-12-09T09:00:00Z');
  claimAt(c, 'U-1', '2026-12-18T23:00:00Z');
  claimAt(c, 'X-1', '2026-12-19T00:00:00Z');
  // Q-1 has no claim commit on the default branch (its branch was squash-merged): the day its folder first appeared counts
  writeDoneFolder(c.root, 'Q-1', doneText);
  commitMsg(c.root, 'Q-1 squash', new Date('2026-12-10T12:00:00Z'));
  c.git('push', '-q', 'origin', 'main');
  const r = await run(['cycle', 'close', 'w50', '--done', 'E-1', '--carry', 'E-2', ...NEXT], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const report = gitRun(c.remote, 'show', 'cycle/w50-close~1:accord/cycles/w50.md');
  expect(report).toContain('\n- Work claimed from 2026-12-07 to 2026-12-18: 4 tickets, 2 under goals (50%), 2 unplanned (Q-1, U-1)\n');
  // E-2 was a goal of the closed cycle w48 and is carried again: it has gone through two cycles
  expect(report.trimEnd().endsWith('- Carried through two or more cycles: E-2 (w48, w50) with no unfinished tickets')).toBe(true);
}, 240_000);

it('risk:security the dry run prints the report with a hostile goal title escaped, and a real run commits it escaped', async () => {
  const c = cloneWith((root) => {
    const hostile = goalEpic('E-1').replace('title: "Export"', 'title: "Ship \\u202Esdrawkcab \\u2028 \\u009B"');
    writeFiles(root, { 'accord/cycles/w50.md': cycleFile('w50', ['E-1']), 'accord/tickets/E-1.md': hostile });
  });
  const raw = /[\u202E\u2028\u009B]/;
  const dry = await run(['cycle', 'close', 'w50', '--done', 'E-1', '--dry-run'], c.root);
  expect(dry.code, dry.out + dry.err).toBe(0);
  expect(dry.out + dry.err).not.toMatch(raw);
  expect(dry.out).toContain('- Goals done: E-1 "Ship <U+202E>sdrawkcab <U+2028> <U+009B>"');
  const real = await run(['cycle', 'close', 'w50', '--done', 'E-1'], c.root);
  expect(real.code, real.out + real.err).toBe(0);
  const committed = gitRun(c.remote, 'show', 'cycle/w50-close~1:accord/cycles/w50.md');
  expect(committed).not.toMatch(raw);
  expect(committed).toContain('- Goals done: E-1 "Ship <U+202E>sdrawkcab <U+2028> <U+009B>"');
}, 240_000);

it('risk:regression a finished ticket whose folder holds a file name with a DEL character stays at the close, held with the line that says to rename it', async () => {
  const c = cloneWith((root) => {
    writeFiles(root, { 'accord/cycles/w50.md': cycleFile('w50', ['E-1']), 'accord/tickets/E-1.md': goalEpic('E-1') });
    writeDoneFolder(root, 'S-1', doneText, { parent: 'E-1' });
    writeDoneFolder(root, 'U-1', doneText);
  });
  // the name goes in with git's plumbing, since a checkout could not hold some of these names
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: c.root, input: 'evidence\n', encoding: 'utf8' }).trim();
  execFileSync('git', ['update-index', '--add', '-z', '--index-info'], { cwd: c.root, input: `100644 ${blob}\taccord/tickets/U-1/evidence/a\x7fb.png\0` });
  c.git('commit', '-q', '-m', 'a folder file with an odd name');
  c.git('push', '-q', 'origin', 'main');
  const r = await run(['cycle', 'close', 'w50', '--done', 'E-1'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out).filter((l) => l.startsWith('moved: ') || l.startsWith('held: '))).toEqual([
    'moved: E-1 (closed)',
    'moved: S-1 (done)',
    'held: U-1 - a file name under accord/tickets/U-1/ holds a quote, a backslash or a control character, which the CI check reads as another path; rename the file',
  ]);
  const second = gitRun(c.remote, 'rev-parse', 'cycle/w50-close').trim();
  expect(gitRun(c.remote, 'ls-tree', '--name-only', second, 'accord/tickets/U-1.md').trim()).toBe('accord/tickets/U-1.md');
}, 240_000);
