// accord audit reminds the owner when finished tickets have waited in accord/tickets/ past archive_after_days. It reads git and files, writes nothing and runs no archive.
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
