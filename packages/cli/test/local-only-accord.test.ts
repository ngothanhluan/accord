// A git-ignored accord/ leaves the stage reader without the commits it reads, so the two commands that record a lane ticket's progress in git refuse it.
// Real git in tmp sandboxes; nothing here reaches a remote and `gh` is never spawned.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { cleanup, commitAll, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A lane sandbox whose records are committed first and whose ignore rules are written after, so the loader still sees the tracked files. */
function sandbox(files: Record<string, string> = {}): string {
  const repo = makeLaneRepo();
  dirs.push(repo);
  commitAll(repo);
  writeFiles(repo, files);
  if (Object.keys(files).length > 0) commitAll(repo, 'ignore rules');
  return repo;
}

const ledgerOf = (repo: string): string => join(repo, 'accord', 'tickets', 'T-1', 'ledger.md');

it('risk:regression accord task-done refuses a git-ignored accord/ with exit 2, names the rule and leaves the ledger alone (D-14)', async () => {
  const repo = sandbox({ '.gitignore': 'accord/\n' });
  const r = await run(['task-done', 'T-1', '1'], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('.gitignore:1: accord/');
  expect(r.err).toContain('stage tracking');
  expect(r.err).toContain('accord task-done');
  expect(existsSync(ledgerOf(repo))).toBe(false);
});

it('risk:regression accord task-done with no ignore rule prints no refusal (D-14)', async () => {
  const repo = sandbox();
  const r = await run(['task-done', 'T-1', '1'], repo);
  expect(r.err).not.toContain('is ignored by git');
  expect(r.out).not.toContain('is ignored by git');
});

it('risk:regression accord task-done refuses when the records were never committed and the whole accord/ is ignored (D-14)', async () => {
  const repo = makeLaneRepo({ '.gitignore': 'accord/\n' });
  dirs.push(repo);
  commitAll(repo);
  const r = await run(['task-done', 'T-1', '1'], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('.gitignore:1: accord/');
  expect(r.err).toContain('stage tracking');
  expect(existsSync(ledgerOf(repo))).toBe(false);
});
