// Phase 08.9.2 review WR-03: `accord off` and `accord on` write through a temp file and a rename. When the rename fails (on Windows, a file another process holds open) no `.tmp` file may be
// left behind, nothing may throw a raw stack, and `on` keeps the marker so the person can run it again.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

const failing = { rename: false, remove: false, gone: false };

vi.mock('node:fs', async (orig) => {
  const actual = await orig<typeof import('node:fs')>();
  const renameSync = (...args: Parameters<typeof actual.renameSync>): void => {
    if (failing.rename) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    actual.renameSync(...args);
  };
  // only the marker: the temp files and the sandbox folders are removed by the same function
  const rmSync = (...args: Parameters<typeof actual.rmSync>): void => {
    const marker = String(args[0]).endsWith('accord-off');
    if (marker && failing.remove) throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' });
    // another process takes the marker between the read and this removal
    if (marker && failing.gone) actual.rmSync(args[0], { force: true });
    actual.rmSync(...args);
  };
  return { ...actual, renameSync, rmSync, default: { ...actual, renameSync, rmSync } };
});

const dirs: string[] = [];
afterEach(() => {
  failing.rename = false;
  failing.remove = false;
  failing.gone = false;
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const strays = (folder: string): string[] => (existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith('.tmp')) : []);

it('risk:resource a failed rename leaves no temp file and one stderr line, in off and in on (review WR-03)', async () => {
  const repo = makeLaneRepo();
  dirs.push(repo);
  const git = join(repo, '.git');

  // off: no marker is made, no temp file stays
  failing.rename = true;
  const off = await run(['off'], repo);
  failing.rename = false;
  expect(off.code).toBe(2);
  expect(off.err.trim().split('\n')).toHaveLength(1);
  expect(off.err).toContain('cannot write the marker');
  expect(existsSync(join(git, 'accord-off'))).toBe(false);
  expect(strays(git)).toEqual([]);

  // on over a 0.20.x marker: the restore cannot be written, the marker stays so a second `on` can finish, and the settings file keeps its bytes
  const marker = JSON.stringify({ since: 'x', panel: { prior: 'absent', createdMap: true } }, null, 2) + '\n';
  const settings = JSON.stringify({ enabledPlugins: { 'accord-panel@accord': false } }, null, 2) + '\n';
  writeFiles(repo, { '.git/accord-off': marker, '.claude/settings.local.json': settings });
  failing.rename = true;
  const on = await run(['on'], repo);
  failing.rename = false;
  expect(on.code).toBe(2);
  expect(on.err.trim().split('\n')).toHaveLength(1);
  expect(on.err).toContain('the marker is left in place');
  expect(readFileSync(join(git, 'accord-off'), 'utf8')).toBe(marker);
  expect(readFileSync(join(repo, '.claude', 'settings.local.json'), 'utf8')).toBe(settings);
  expect(strays(join(repo, '.claude'))).toEqual([]);

  // and the retry works once the file is free
  const again = await run(['on'], repo);
  expect(again.code).toBe(0);
  expect(existsSync(join(git, 'accord-off'))).toBe(false);
  expect(readFileSync(join(repo, '.claude', 'settings.local.json'), 'utf8')).toBe('{}\n');
});

it('risk:resource a marker that cannot be removed leaves accord off, says so in one line, and a second on finishes', async () => {
  const repo = makeLaneRepo();
  dirs.push(repo);
  const file = join(repo, '.git', 'accord-off');
  expect((await run(['off'], repo)).code).toBe(0);
  const bytes = readFileSync(file, 'utf8');

  failing.remove = true;
  const on = await run(['on'], repo);
  failing.remove = false;
  expect(on.code).toBe(2);
  expect(on.out).toBe('');
  expect(on.err.trim().split('\n')).toHaveLength(1);
  expect(on.err).toContain('cannot remove the marker');
  expect(on.err).toContain('.git/accord-off: EPERM');
  expect(on.err).toContain('still off');
  expect(readFileSync(file, 'utf8')).toBe(bytes);

  const again = await run(['on'], repo);
  expect(again.code).toBe(0);
  expect(again.err).toBe('');
  expect(again.out).toBe('accord is on again for you in this clone\n');
  expect(existsSync(file)).toBe(false);
});

it('risk:concurrency a marker another process removed after on read it counts as removed', async () => {
  const repo = makeLaneRepo();
  dirs.push(repo);
  const file = join(repo, '.git', 'accord-off');
  expect((await run(['off'], repo)).code).toBe(0);

  failing.gone = true;
  const on = await run(['on'], repo);
  failing.gone = false;
  expect(on.code).toBe(0);
  expect(on.err).toBe('');
  expect(on.out).toBe('accord is on again for you in this clone\n');
  expect(existsSync(file)).toBe(false);
});
