// A session should open with what a person must know. What accord handles by itself goes to a log on this machine, what failed is said
// every time, and what waits for a person is said once per state. A typed clean prints every line.
import { existsSync, readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { claimWorktree, copy, doneOnRemote, has, lines, sha, useSandboxes, withAction } from './helpers/worktree.js';
import { gone, startInput } from './helpers/done.js';
import { run } from './helpers/repo.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs) };
});

useSandboxes([{}]);

const logFile = (c: Clone) => `${c.root}/.git/accord/clean.log`;
const toldFile = (c: Clone) => `${c.root}/.git/accord/told.json`;
const logged = (c: Clone): string[] => (existsSync(logFile(c)) ? lines(readFileSync(logFile(c), 'utf8')) : []);

/** A session start in the clone's main checkout; returns what it printed. */
const start = async (c: Clone): Promise<string> => {
  const r = await run(['hook', 'session-start'], c.root, {}, startInput(c));
  expect(r.code).toBe(0);
  expect(r.out.startsWith('# accord rules\n')).toBe(true);
  return r.out;
};

/** The finished ticket ST-9: its worktree is clean, and it is done on origin. */
function finished(): { c: Clone; tip: string } {
  const c = copy();
  claimWorktree(c, 'ST-9');
  const tip = doneOnRemote(c, ['ST-9'], { local: true })['ST-9'];
  return { c, tip };
}

const removals = (c: Clone, tip: string) => [withAction(`removed ${c.sibling('ST-9')}`), withAction(`deleted t/ST-9 (was ${tip})`), withAction(`deleted origin/t/ST-9 (was ${tip})`)];

it('risk:regression a session start says nothing about a finished ticket it cleaned away, and the log holds one line per removal in order', async () => {
  const { c, tip } = finished();
  const out = await start(c);
  for (const word of ['removed', 'deleted', 'pruned', 'tell the owner']) expect(out).not.toContain(word);
  expect(out).toMatch(/accord: \d+ in progress, \d+ ready to pick up · type \/accord\n/);
  expect(gone(c.sibling('ST-9'))).toBe(true);
  expect(has(c.root, 'refs/heads/t/ST-9')).toBe(false);
  expect(has(c.remote, 'refs/heads/t/ST-9')).toBe(false);
  const entries = logged(c).map((l) => l.split('\t'));
  expect(entries.map((e) => e[1])).toEqual(removals(c, tip));
  for (const [at] of entries) expect(at).toBe(new Date(at).toISOString());
}, 120_000);

it('risk:regression a typed clean prints every removal as before and creates no log', async () => {
  const { c, tip } = finished();
  expect(sha(c, 'refs/heads/t/ST-9')).toBe(tip);
  const r = await run(['worktree', 'clean'], c.root);
  expect(r.code).toBe(0);
  const out = lines(r.out);
  for (const line of removals(c, tip)) expect(out).toContain(line);
  expect(existsSync(logFile(c))).toBe(false);
  expect(existsSync(toldFile(c))).toBe(false);
}, 120_000);

it('risk:resource a session start with nothing to clean creates no log and no state file', async () => {
  const c = copy();
  const out = await start(c);
  expect(out).not.toContain('tell the owner');
  expect(existsSync(logFile(c))).toBe(false);
  expect(existsSync(toldFile(c))).toBe(false);
}, 120_000);
