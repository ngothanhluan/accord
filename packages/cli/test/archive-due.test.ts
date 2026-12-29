// accord audit reminds the owner when finished tickets have waited in accord/tickets/ past archive_after_days. It reads git and files, writes nothing and runs no archive.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A moment `days` whole days and one hour ago: the hour keeps `Math.floor` of the age at `days` however slowly the test runs. */
const ago = (days: number): Date => new Date(Date.now() - (days * 24 + 1) * 3600 * 1000);
const CONVENTIONS = '# Conventions\n\n<!-- One rule per line. -->\n';

/** A sandbox on branch main holding `files` beside the config, committed `age` days ago. */
function sandbox(files: Files, config: string, age: number): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  writeFiles(repo, { 'accord/config.yml': config, 'accord/product/conventions.md': CONVENTIONS, ...files });
  commitMsg(repo, 'add tickets', ago(age));
  return repo;
}

const audit = async (repo: string): Promise<{ lines: string[]; out: string; code: number }> => {
  const r = await run(['audit'], repo);
  return { lines: r.out.split('\n').filter((l) => l !== ''), out: r.out + r.err, code: r.code };
};
const dueLines = (lines: string[]): string[] => lines.filter((l) => l.startsWith('gap: archive-due:'));

it('risk:regression a done ticket whose last commit is 40 days old prints one archive-due line with its fix, and a limit of 60 prints none', async () => {
  const files: Files = {};
  done(files, 'D-1');
  const repo = sandbox(files, CONFIG, 40);
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  const due = dueLines(r.lines);
  expect(due, r.out).toHaveLength(1);
  expect(due[0]).toBe(
    "gap: archive-due: 1 finished ticket has stayed in accord/tickets/ over 30 days (archive_after_days 30): D-1 - fix: run accord archive --dry-run, then accord archive on the owner's yes",
  );

  const wide = sandbox(files, CONFIG + "archive_after_days: '60'\n", 40);
  const w = await audit(wide);
  expect(w.code, w.out).toBe(0);
  expect(dueLines(w.lines), w.out).toEqual([]);
});

it('risk:regression a done ticket touched 10 days ago, and an open ticket however old, print no archive-due line', async () => {
  const files: Files = { [P('O-1')]: laneTicket('O-1') };
  done(files, 'D-1');
  const fresh = sandbox(files, CONFIG, 10);
  const r = await audit(fresh);
  expect(r.code, r.out).toBe(0);
  expect(dueLines(r.lines), r.out).toEqual([]);

  const open: Files = { [P('O-1')]: laneTicket('O-1') };
  const old = sandbox(open, CONFIG, 200);
  const o = await audit(old);
  expect(o.code, o.out).toBe(0);
  expect(dueLines(o.lines), o.out).toEqual([]);
});

it('risk:regression the audit only reminds: the repository is unchanged and no accord/archive/ folder appears', async () => {
  const files: Files = {};
  done(files, 'D-1');
  done(files, 'D-2');
  const repo = sandbox(files, CONFIG, 90);
  const before = gitRun(repo, 'status', '--porcelain') + gitRun(repo, 'rev-parse', 'HEAD');
  const r = await audit(repo);
  expect(dueLines(r.lines), r.out).toHaveLength(1);
  expect(dueLines(r.lines)[0]).toContain('2 finished tickets have');
  expect(gitRun(repo, 'status', '--porcelain') + gitRun(repo, 'rev-parse', 'HEAD')).toBe(before);
  expect(gitRun(repo, 'ls-files', 'accord/archive')).toBe('');
});

it('risk:regression accord lint accepts archive_after_days as digits and refuses 0', async () => {
  const files: Files = {};
  done(files, 'D-1');
  const ok = sandbox(files, CONFIG + "archive_after_days: '60'\n", 5);
  const good = await run(['lint'], ok);
  expect(good.out + good.err, 'valid key').not.toContain('archive_after_days');
  expect(good.code, good.out + good.err).toBe(0);

  const bad = sandbox(files, CONFIG + "archive_after_days: '0'\n", 5);
  const refused = await run(['lint'], bad);
  expect(refused.code, refused.out + refused.err).not.toBe(0);
  // the schema message names the line and the pattern, not the key: the line is the one the key was written on
  expect(refused.out + refused.err).toMatch(/accord\/config\.yml:\d+: error schema\.pattern/);
});

/** Write `files` on the branch that is checked out and commit them `age` days ago. */
function commit(repo: string, files: Files, age: number, message = 'change'): void {
  writeFiles(repo, files);
  commitMsg(repo, message, ago(age));
}

/** The files of ticket `id` as a finished one leaves them. */
const finished = (id: string): Files => {
  const files: Files = {};
  done(files, id);
  return files;
};

const dueLine = (ids: string): string =>
  `gap: archive-due: 1 finished ticket has stayed in accord/tickets/ over 30 days (archive_after_days 30): ${ids} - fix: run accord archive --dry-run, then accord archive on the owner's yes`;
const dueFacts = (lines: string[]): string[] => lines.filter((l) => l.startsWith('fact: archive-due:'));

it('risk:regression on a branch behind main, a ticket finished and merged on main is named as due although this checkout holds it open', async () => {
  const repo = sandbox({ [P('D-1')]: laneTicket('D-1') }, CONFIG, 100);
  gitRun(repo, 'branch', 'work');
  commit(repo, finished('D-1'), 40);
  gitRun(repo, 'switch', '-q', 'work');
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  expect(dueLines(r.lines), r.out).toEqual([dueLine('D-1')]);
});

it('risk:regression a ticket finished only on the branch of the person is not named', async () => {
  const repo = sandbox({ [P('D-1')]: laneTicket('D-1') }, CONFIG, 100);
  gitRun(repo, 'switch', '-q', '-c', 'work');
  commit(repo, finished('D-1'), 40);
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  expect(dueLines(r.lines), r.out).toEqual([]);
});

it('risk:regression the age of a ticket finished on the default branch is that of its last commit there, not of an older commit this branch holds', async () => {
  const repo = sandbox({ [P('D-1')]: laneTicket('D-1') }, CONFIG, 100);
  gitRun(repo, 'branch', 'work');
  commit(repo, finished('D-2'), 40);
  commit(repo, finished('D-1'), 10);
  gitRun(repo, 'switch', '-q', 'work');
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  // D-2 is only on main and 40 days old there; D-1 was finished there 10 days ago, although this branch last touched it 100 days ago
  expect(dueLines(r.lines), r.out).toEqual([dueLine('D-2')]);
});

it('risk:regression a finished ticket that no commit of the default branch dates is counted in a not checked line', async () => {
  const repo = sandbox({}, CONFIG, 100);
  gitRun(repo, 'switch', '-q', '-c', 'side');
  commit(repo, { 'side.txt': 'x\n' }, 50);
  gitRun(repo, 'switch', '-q', 'main');
  // the ticket's files are added by the merge commit itself, which the log of the default branch lists no name for
  gitRun(repo, '-c', 'user.email=a@x.io', '-c', 'user.name=a', 'merge', '-q', '--no-ff', '--no-commit', 'side');
  commit(repo, finished('D-9'), 40, 'merge side');
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  expect(dueLines(r.lines), r.out).toEqual([]);
  expect(dueFacts(r.lines), r.out).toEqual(['fact: archive-due: not checked for 1 finished ticket (no commit of main gives its age)']);
});

it('risk:regression a ticket whose folder holds a file name the archive refuses is not named', async () => {
  const repo = sandbox({ ...finished('D-1'), ...finished('D-2'), 'accord/tickets/D-1/evidence/a\x7fb.png': 'x\n' }, CONFIG, 40);
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  expect(dueLines(r.lines), r.out).toEqual([dueLine('D-2')]);
});

it('risk:regression when the tickets of the default branch cannot be read, the check says not checked and the other gaps stay', async () => {
  const repo = sandbox({ ...finished('D-1'), [P('O-1')]: laneTicket('O-1'), 'accord/zz/note.txt': 'x\n' }, CONFIG, 200);
  // one tree object of the default branch is gone: only a listing of the whole accord/ folder needs it
  const tree = gitRun(repo, 'rev-parse', 'HEAD:accord/zz').trim();
  rmSync(join(repo, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true });
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  expect(dueFacts(r.lines), r.out).toEqual(['fact: archive-due: not checked (the tickets of the default branch could not be read: git ls-tree failed reading refs/heads/main)']);
  expect(dueLines(r.lines), r.out).toEqual([]);
  expect(r.lines.filter((l) => l.startsWith('gap: draft-stale: O-1 ')), r.out).toHaveLength(1);
});

it('risk:regression with no default branch the audit selects from this checkout', async () => {
  const repo = sandbox(finished('D-1'), CONFIG, 40);
  gitRun(repo, 'branch', '-m', 'trunk');
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  expect(dueLines(r.lines), r.out).toEqual([dueLine('D-1')]);
});

it('risk:regression with an origin whose default branch this clone does not know the check says so and names no ticket', async () => {
  const repo = sandbox(finished('D-1'), CONFIG, 40);
  gitRun(repo, 'remote', 'add', 'origin', join(repo, 'nowhere.git'));
  const r = await audit(repo);
  expect(r.code, r.out).toBe(0);
  expect(dueFacts(r.lines), r.out).toEqual(['fact: archive-due: not checked (the tickets of the default branch could not be read: origin has no default branch in this clone)']);
  expect(dueLines(r.lines), r.out).toEqual([]);
});
