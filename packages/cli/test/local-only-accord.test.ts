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

it('risk:regression accord gate plan refuses a repository whose .git/info/exclude hides accord/, naming that file (D-14)', async () => {
  const repo = sandbox();
  writeFiles(repo, { '.git/info/exclude': '/accord\n' });
  const r = await run(['gate', 'plan', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('.git/info/exclude');
  expect(r.err).toContain('stage tracking');
  expect(r.err).toContain('accord gate plan');
});

it('risk:regression accord gate plan refuses a .gitignore rule on accord/ and names it (D-14)', async () => {
  const repo = sandbox({ '.gitignore': 'accord/\n' });
  const r = await run(['gate', 'plan', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('.gitignore:1: accord/');
});

it('risk:regression a negation that re-includes plan.md lets gate plan run while task-done still refuses on the ledger (R9)', async () => {
  const repo = sandbox({ '.gitignore': 'accord/tickets/T-1/*\n!accord/tickets/T-1/plan.md\n' });
  const plan = await run(['gate', 'plan', 'T-1'], repo);
  expect(plan.err + plan.out).not.toContain('is ignored by git');
  const done = await run(['task-done', 'T-1', '1'], repo);
  expect(done.code, done.out + done.err).toBe(2);
  expect(done.err).toContain('.gitignore:1: accord/tickets/T-1/*');
  expect(done.err).toContain('accord task-done');
});

it('risk:regression a rule on another folder refuses neither command (D-14)', async () => {
  const repo = sandbox({ '.gitignore': 'dist/\n' });
  for (const argv of [['gate', 'plan', 'T-1'], ['task-done', 'T-1', '1']]) {
    const r = await run(argv, repo);
    expect(r.err + r.out, argv.join(' ')).not.toContain('is ignored by git');
  }
});

it('risk:regression gate ready and gate done never print the refusal, ignored or not: only the two recording commands refuse (D-14, R8)', async () => {
  const hidden = sandbox({ '.gitignore': 'accord/\n' });
  const open = sandbox();
  for (const repo of [hidden, open]) {
    for (const which of ['ready', 'done']) {
      const r = await run(['gate', which, 'T-1'], repo);
      expect(r.err + r.out, which).not.toContain('is ignored by git');
    }
  }
});
