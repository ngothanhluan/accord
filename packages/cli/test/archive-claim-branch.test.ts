// A claim branch outlives its ticket's move into accord/archive/: audit, the hook, worktree open, worktree clean and the id history keep answering as for a finished ticket.
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as proc from '../src/load/proc.js';
import { laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, makeRepo, run, writeFiles } from './helpers/repo.js';
import { copy, doneOnRemote, has, lines, ticketWorktree, useSandboxes, withAction } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs), cleanBudgetMs: vi.fn(real.cleanBudgetMs) };
});

useSandboxes([{ tickets: ['A-1', 'A-2'] }]);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** Moves the ticket file and its folder to accord/archive/ in one commit (the move `accord archive` makes), in the clone `dir`, without pushing. */
function archive(dir: string, id: string): void {
  mkdirSync(`${dir}/accord/archive`, { recursive: true });
  gitRun(dir, 'mv', `accord/tickets/${id}.md`, `accord/archive/${id}.md`);
  if (existsSync(`${dir}/accord/tickets/${id}`)) gitRun(dir, 'mv', `accord/tickets/${id}`, `accord/archive/${id}`);
  commitMsg(dir, `archive ${id}`);
}

/** Archives `ids` on the remote main from a teammate's clone; `c` does not fetch. */
function archiveOnRemote(c: Clone, ...ids: string[]): void {
  const o = c.otherClone();
  for (const id of ids) archive(o, id);
  gitRun(o, 'push', '-q', 'origin', 'main');
}

/** A clone whose main holds the archived A-1 (moved out of accord/tickets/) and the live A-2; the claim branches t/A-1 and t/Z-9 are cut from it and exist locally and on origin. */
function withArchivedClaim(): Clone {
  const c = copy({ tickets: ['A-1', 'A-2'] });
  // the archive move comes first, so no claim branch holds the ticket file at its tip: only the archive tells the branch's ticket exists
  archive(c.root, 'A-1');
  c.git('push', '-q', 'origin', 'main');
  for (const id of ['A-1', 'Z-9']) {
    c.git('switch', '-q', '-c', `t/${id}`, 'main');
    writeFiles(c.root, { [`${id}.txt`]: id + '\n' });
    c.git('add', '-A');
    c.git('commit', '-q', '-m', id);
    c.git('push', '-q', '-u', 'origin', `t/${id}`);
    c.git('switch', '-q', 'main');
  }
  return c;
}

const orphans = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('gap: branch-orphan:'));

it('risk:regression accord audit names no branch-orphan for the claim branch of an archived ticket, local or on origin, and still names one for an id in neither folder', async () => {
  const c = withArchivedClaim();
  const r = await run(['audit'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const found = orphans(r.out);
  expect(found.filter((l) => l.includes('t/A-1')), r.out).toEqual([]);
  expect(found.filter((l) => l.includes('t/Z-9 (local) names ticket Z-9, and no accord/tickets/Z-9.md is in the checkout, on origin/main or on the branch;')), r.out).toHaveLength(1);
  expect(found.filter((l) => l.includes('t/Z-9 (origin)')), r.out).toHaveLength(1);
}, 120_000);

const RULES = '# accord rules\n';
const QUIET = 'hook_mode: quiet\n';

/** A quiet committed repository whose T-1 was archived, with a linked worktree on `branch`, made in its own temporary folder. */
function quietWithArchived(branch: string): string {
  // T-2 stays live: a checkout with no accord/tickets/ folder at all is never quiet
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2') });
  dirs.push(repo);
  const config = readFileSync(`${repo}/accord/config.yml`, 'utf8');
  writeFiles(repo, { 'accord/config.yml': (config.endsWith('\n') ? config : config + '\n') + QUIET });
  commitAll(repo);
  archive(repo, 'T-1');
  const parent = mkdtempSync(join(tmpdir(), 'accord-cli-wt-'));
  dirs.push(parent);
  const wt = join(parent, 'wt');
  gitRun(repo, 'worktree', 'add', '-q', '-b', branch, wt);
  return wt;
}

it('risk:regression a quiet repository wakes in full on the branch of an archived ticket, and stays quiet on a branch naming no ticket of either folder', async () => {
  const input = (cwd: string): string => JSON.stringify({ cwd, session_id: 's-1', source: 'startup' });
  const onTicket = quietWithArchived('t/T-1');
  const woken = await run(['hook', 'session-start'], onTicket, {}, input(onTicket));
  expect(woken.out.startsWith(RULES), woken.out).toBe(true);
  const elsewhere = quietWithArchived('t/Z-9');
  const quiet = await run(['hook', 'session-start'], elsewhere, {}, input(elsewhere));
  expect(quiet.out.startsWith(RULES), quiet.out).toBe(false);
}, 120_000);

it('risk:regression worktree open of an archived id with no claim branch exits 2 with the archived message, and an id in neither folder keeps today\'s message', async () => {
  const c = copy({ tickets: ['A-1', 'A-2'] });
  archive(c.root, 'A-1');
  c.git('push', '-q', 'origin', 'main');
  const archived = await run(['worktree', 'open', 'A-1'], c.root);
  expect(archived.code, archived.out + archived.err).toBe(2);
  expect(archived.err).toContain('A-1 is archived (accord/archive/A-1.md): finished work is not opened in a worktree - nothing was created');
  const again = await run(['worktree', 'open', 'A-1', '--continue'], c.root);
  expect(again.code, again.out + again.err).toBe(2);
  expect(again.err).toContain('A-1 is archived (accord/archive/A-1.md): finished work is not opened in a worktree - nothing was created');
  expect(existsSync(c.sibling('A-1'))).toBe(false);
  const unknown = await run(['worktree', 'open', 'NOPE-1'], c.root);
  expect(unknown.code, unknown.out + unknown.err).toBe(2);
  expect(unknown.err).toContain('no ticket NOPE-1 in accord/tickets - nothing was created');
}, 120_000);

it('risk:data-loss worktree clean treats a ticket archived on the default ref as done, and keeps a branch with commits after its verified commit', async () => {
  const c = copy({ tickets: ['A-1', 'A-2'] });
  ticketWorktree(c, 'A-1');
  ticketWorktree(c, 'A-2');
  const t = doneOnRemote(c, ['A-1', 'A-2']);
  archiveOnRemote(c, 'A-1', 'A-2');
  // A-2's branch has a commit of its own that its verified commit lacks
  writeFiles(c.sibling('A-2'), { 'later.txt': 'later\n' });
  commitMsg(c.sibling('A-2'), 'later work');
  vi.mocked(proc.processTable).mockReturnValue([{ pid: process.pid, ppid: 1, start: 'self' }]);
  const sha1 = c.git('rev-parse', 't/A-1').trim();
  const r = await run(['worktree', 'clean'], c.root, {});
  expect(r.code, r.out + r.err).toBe(0);
  const out = lines(r.out);
  expect(out).toContain(withAction(`removed ${c.sibling('A-1')}`));
  expect(out).toContain(withAction(`deleted t/A-1 (was ${sha1})`));
  expect(out).toContain(withAction(`deleted origin/t/A-1 (was ${t['A-1']})`));
  expect(has(c.root, 'refs/heads/t/A-1')).toBe(false);
  expect(existsSync(c.sibling('A-1'))).toBe(false);
  expect(out.filter((l) => l.includes('kept t/A-2: it has commits after its verified commit')), r.out).toHaveLength(1);
  expect(has(c.root, 'refs/heads/t/A-2')).toBe(true);
  expect(existsSync(`${c.sibling('A-2')}/later.txt`)).toBe(true);
}, 120_000);

// the highest number of the prefix belongs to an archived ticket: one moved from accord/tickets/, one written into the archive and never in accord/tickets/ in any commit
for (const how of ['moved from accord/tickets/', 'written into accord/archive/ only']) {
  it(`risk:regression accord new ticket never gives a new ticket the id of an archived one (${how})`, async () => {
    const repo = makeRepo();
    dirs.push(repo);
    const config = readFileSync(`${repo}/accord/config.yml`, 'utf8');
    const moved = how.startsWith('moved');
    writeFiles(repo, {
      'accord/config.yml': (config.endsWith('\n') ? config : config + '\n') + 'people:\n  "an@example.com": AN\n',
      'accord/tickets/ST-AN-1.md': laneTicket('ST-AN-1'),
      ...(moved ? { 'accord/tickets/ST-AN-5.md': laneTicket('ST-AN-5') } : { 'accord/archive/ST-AN-5.md': laneTicket('ST-AN-5') }),
    });
    commitAll(repo);
    if (moved) archive(repo, 'ST-AN-5');
    gitRun(repo, 'remote', 'add', 'origin', 'https://unreachable.invalid/accord.git');
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    const made = await run(['new', 'ticket', '--type', 'story'], repo);
    expect(made.code, made.out + made.err).toBe(0);
    expect(made.out).toBe('accord/tickets/ST-AN-6.md\n');
  }, 120_000);
}
