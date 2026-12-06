// `accord drop`, the audit and `accord worktree clean` follow the team's `branch:` template for the side branches (a queued draft, a dropped ticket).
// Real git in tmp sandboxes with a bare origin; nothing here reaches the real origin.
import { chmodSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { CONFIG } from '../../../test/helpers/lane.js';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { copy, has, useSandboxes } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';
import { loadFromFs, withQueued } from '../src/load/fs.js';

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

/** The snapshot of the clone's main checkout with the drafts the queue holds, read after a fetch. */
function view(c: Clone) {
  c.git('fetch', '-q', 'origin');
  return withQueued(c.root, loadSnapshot(loadFromFs(c.root)));
}

const heads = (c: Clone): string[] => lines(gitRun(c.remote, 'for-each-ref', '--format=%(refname)', 'refs/heads')).filter((r) => r !== 'refs/heads/main');

it('risk:regression accord drop under {type}/{id}-{slug} pushes chore/<id>-drop and the dropper claims nothing (D-18)', async () => {
  const c = copy();
  adopt(c, TYPED);
  const r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe('branch: chore/ST-9-drop\nbase: main\ntitle: drop: ST-9\n');
  expect(heads(c)).toEqual(['refs/heads/chore/ST-9-drop']);
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', 'refs/heads/chore/ST-9-drop').trim()).toBe('drop: ST-9');
  expect(r.err).not.toContain('warning:');
  const snap = view(c);
  expect(Object.keys(snap.claims ?? {})).not.toContain('ST-9');
}, 180_000);

it('risk:regression under {type}/{id} the drop keeps drop/<id>; with no branch: or t/{id} the output is byte for byte the old one (D-18, D-19)', async () => {
  const typed = copy();
  adopt(typed, 'branch: "{type}/{id}"\n');
  const first = await run(['drop', 'ST-9', '--reason', 'x'], typed.root);
  expect(first.code, first.err).toBe(0);
  expect(first.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  expect(heads(typed)).toEqual(['refs/heads/drop/ST-9']);

  const none = copy();
  const second = await run(['drop', 'ST-9', '--reason', 'x'], none.root);
  expect(second.code, second.err).toBe(0);
  expect(second.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  expect(second.err).toBe('');

  const builtIn = copy();
  adopt(builtIn, 'branch: "t/{id}"\n');
  const third = await run(['drop', 'ST-9', '--reason', 'x'], builtIn.root);
  expect(third.code, third.err).toBe(0);
  expect(third.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  expect(third.err).toBe('');
}, 240_000);

it('risk:regression with no chore in branch_types the drop keeps drop/<id> and one printable warning line names chore (D-18)', async () => {
  const c = copy();
  adopt(c, TYPED + 'branch_types: [feat, fix]\n');
  const r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe('branch: drop/ST-9\nbase: main\ntitle: drop: ST-9\n');
  const warned = lines(r.err).filter((l) => l.startsWith('warning:'));
  expect(warned).toHaveLength(1);
  expect(warned[0]).toContain('chore');
  expect(warned[0]).toMatch(/^[\x20-\x7e]*$/);
}, 180_000);

it('risk:regression when origin already holds the branch the drop would push, the refusal and its delete hint name that branch (D-18)', async () => {
  const c = copy();
  adopt(c, TYPED);
  let r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code, r.err).toBe(0);
  r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toContain('chore/ST-9-drop already exists on origin');
  expect(r.err).toContain('git push origin --delete chore/ST-9-drop');
  expect(r.err).not.toContain('drop/ST-9 ');
}, 180_000);

it('risk:regression a failed push names the branch the drop really uses (D-18)', async () => {
  const c = copy();
  adopt(c, TYPED);
  const hook = `${c.remote}/hooks/pre-receive`;
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
  const r = await run(['drop', 'ST-9', '--reason', 'x'], c.root);
  expect(r.code).toBe(2);
  expect(r.err).toMatch(/git push origin [0-9a-f]{40}:refs\/heads\/chore\/ST-9-drop/);
  expect(has(c.remote, 'refs/heads/chore/ST-9-drop')).toBe(false);
}, 180_000);
