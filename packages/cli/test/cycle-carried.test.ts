// accord audit names a goal epic that two or more closed cycle files list and that is still live. It reads files, writes nothing and runs no drop.
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket, LANE_S_BODY, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

const dirs: string[] = [];
const clones: Clone[] = [];
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const CONVENTIONS = '# Conventions\n\n<!-- One rule per line. -->\n';

/** A cycle file; a closed one holds a `## Report` section. */
const cycleText = (name: string, goals: string[], start: string, closed: boolean): string =>
  ['---', `name: ${name}`, `start: ${start}`, `end: ${start.slice(0, 8)}28`, `goals: [${goals.join(', ')}]`, '---', '', 'Ship the export.', '', ...(closed ? ['## Report', '', '- Goals carried: none', ''] : [])].join('\n');

/** A goal epic with a `## Done when` line. */
const goalEpic = (id: string, status = 'draft'): string => laneTicket(id, { lane: 'S', frontmatter: [`status: ${status}`], body: LANE_S_BODY }).replace('type: story', 'type: epic');

/** A sandbox on branch main holding `files` beside the config, committed. */
function sandbox(files: Files): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/product/conventions.md': CONVENTIONS, ...files });
  commitMsg(repo, 'add files');
  return repo;
}

const audit = async (repo: string): Promise<{ lines: string[]; out: string; code: number }> => {
  const r = await run(['audit'], repo);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err, code: r.code };
};
const carriedLines = (lines: string[]): string[] => lines.filter((l) => l.startsWith('gap: cycle-carried:'));

it('risk:regression a live goal listed by closed cycles w48 and w50 prints exactly one cycle-carried line with its fix', async () => {
  const repo = sandbox({
    'accord/cycles/w48.md': cycleText('w48', ['E-2'], '2026-11-23', true),
    'accord/cycles/w50.md': cycleText('w50', ['E-2'], '2026-12-07', true),
    [P('E-2')]: goalEpic('E-2'),
    [P('S-4')]: laneTicket('S-4', { frontmatter: ['parent: E-2'] }),
  });
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  const lines = carriedLines(r.lines);
  expect(lines, r.out).toHaveLength(1);
  expect(lines[0]).toBe(
    'gap: cycle-carried: E-2 "Export" has been carried through 2 cycles (w48, w50); unfinished: S-4 - fix: answer done, carry or drop for E-2 at the next cycle close, or accord drop E-2 --reason "<why>"',
  );
});

it('risk:regression with no cycle file the audit prints no cycle-carried line, and cycle files that carry no goal twice leave its other output unchanged', async () => {
  const files: Files = { [P('E-2')]: goalEpic('E-2'), [P('S-4')]: laneTicket('S-4', { frontmatter: ['parent: E-2'] }) };
  const none = await audit(sandbox(files));
  expect(none.code, none.out).toBe(0);
  expect(carriedLines(none.lines), none.out).toEqual([]);

  const once = await audit(sandbox({ ...files, 'accord/cycles/w48.md': cycleText('w48', ['E-2'], '2026-11-23', true), 'accord/cycles/w50.md': cycleText('w50', ['E-2'], '2026-12-07', false) }));
  expect(once.code, once.out).toBe(0);
  expect(once.out).toBe(none.out);
});

it('risk:regression a closed or dropped goal is not named, and the gap count counts the line', async () => {
  const cycles = { 'accord/cycles/w48.md': cycleText('w48', ['E-2'], '2026-11-23', true), 'accord/cycles/w50.md': cycleText('w50', ['E-2'], '2026-12-07', true) };
  const live = await audit(sandbox({ ...cycles, [P('E-2')]: goalEpic('E-2') }));
  const dropped = await audit(sandbox({ ...cycles, [P('E-2')]: goalEpic('E-2', 'dropped') }));
  const closed = await audit(sandbox({ ...cycles, [P('E-2')]: goalEpic('E-2', 'closed') }));
  expect(carriedLines(live.lines), live.out).toHaveLength(1);
  expect(carriedLines(dropped.lines), dropped.out).toEqual([]);
  expect(carriedLines(closed.lines), closed.out).toEqual([]);
  const count = (lines: string[]): number => Number(lines.find((l) => l.startsWith('gaps:'))?.slice(6));
  expect(count(live.lines)).toBe(count(dropped.lines) + 1);
});

it('risk:regression the audit only reminds: the repository is unchanged', async () => {
  const repo = sandbox({
    'accord/cycles/w48.md': cycleText('w48', ['E-2'], '2026-11-23', true),
    'accord/cycles/w50.md': cycleText('w50', ['E-2'], '2026-12-07', true),
    [P('E-2')]: goalEpic('E-2'),
  });
  const before = gitRun(repo, 'status', '--porcelain') + gitRun(repo, 'rev-parse', 'HEAD') + gitRun(repo, 'branch', '--list');
  const r = await audit(repo);
  expect(carriedLines(r.lines), r.out).toHaveLength(1);
  expect(gitRun(repo, 'status', '--porcelain') + gitRun(repo, 'rev-parse', 'HEAD') + gitRun(repo, 'branch', '--list')).toBe(before);
});

it('risk:regression a close that carries a goal that is already closed, live or archived, warns for each after its carried line and writes the close', async () => {
  const c = makeClone({ tickets: [] });
  clones.push(c);
  writeFiles(c.root, {
    'accord/cycles/w50.md': cycleText('w50', ['E-2', 'E-3', 'E-4'], '2026-12-07', false),
    [P('E-2')]: goalEpic('E-2', 'closed'),
    'accord/archive/E-3.md': goalEpic('E-3', 'closed'),
    [P('E-4')]: goalEpic('E-4'),
  });
  commitAll(c.root, 'cycle fixture');
  c.git('push', '-q', 'origin', 'main');
  const args = ['cycle', 'close', 'w50', '--carry', 'E-2', 'E-3', 'E-4', '--next', 'w52', '--next-start', '2027-01-04', '--next-end', '2027-01-28'];
  const said = [
    'carried: E-2 (to w52)',
    'warning: E-2 is already closed and goes on into w52',
    'carried: E-3 (to w52)',
    'warning: E-3 is already closed and goes on into w52',
    'carried: E-4 (to w52)',
    'next cycle: accord/cycles/w52.md (new)',
  ];
  const dry = await run([...args, '--dry-run'], c.root);
  expect(dry.code, dry.out + dry.err).toBe(0);
  expect(dry.out.split('\n').slice(0, 6)).toEqual(said);
  const r = await run(args, c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split('\n').slice(0, 6)).toEqual(said);
  expect(gitRun(c.remote, 'show', 'cycle/w50-close:accord/cycles/w52.md')).toContain('goals: [E-2, E-3, E-4]');
}, 240_000);
