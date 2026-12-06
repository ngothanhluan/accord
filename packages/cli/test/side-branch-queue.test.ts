// A queued draft follows the team's `branch:` template when it names new claims, and the readers tell it from a claim by the subject of its tip commit.
// Real git in tmp sandboxes with a bare origin; nothing here reaches the real origin.
import { expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { CONFIG } from '../../../test/helpers/lane.js';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { copy, has, useSandboxes } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { gitDefaultRef, gitQueued, gitQueuedBatched, loadFromFs, withQueued } from '../src/load/fs.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs) };
});

useSandboxes([{}]);

const TYPED = 'branch: "{type}/{id}-{slug}"\n';
const lines = (s: string): string[] => s.split('\n').filter((l) => l !== '');

/** The default branch of the clone holds `extra` after the shared config, here and on origin. */
function adopt(c: Clone, extra: string): void {
  writeFiles(c.root, { 'accord/config.yml': CONFIG + extra });
  commitMsg(c.root, 'adopt the branch template');
  c.git('push', '-q', 'origin', 'main');
}

const queue = (c: Clone, id: string, title: string) => run(['new', 'ticket', id, '--queue', '--lane', 'M', '--title', title, '--no-dup-check'], c.root);

/** The snapshot of the clone's main checkout with the drafts the queue holds, read after a fetch. */
function view(c: Clone) {
  c.git('fetch', '-q', 'origin');
  return withQueued(c.root, loadSnapshot(loadFromFs(c.root)));
}

it('risk:regression a queued draft under {type}/{id}-{slug} is pushed as chore/<id>-<slug>, prints its id and is listed as a draft (D-18, D-20, R46)', async () => {
  const c = copy();
  adopt(c, TYPED);
  const r = await queue(c, 'Q-1', 'Fix login');
  expect(r.code, r.err).toBe(0);
  const out = lines(r.out);
  const at = out.indexOf('branch: chore/Q-1-fix-login');
  expect(at, r.out).toBeGreaterThanOrEqual(0);
  expect(out[at + 1]).toBe('id: Q-1');
  expect(r.err).not.toContain('warning:');
  expect(has(c.remote, 'refs/heads/chore/Q-1-fix-login')).toBe(true);
  expect(gitRun(c.remote, 'for-each-ref', '--format=%(refname)', 'refs/heads/backlog')).toBe('');
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', 'refs/heads/chore/Q-1-fix-login').trim()).toBe('backlog: queue Q-1');

  const snap = view(c);
  expect(snap.queued).toEqual({ 'Q-1': { branch: 'chore/Q-1-fix-login' } });
  expect(snap.tickets['Q-1']?.frontmatter?.status).toBe('draft');
}, 180_000);

it('risk:regression gitQueued and gitQueuedBatched give the same entries in the same order for template-named drafts (D-18)', async () => {
  const c = copy();
  adopt(c, TYPED);
  for (const [id, title] of [
    ['Q-1', 'Fix login'],
    ['Q-2', 'Export the report'],
  ]) {
    const r = await queue(c, id, title);
    expect(r.code, r.err).toBe(0);
  }
  const snap = view(c);
  const ref = gitDefaultRef(c.root) as string;
  const known = (id: string): boolean => Object.hasOwn(loadSnapshot(loadFromFs(c.root)).tickets, id);
  const side = { templates: snap.branchTemplates ?? ['t/{id}'], config: snap.config };
  const oracle = gitQueued(c.root, ref, known, side);
  const batched = gitQueuedBatched(c.root, ref, known, side);
  expect(Object.keys(oracle)).toEqual(['Q-1', 'Q-2']);
  expect(Object.keys(batched)).toEqual(Object.keys(oracle));
  expect(batched).toEqual(oracle);
  expect(oracle['Q-2'].branch).toBe('chore/Q-2-export-the-report');
  // without the templates the same refs are not looked at, as before
  expect(gitQueued(c.root, ref, known)).toEqual({});
  expect(gitQueuedBatched(c.root, ref, known)).toEqual({});
}, 180_000);
