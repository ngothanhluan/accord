// The product writers never write through a link: a symlinked accord/product folder, or a symlinked file in it, makes `accord rules write` refuse, in a ticket and on a new branch, and nothing lands where the
// link points. The tests make real links; where the platform cannot (Windows without the privilege or developer mode) they are skipped, and the skip is the only thing that says so.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, gitRun, run, writeFiles } from './helpers/repo.js';
import { makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

const RULES = 'accord/product/business-rules.md';
const PEOPLE = 'people:\n  fixture@example.invalid: AB\n';
const APPROVED = laneTicket('ST-9', { frontmatter: ['approved_hash: "fnv1a64:0123456789abcdef"'] });

const dirs: string[] = [];
const clones: Clone[] = [];
afterEach(() => {
  while (clones.length > 0) clones.pop()?.cleanupAll();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const folder = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
};

/** Whether this machine can create a directory symlink at all. */
function canLink(): boolean {
  const dir = mkdtempSync(join(tmpdir(), 'accord-probe-'));
  try {
    mkdirSync(join(dir, 'target'));
    symlinkSync(join(dir, 'target'), join(dir, 'link'), 'junction');
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const LINKS = canLink();

function actions(text: string): string {
  const file = join(folder('accord-actions-'), 'actions.txt');
  writeFileSync(file, text);
  return file;
}

function clone(files: Record<string, string>): Clone {
  const c = makeClone();
  clones.push(c);
  writeFiles(c.root, { 'accord/config.yml': CONFIG + PEOPLE, ...files });
  c.git('add', '-A');
  c.git('commit', '-q', '--allow-empty', '-m', 'product');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

it.skipIf(!LINKS)('risk:security rules write --ticket refuses a symlinked accord/product folder and a dangling symlinked file, and writes nothing where the link points (WR-04)', async () => {
  const c = clone({ 'accord/tickets/ST-9.md': APPROVED, 'accord/product/.keep': '' });
  const outside = folder('accord-outside-');
  // the folder is a link to somewhere else
  rmSync(join(c.root, 'accord/product'), { recursive: true, force: true });
  symlinkSync(outside, join(c.root, 'accord/product'), 'junction');
  const viaFolder = await run(['rules', 'write', actions('add: money: Amounts are rounded half away from zero\n'), '--ticket', 'ST-9'], c.root);
  expect(viaFolder.code, viaFolder.out + viaFolder.err).toBe(2);
  expect(viaFolder.err).toContain('nothing was written');
  expect(readdirSync(outside)).toEqual([]);
  // the file is a link whose target does not exist: existsSync says no, and the write would create the target
  rmSync(join(c.root, 'accord/product'), { force: true, recursive: true });
  mkdirSync(join(c.root, 'accord/product'), { recursive: true });
  const target = join(outside, 'notes.md');
  try {
    symlinkSync(target, join(c.root, RULES), 'file');
  } catch {
    return; // a folder junction can be made here and a file symlink cannot: the folder case above is what this machine can prove
  }
  const viaFile = await run(['rules', 'write', actions('add: money: Amounts are rounded half away from zero\n'), '--ticket', 'ST-9'], c.root);
  expect(viaFile.code, viaFile.out + viaFile.err).toBe(2);
  expect(existsSync(target)).toBe(false);
  expect(readdirSync(outside)).toEqual([]);
});

it.skipIf(!LINKS)('risk:security rules write on a new branch refuses a default branch whose accord/product is a link, pushes nothing and writes nothing where the link points (WR-04)', async (t) => {
  const outside = folder('accord-outside-');
  const c = clone({});
  rmSync(join(c.root, 'accord/product'), { recursive: true, force: true });
  symlinkSync(outside, join(c.root, 'accord/product'), 'junction');
  c.git('add', '-A');
  // a platform that cannot record the link in git (core.symlinks off) is the other skip
  if (!/^120000 /m.test(c.git('ls-files', '-s', '--', 'accord/product'))) t.skip();
  c.git('commit', '-q', '-m', 'product is a link');
  c.git('push', '-q', 'origin', 'main');
  const r = await run(['rules', 'write', actions('add: money: Amounts are rounded half away from zero\n')], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('nothing was written');
  expect(gitRun(c.remote, 'branch', '--list', 'rules/*').trim()).toBe('');
  expect(readdirSync(outside)).toEqual([]);
  expect(existsSync(join(outside, 'business-rules.md'))).toBe(false);
  expect(readFileSync(join(c.root, 'accord/config.yml'), 'utf8')).toContain('fixture@example.invalid');
});
