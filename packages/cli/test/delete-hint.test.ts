// A refusal for a branch name that is taken on origin prints the command that deletes that branch only when the default branch holds the branch's tip: a printed command is run as it stands, by a person or an agent, and
// the commits of a deleted branch that are nowhere else are lost. Real git with a bare origin in temporary folders.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { doneTicket, makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { cleanup, commitAll, gitRun, mergeMsg, run, writeDoneFolder, writeFiles } from './helpers/repo.js';
import { CONFIG, LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';

// A case sets `push` to have a teammate push immediately before the command's next `git ls-remote`: after the command's fetch and before its look at origin.
const between = vi.hoisted(() => ({ push: undefined as (() => void) | undefined }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file === 'git' && between.push !== undefined && args.includes('ls-remote')) {
        const push = between.push;
        between.push = undefined;
        push();
      }
      return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
    },
  };
});

const clones: Clone[] = [];
const dirs: string[] = [];
afterEach(() => {
  between.push = undefined;
  while (clones.length > 0) clones.pop()?.cleanupAll();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A clone whose origin/main holds `files` and what `fill` writes, committed and pushed. */
function cloneWith(files: Record<string, string>, fill?: (root: string) => void): Clone {
  const c = makeClone({ tickets: [] });
  clones.push(c);
  writeFiles(c.root, files);
  fill?.(c.root);
  commitAll(c.root, 'fixture');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

const stamp = (): string => new Date().toISOString().slice(0, 10).replaceAll('-', '');
const goalEpic = (id: string): string => laneTicket(id, { lane: 'S', frontmatter: ['status: draft'], body: LANE_S_BODY }).replace('type: story', 'type: epic');
const CYCLE = ['---', 'name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]', '---', ''].join('\n');

interface Setup {
  c: Clone;
  argv: string[];
  branch: string;
}

const COMMANDS: { name: string; setup: () => Setup }[] = [
  {
    name: 'archive',
    setup: () => ({ c: cloneWith({}, (root) => writeDoneFolder(root, 'A-1', (id) => doneTicket(id, 'abc1234'))), argv: ['archive'], branch: `archive/${stamp()}` }),
  },
  {
    name: 'cycle start',
    setup: () => ({ c: cloneWith({ 'accord/tickets/E-1.md': goalEpic('E-1') }), argv: ['cycle', 'start', 'w50', '--start', '2026-12-07', '--end', '2026-12-18', '--goal', 'E-1'], branch: 'cycle/w50' }),
  },
  {
    name: 'cycle close',
    setup: () => ({ c: cloneWith({ 'accord/tickets/E-1.md': goalEpic('E-1'), 'accord/cycles/w50.md': CYCLE }), argv: ['cycle', 'close', 'w50', '--done', 'E-1'], branch: 'cycle/w50-close' }),
  },
  {
    name: 'rules write',
    setup: () => {
      const dir = mkdtempSync(join(tmpdir(), 'accord-actions-'));
      dirs.push(dir);
      writeFileSync(join(dir, 'actions.txt'), 'add: billing: Amounts are rounded half away from zero\n');
      const c = cloneWith({ 'accord/config.yml': CONFIG + 'people:\n  fixture@example.invalid: AB\n' });
      return { c, argv: ['rules', 'write', join(dir, 'actions.txt')], branch: `rules/${stamp()}-AB` };
    },
  },
];

/** A teammate's clone holding one commit over main, on its branch `side`, that is nowhere else yet. */
function teammate(c: Clone): { dir: string; tip: string } {
  const dir = c.otherClone();
  gitRun(dir, 'switch', '-q', '-c', 'side');
  writeFiles(dir, { 'work.txt': 'work that is nowhere else\n' });
  commitAll(dir, 'work');
  return { dir, tip: gitRun(dir, 'rev-parse', 'HEAD').trim() };
}
const pushSide = (dir: string, branch: string): void => void gitRun(dir, 'push', '-q', 'origin', 'side:refs/heads/' + branch);

const HELD = (branch: string): string =>
  `${branch} already exists on origin - merge or close that pull request first, or delete the branch with git push origin --delete ${branch}, then try again - nothing was written or pushed\n`;
const NOT_HELD = (branch: string): string =>
  `${branch} already exists on origin and the default branch does not hold it - merge or close its pull request, or ask whoever pushed it, then try again - nothing was written or pushed\n`;

/** The same refusal twice, each time with nothing here or on origin changed. `afterFirst` looks at the clone between the two runs. */
async function refusedTwice({ c, argv, branch }: Setup, tip: string, message: string, afterFirst?: () => void): Promise<void> {
  const here = (): string[] => [c.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/'), c.git('worktree', 'list', '--porcelain'), c.git('status', '--porcelain', '--untracked-files=all')];
  const before = here();
  const main = gitRun(c.remote, 'rev-parse', 'main').trim();
  for (const turn of [1, 2]) {
    const r = await run(argv, c.root);
    expect(r, `run ${turn}`).toEqual({ code: 2, out: '', err: message });
    expect(here(), `run ${turn}`).toEqual(before);
    expect(gitRun(c.remote, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n').filter((l) => l !== '').sort(), `run ${turn}`).toEqual([`refs/heads/${branch} ${tip}`, `refs/heads/main ${main}`].sort());
    if (turn === 1) afterFirst?.();
  }
}

for (const command of COMMANDS) {
  it(`risk:data-loss ${command.name}: a branch on origin with a commit the default branch lacks gets no delete command`, async () => {
    const s = command.setup();
    const { dir, tip } = teammate(s.c);
    pushSide(dir, s.branch);
    await refusedTwice(s, tip, NOT_HELD(s.branch));
  }, 120_000);

  it(`risk:data-loss ${command.name}: a squash merged branch gets no delete command, as its tip is not on the default branch`, async () => {
    const s = command.setup();
    const { dir, tip } = teammate(s.c);
    pushSide(dir, s.branch);
    gitRun(dir, 'switch', '-q', 'main');
    gitRun(dir, 'merge', '-q', '--squash', 'side');
    commitAll(dir, 'squash merge of side');
    gitRun(dir, 'push', '-q', 'origin', 'main');
    await refusedTwice(s, tip, NOT_HELD(s.branch));
  }, 120_000);

  it(`risk:data-loss ${command.name}: a tip pushed after the fetch, which this clone lacks, gets no delete command`, async () => {
    const s = command.setup();
    const { dir, tip } = teammate(s.c);
    const main = gitRun(s.c.remote, 'rev-parse', 'main').trim();
    between.push = () => pushSide(dir, s.branch);
    const first = await run(s.argv, s.c.root);
    expect(first).toEqual({ code: 2, out: '', err: NOT_HELD(s.branch) });
    expect(between.push).toBeUndefined();
    expect(() => s.c.git('cat-file', '-e', tip)).toThrow();
    expect(gitRun(s.c.remote, 'rev-parse', s.branch).trim()).toBe(tip);
    expect(gitRun(s.c.remote, 'rev-parse', 'main').trim()).toBe(main);
    // the next run fetches the tip, and the answer is the same
    await refusedTwice(s, tip, NOT_HELD(s.branch));
  }, 120_000);

  it(`risk:regression ${command.name}: a branch left behind by a merge commit keeps the command that deletes it`, async () => {
    const s = command.setup();
    const { dir, tip } = teammate(s.c);
    pushSide(dir, s.branch);
    gitRun(dir, 'switch', '-q', 'main');
    mergeMsg(dir, 'side', 'Merge side');
    gitRun(dir, 'push', '-q', 'origin', 'main');
    await refusedTwice(s, tip, HELD(s.branch));
  }, 120_000);
}

// `accord worktree open` has a refusal of its own, for a branch of the claim's name that is no claim. It judges the copy of the branch this clone holds, and origin's tip too before it names a delete.
const CLAIM_NOT_HELD = (claim: string): string =>
  `${claim} already exists on origin and the default branch does not hold its tip - nothing was created; look at its pull request: when it was squash merged the branch can go, else ask whoever pushed it, then try again\n`;
const CLAIM_HELD = (claim: string): string =>
  `${claim} already exists on origin - nothing was created; if that branch is stale, delete it with \`git push origin --delete ${claim}\` and \`git branch -dr origin/${claim}\`, then try again\n`;

const FORMAT = '--format=%(refname) %(objectname)';
/** Every worktree and branch here, and every branch of origin. */
const everything = (c: Clone): string[] => [c.git('worktree', 'list', '--porcelain'), c.git('for-each-ref', FORMAT, 'refs/heads/'), gitRun(c.remote, 'for-each-ref', FORMAT)];

async function openRefused(c: Clone, argv: string[], message: string): Promise<void> {
  const before = everything(c);
  for (const turn of [1, 2]) {
    const r = await run(argv, c.root);
    expect([r.code, r.err], `run ${turn}\n${r.out}`).toEqual([2, message]);
    expect(everything(c), `run ${turn}`).toEqual(before);
  }
}

/** A clone under `template` whose queued draft Q-1 was squash merged, its branch left on origin; this checkout holds the merged default branch. */
async function squashedDraft(template: string): Promise<Clone> {
  const c = cloneWith({ 'accord/config.yml': CONFIG + `branch: "${template}"\n` });
  const queued = await run(['new', 'ticket', 'Q-1', '--queue', '--lane', 'M', '--title', 'Fix login', '--no-dup-check'], c.root);
  expect(queued.code, queued.err).toBe(0);
  const mate = c.otherClone();
  const draft = /^branch: (.+)$/m.exec(queued.out)?.[1] as string;
  gitRun(mate, 'merge', '-q', '--squash', 'origin/' + draft);
  commitAll(mate, 'queue Q-1 (squash)');
  gitRun(mate, 'push', '-q', 'origin', 'main');
  c.git('fetch', '-q', 'origin');
  c.git('merge', '-q', '--ff-only', 'origin/main');
  return c;
}

it('risk:data-loss worktree open: a squash-merged draft on the plain name gets neither the push that deletes nor the local ref delete', async () => {
  const c = await squashedDraft('feature/{id}');
  await openRefused(c, ['worktree', 'open', 'Q-1'], CLAIM_NOT_HELD('feature/Q-1'));
}, 180_000);

it('risk:data-loss worktree open: a squash-merged draft on a claim of another name gets neither of the two', async () => {
  const c = await squashedDraft('{type}/{id}-{slug}');
  await openRefused(c, ['worktree', 'open', 'Q-1', '--change', 'chore'], CLAIM_NOT_HELD('chore/Q-1-fix-login'));
}, 180_000);

const OPEN = ['worktree', 'open', 'ST-9', '--change', 'feat'];
const NAME = 'feat/ST-9-export';
/**
 * A clone in which `--change feat` claims feat/ST-9-export for ST-9. A branch of that name is normally read as the claim and opened. Here it is no claim: a ticket ST stands beside ST-9, so the readers take the name
 * for ST's, while the claim of ST-9 still renders it.
 */
const typedClone = (): Clone =>
  cloneWith({ 'accord/config.yml': CONFIG + 'branch: "{type}/{id}-{slug}"\n', 'accord/tickets/ST.md': laneTicket('ST'), 'accord/tickets/ST-9.md': laneTicket('ST-9') });
/** The same, with that name on origin at a commit the default branch holds, which this clone has fetched. */
function heldClaimName(): Clone {
  const c = typedClone();
  c.git('push', '-q', 'origin', 'main:refs/heads/' + NAME);
  c.git('fetch', '-q', 'origin');
  return c;
}

it('risk:data-loss worktree open: a branch of the claim name with somebody else\'s commits and no draft gets neither of the two', async () => {
  const c = typedClone();
  const { dir } = teammate(c);
  pushSide(dir, NAME);
  c.git('fetch', '-q', 'origin');
  await openRefused(c, OPEN, CLAIM_NOT_HELD(NAME));
}, 180_000);

it('risk:data-loss worktree open: commits pushed to the branch after the fetch leave no delete command, though the copy here is on the default branch', async () => {
  const c = heldClaimName();
  const { dir, tip } = teammate(c);
  between.push = () => pushSide(dir, NAME);
  const r = await run(OPEN, c.root);
  expect([r.code, r.err], r.out).toEqual([2, CLAIM_NOT_HELD(NAME)]);
  expect(between.push).toBeUndefined();
  expect(gitRun(c.remote, 'rev-parse', NAME).trim()).toBe(tip);
  expect(() => c.git('cat-file', '-e', tip)).toThrow();
}, 180_000);

it('risk:data-loss worktree open: an origin that cannot be read leaves no delete command', async () => {
  const c = heldClaimName();
  c.git('remote', 'set-url', 'origin', c.remote + '-gone');
  await openRefused(c, OPEN, CLAIM_NOT_HELD(NAME));
}, 180_000);

it('risk:regression worktree open: a branch of the claim name that the default branch holds and that is no draft keeps both commands', async () => {
  await openRefused(heldClaimName(), OPEN, CLAIM_HELD(NAME));
}, 180_000);
