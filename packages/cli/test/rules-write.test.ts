// Phase 14 plan 03: `accord rules write <file> [--ticket <id>]` puts accepted product-rule actions either on a new rules/<date>-<initials> branch cut from origin's default branch
// (a ticketless id, a temporary worktree, the checkout untouched) or, with --ticket, into the checkout's own business-rules.md with ids of that ticket and no commit.
// Real git in tmp sandboxes with a bare origin; nothing here reaches the real origin.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, gitRun, run, writeFiles } from './helpers/repo.js';
import { makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

const clones: Clone[] = [];
const dirs: string[] = [];
afterEach(() => {
  while (clones.length > 0) clones.pop()?.cleanupAll();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const stamp = (): string => new Date().toISOString().slice(0, 10).replaceAll('-', '');
const tempFolders = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('accord-product-')).sort();
const RULES = 'accord/product/business-rules.md';
const PEOPLE = 'people:\n  fixture@example.invalid: AB\n';
const BRANCH = /^branch: (rules\/(\d{8})-AB)$/m;

/** A clone whose default branch holds `files`, with the bare origin that holds them too. */
function clone(files: Record<string, string> = {}, config: string = CONFIG + PEOPLE): Clone {
  const c = makeClone();
  clones.push(c);
  writeFiles(c.root, { 'accord/config.yml': config, ...files });
  c.git('add', '-A');
  c.git('commit', '-q', '--allow-empty', '-m', 'product');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

/** The action lines as the skill writes them: a file outside the repository. */
function actions(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'accord-actions-'));
  dirs.push(dir);
  const file = join(dir, 'actions.txt');
  writeFileSync(file, text);
  return file;
}

const BODY = 'billing: Amounts are rounded half away from zero';

it('risk:data-loss a ticketless rule reaches origin on its own branch with a ticketless id and the checkout is unchanged (D-06 D-17)', async () => {
  const c = clone();
  const before = [c.git('rev-parse', 'HEAD'), c.git('status', '--porcelain', '--untracked-files=all'), readFileSync(join(c.root, 'accord/config.yml'), 'utf8')];
  const folders = tempFolders();

  const r = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const m = BRANCH.exec(r.out);
  expect(m, r.out).not.toBeNull();
  const [, branch, date] = m as RegExpExecArray;
  expect([stamp(), new Date().toISOString().slice(0, 10).replaceAll('-', '')]).toContain(date);
  expect(gitRun(c.remote, 'branch', '--list', 'rules/*').trim()).toBe(branch);

  // one commit over main, whose file holds one live line with the ticketless id
  expect(gitRun(c.remote, 'rev-list', '--count', `main..${branch}`).trim()).toBe('1');
  const file = gitRun(c.remote, 'show', `${branch}:${RULES}`);
  expect(file.split('\n').filter((l) => l.startsWith('- ') && !l.startsWith('- Sample'))).toEqual([`- ${date}-AB.r1 ${BODY}`]);
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', branch).trim()).toBe(RULES);

  // the checkout is untouched, and no throwaway folder or branch is left
  expect([c.git('rev-parse', 'HEAD'), c.git('status', '--porcelain', '--untracked-files=all'), readFileSync(join(c.root, 'accord/config.yml'), 'utf8')]).toEqual(before);
  expect(c.git('branch', '--list', 'rules/*').trim()).toBe('');
  expect(c.git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree '))).toHaveLength(1);
  expect(tempFolders()).toEqual(folders);
});

it('risk:data-loss a second ticketless run by one person on one day is refused and pushes nothing (D-17)', async () => {
  const c = clone();
  const first = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(first.code, first.out + first.err).toBe(0);
  const branch = BRANCH.exec(first.out)?.[1] as string;
  const tip = gitRun(c.remote, 'rev-parse', branch).trim();
  const again = await run(['rules', 'write', actions('add: billing: Another rule is written the same day\n')], c.root);
  expect(again.code, again.out + again.err).toBe(2);
  expect(again.err).toContain(`${branch} already exists on origin`);
  expect(gitRun(c.remote, 'rev-parse', branch).trim()).toBe(tip);
});

it('risk:security a git user with no people entry is refused naming the fix and nothing is pushed (D-17)', async () => {
  const c = clone({}, CONFIG);
  const r = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('people');
  expect(r.err).toContain('fixture@example.invalid');
  expect(gitRun(c.remote, 'branch', '--list', 'rules/*').trim()).toBe('');
});

it('risk:regression the commit of a separate-PR write carries the product subject and commits.subjects.product changes it (D-06)', async () => {
  const c = clone();
  const r = await run(['rules', 'write', actions(`add: ${BODY}\n`)], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const branch = BRANCH.exec(r.out)?.[1] as string;
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', branch).trim()).toBe(`product: ${branch}`);
  expect(r.out).toContain(`title: product: ${branch}`);

  const other = clone({}, CONFIG + PEOPLE + 'commits:\n  subjects:\n    product: "docs(accord): product {id}"\n');
  const t = await run(['rules', 'write', actions(`add: ${BODY}\n`)], other.root);
  expect(t.code, t.out + t.err).toBe(0);
  const named = BRANCH.exec(t.out)?.[1] as string;
  expect(gitRun(other.remote, 'log', '-1', '--format=%s', named).trim()).toBe(`docs(accord): product ${named}`);
});
