// A queued draft follows the team's `branch:` template when it names new claims, and the readers tell it from a claim by the subject of its tip commit.
// Real git in tmp sandboxes with a bare origin; nothing here reaches the real origin.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

/** The date a queued draft's default branch name ends with, read from the queue's own output. */
const dayOf = (out: string): string => /^branch: backlog\/q-\d+-(\d{4}-\d{2}-\d{2})$/m.exec(out)?.[1] ?? '';

it("risk:security a teammate's claim branch of a new ticket stays a claim and is no draft, and the queued draft never reads as a claim, before and after its pull request merges (D-20)", async () => {
  const c = copy();
  adopt(c, TYPED);
  const drafted = await queue(c, 'Q-1', 'Fix login');
  expect(drafted.code, drafted.err).toBe(0);
  const claim = await run(['new', 'ticket', 'Q-2', '--lane', 'M', '--worktree', '--change', 'chore', '--title', 'Fix login', '--no-dup-check'], c.root);
  expect(claim.code, claim.err).toBe(0);
  const sib = c.sibling('Q-2');
  expect(has(c.remote, 'refs/heads/chore/Q-2-fix-login')).toBe(true);
  // the tip of the claim branch is a work commit, not the claim commit
  writeFiles(sib, { 'work.txt': 'work\n' });
  commitMsg(sib, 'work on Q-2');
  gitRun(sib, 'push', '-q', 'origin', 'chore/Q-2-fix-login');

  const before = view(c);
  expect(Object.keys(before.queued ?? {})).toEqual(['Q-1']);
  expect(before.claims?.['Q-2']).toBe('fixture@example.invalid');
  expect(Object.keys(before.claims ?? {})).not.toContain('Q-1');

  // the draft's pull request merges into main, and the draft branch stays on origin
  const mate = c.otherClone();
  gitRun(mate, 'fetch', '-q', 'origin');
  gitRun(mate, 'merge', '-q', '--no-ff', '-m', 'merge the queued draft', 'origin/chore/Q-1-fix-login');
  gitRun(mate, 'push', '-q', 'origin', 'main');
  c.git('fetch', '-q', 'origin');
  c.git('merge', '-q', '--ff-only', 'origin/main');
  const after = view(c);
  expect(after.queued).toBeUndefined();
  expect(after.tickets['Q-1']).toBeDefined();
  expect(Object.keys(after.claims ?? {})).not.toContain('Q-1');
  expect(after.claims?.['Q-2']).toBe('fixture@example.invalid');
}, 240_000);

it('risk:regression a second commit pushed to a template-named draft leaves it queued and unclaimed, in both scans and in the status view', async () => {
  const c = copy();
  adopt(c, TYPED);
  const queued = await queue(c, 'Q-1', 'Fix login');
  expect(queued.code, queued.err).toBe(0);
  // a reviewer's change request on the draft's pull request is answered with a normal commit on top of the queue commit
  const mate = c.otherClone();
  gitRun(mate, 'fetch', '-q', 'origin');
  gitRun(mate, 'switch', '-q', '-c', 'chore/Q-1-fix-login', 'origin/chore/Q-1-fix-login');
  writeFiles(mate, { 'accord/tickets/Q-1.md': readFileSync(join(mate, 'accord/tickets/Q-1.md'), 'utf8') + '\nA line added on review.\n' });
  commitMsg(mate, 'fix a typo in the intent');
  gitRun(mate, 'push', '-q', 'origin', 'chore/Q-1-fix-login');
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', 'refs/heads/chore/Q-1-fix-login').trim()).toBe('fix a typo in the intent');

  const snap = view(c);
  expect(snap.queued).toEqual({ 'Q-1': { branch: 'chore/Q-1-fix-login' } });
  expect(snap.tickets['Q-1']?.frontmatter?.status).toBe('draft');
  expect(Object.keys(snap.claims ?? {})).not.toContain('Q-1');
  const ref = gitDefaultRef(c.root) as string;
  const known = (id: string): boolean => Object.hasOwn(loadSnapshot(loadFromFs(c.root)).tickets, id);
  const side = { templates: snap.branchTemplates ?? ['t/{id}'], config: snap.config };
  const oracle = gitQueued(c.root, ref, known, side);
  expect(Object.keys(oracle)).toEqual(['Q-1']);
  expect(gitQueuedBatched(c.root, ref, known, side)).toEqual(oracle);
  expect(oracle['Q-1'].text).toContain('A line added on review.');
}, 240_000);

it('risk:regression with no chore in branch_types the draft keeps backlog/<id>-<date> and one printable warning line says why (D-18)', async () => {
  const c = copy();
  adopt(c, TYPED + 'branch_types: [feat, fix]\n');
  const r = await queue(c, 'Q-3', 'Fix login');
  expect(r.code, r.err).toBe(0);
  const branch = 'backlog/q-3-' + dayOf(r.out);
  expect(lines(r.out)).toContain('branch: ' + branch);
  expect(lines(r.out)).toContain('id: Q-3');
  expect(has(c.remote, 'refs/heads/' + branch)).toBe(true);
  const warned = lines(r.err).filter((l) => l.startsWith('warning:'));
  expect(warned).toHaveLength(1);
  expect(warned[0]).toContain('branch_types');
  expect(warned[0]).toContain('chore');
  expect(warned[0]).toMatch(/^[\x20-\x7e]*$/);
}, 180_000);

it('risk:regression with no branch: or with the built-in t/{id} the draft keeps backlog/<id>-<date> and no warning is printed (D-19)', async () => {
  const none = copy();
  const first = await queue(none, 'Q-4', 'Fix login');
  expect(first.code, first.err).toBe(0);
  expect(lines(first.out)).toContain('branch: backlog/q-4-' + dayOf(first.out));
  expect(lines(first.out)).toContain('id: Q-4');
  expect(first.err).not.toContain('warning:');
  expect(Object.keys(view(none).queued ?? {})).toEqual(['Q-4']);

  const builtIn = copy();
  adopt(builtIn, 'branch: "t/{id}"\n');
  const second = await queue(builtIn, 'Q-5', 'Fix login');
  expect(second.code, second.err).toBe(0);
  expect(lines(second.out)).toContain('branch: backlog/q-5-' + dayOf(second.out));
  expect(second.err).not.toContain('warning:');
}, 240_000);

it('risk:regression under {type}/{id}-{slug} the conventions draft keeps its branch conventions/<date> (D-18)', async () => {
  const c = copy();
  adopt(c, TYPED);
  const dir = mkdtempSync(join(tmpdir(), 'accord-accepted-'));
  try {
    const file = join(dir, 'lines.md');
    writeFileSync(file, '- Use named exports — enforced by: import/no-default-export\n');
    const r = await run(['conventions', 'write', file], c.root);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toMatch(/^branch: conventions\/\d{4}-\d{2}-\d{2}$/m);
    expect(r.out).not.toContain('chore/');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);
