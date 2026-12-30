// Phase 10 D-14 (as cut by D-15) and 10-ac-25: `accord scout check <file> --ticket <id> --save [--into <path>]` copies a checked scout report to `accord/tickets/<id>/scout.md` only when that file does not exist, commits that one path with the
// subject `accord subject scout <id>` prints and pushes the ticket's branch without force. Each refusal that would lose data (a saved report replaced, another staged change committed with it, a commit on the default branch) has its own case,
// and a push that failed after the commit leaves the report saved and says how it is sent. Real git with a local bare origin.
// A save that fails takes back what it created and nothing else: another process's record and the index entries it found stay.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

// What another process, or a full disk, does to the write of the second record: nothing unless a case sets it.
const atSecondRecord: { does?: 'another process creates it first' | 'the write stops halfway' } = {};

vi.mock('node:fs', async (orig) => {
  const actual = await orig<typeof import('node:fs')>();
  const writeFileSync = (...args: Parameters<typeof actual.writeFileSync>): void => {
    const second = /[\\/]scout-runs[\\/]002-[0-9a-f]{8}\.json$/.test(String(args[0]));
    if (second && atSecondRecord.does === 'another process creates it first') actual.writeFileSync(args[0], "another session's record\n");
    if (second && atSecondRecord.does === 'the write stops halfway') {
      actual.writeFileSync(args[0], '{"v":');
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    }
    actual.writeFileSync(...args);
  };
  return { ...actual, writeFileSync, default: { ...actual, writeFileSync } };
});

const dirs: string[] = [];
afterEach(() => {
  delete atSecondRecord.does;
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const REPLY = '## Files\n- `src/a.ts`\n\n## Facts\n- the export sits at src/a.ts:1\n';
const SCOUT = 'accord/tickets/T-1/scout.md';

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(dir);
  return dir;
}

function identity(repo: string): void {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
}

interface Box {
  /** The checkout the command runs in: on the ticket's branch t/T-1 (or on main with `onMain`). */
  repo: string;
  /** The local bare origin. */
  bare: string;
  /** The checked reply, outside the repository. */
  reply: string;
}

/** main holds the config, T-1 and src/a.ts and is pushed to a bare origin; the checkout is then on t/T-1, which holds T-1's claim. */
function sandbox(o: { onMain?: boolean } = {}): Box {
  const bare = temp();
  gitRun(bare, 'init', '-q', '--bare');
  const repo = makeEmptyRepo();
  dirs.push(repo);
  identity(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'export const a = 1;\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'remote', 'add', 'origin', bare);
  gitRun(repo, 'push', '-q', '-u', 'origin', 'main');
  if (o.onMain !== true) gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  const reply = join(temp(), 'reply.md');
  writeFileSync(reply, REPLY);
  return { repo, bare, reply };
}

const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();
// Phase 9 D-08 (09-03): the save commit holds scout.md and, with it, the records of the report file's attempts under accord/tickets/<id>/scout-runs/, and nothing else; another staged change still stays out.
const RUNS = 'accord/tickets/T-1/scout-runs/';
function savedPaths(repo: string): string[] {
  const paths = gitRun(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n');
  expect(paths).toContain(SCOUT);
  for (const p of paths) expect(p === SCOUT || p.startsWith(RUNS), p).toBe(true);
  return paths;
}

it('risk:regression --save copies the checked reply, commits only that path with the scout subject and pushes the ticket branch (10-ac-25, D-14)', async () => {
  const b = sandbox();
  const subject = (await run(['subject', 'scout', 'T-1'], b.repo)).out.trim();
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('scout check passed\n');
  expect(readFileSync(join(b.repo, SCOUT), 'utf8')).toBe(REPLY);
  expect(gitRun(b.repo, 'log', '-1', '--format=%s').trim()).toBe(subject);
  savedPaths(b.repo);
  expect(gitRun(b.bare, 'rev-parse', 'refs/heads/t/T-1').trim()).toBe(head(b.repo));
}, 120_000);

it('risk:data-loss --save refuses when a scout.md is already saved, names it, and leaves its bytes and the history alone (10-ac-25, D-14)', async () => {
  const b = sandbox();
  writeFiles(b.repo, { [SCOUT]: 'skipped: no scout ran\n' });
  commitMsg(b.repo, 'saved report');
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain(SCOUT);
  expect(r.out).toContain('never replaced');
  expect(readFileSync(join(b.repo, SCOUT), 'utf8')).toBe('skipped: no scout ran\n');
  expect(head(b.repo)).toBe(before);
}, 120_000);

it('risk:data-loss --save refuses a saved report that is not committed yet and leaves its bytes alone (10-ac-25, D-14)', async () => {
  const b = sandbox();
  writeFiles(b.repo, { [SCOUT]: 'half a report, not committed\n' });
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(readFileSync(join(b.repo, SCOUT), 'utf8')).toBe('half a report, not committed\n');
  expect(head(b.repo)).toBe(before);
}, 120_000);

it('risk:regression --save writes nothing when the check refuses the reply, and prints the check\'s reasons (10-ac-25, D-14)', async () => {
  const b = sandbox();
  writeFileSync(b.reply, '## Files\n- `src/missing.ts`\n');
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('fail:');
  expect(r.out).toContain('scout check failed');
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(head(b.repo)).toBe(before);
}, 120_000);

it('risk:data-loss --save commits only the scout report: another staged change stays staged and out of the commit (10-ac-25, D-14)', async () => {
  const b = sandbox();
  writeFiles(b.repo, { 'notes.txt': 'half-finished work\n' });
  gitRun(b.repo, 'add', '--', 'notes.txt');
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  savedPaths(b.repo);
  expect(gitRun(b.repo, 'diff', '--cached', '--name-only').trim()).toBe('notes.txt');
}, 120_000);

it('risk:data-loss --save never commits onto the default branch: on main it refuses and writes nothing (10-ac-25, D-14)', async () => {
  const b = sandbox({ onMain: true });
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('main');
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(head(b.repo)).toBe(before);
}, 120_000);

it('risk:regression a push that failed after the commit leaves the report saved and committed, says accord worktree push sends it, and a second --save refuses to replace and says the same (10-ac-25, D-14)', async () => {
  const b = sandbox();
  rmSync(b.bare, { recursive: true, force: true });
  const first = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(first.code, first.out + first.err).toBe(1);
  expect(first.out).toContain('saved and committed');
  expect(first.out).toContain('accord worktree push T-1');
  expect(readFileSync(join(b.repo, SCOUT), 'utf8')).toBe(REPLY);
  savedPaths(b.repo);
  const saved = head(b.repo);
  const again = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(again.code, again.out + again.err).toBe(1);
  expect(again.out).toContain('saved and committed');
  expect(again.out).toContain('accord worktree push T-1');
  expect(again.out).toContain('never replaced');
  expect(head(b.repo)).toBe(saved);
  expect(readFileSync(join(b.repo, SCOUT), 'utf8')).toBe(REPLY);
}, 120_000);

it('risk:regression --into saves in the ticket worktree and leaves the checkout the command ran in alone; --save without --ticket is a usage error (10-ac-25, D-14)', async () => {
  const b = sandbox({ onMain: true });
  const wt = join(temp(), 'accord-t-1');
  gitRun(b.repo, 'worktree', 'add', '-q', '-b', 't/T-1', wt);
  const main = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save', '--into', wt], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(readFileSync(join(wt, SCOUT), 'utf8')).toBe(REPLY);
  savedPaths(wt);
  expect(gitRun(b.bare, 'rev-parse', 'refs/heads/t/T-1').trim()).toBe(head(wt));
  expect(head(b.repo)).toBe(main);
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  const noTicket = await run(['scout', 'check', b.reply, '--save'], b.repo);
  expect(noTicket.code).toBe(2);
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
}, 180_000);

// Review WR-02 (Phase 10): --save commits and pushes on the branch the target checkout is on, so that branch must be the ticket's own: a ticket branch read through
// the branch templates in force (ticketOfBranch, as the hooks read it), or a slice branch slice/<id>/<n> of the same ticket.
it('risk:data-loss --save refuses on another ticket\'s branch, here and with --into, names the branch and the ticket, and writes, commits and pushes nothing (WR-02)', async () => {
  const b = sandbox({ onMain: true });
  writeFiles(b.repo, { 'accord/tickets/T-2.md': laneTicket('T-2') });
  commitMsg(b.repo, 'T-2');
  gitRun(b.repo, 'push', '-q', 'origin', 'main');
  gitRun(b.repo, 'switch', '-q', '-c', 't/T-2');
  const before = head(b.repo);
  const here = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(here.code, here.out + here.err).toBe(1);
  expect(here.out).toContain('not saved: ');
  expect(here.out).toContain('t/T-2');
  expect(here.out).toContain('T-1');
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(head(b.repo)).toBe(before);
  expect(gitRun(b.bare, 'branch', '--list', 't/T-2').trim()).toBe('');

  gitRun(b.repo, 'switch', '-q', 'main');
  const wt = join(temp(), 'accord-t-2');
  gitRun(b.repo, 'worktree', 'add', '-q', wt, 't/T-2');
  const into = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save', '--into', wt], b.repo);
  expect(into.code, into.out + into.err).toBe(1);
  expect(into.out).toContain('not saved: ');
  expect(into.out).toContain('t/T-2');
  expect(existsSync(join(wt, SCOUT))).toBe(false);
  expect(head(wt)).toBe(before);
  expect(gitRun(b.bare, 'branch', '--list', 't/T-2').trim()).toBe('');
}, 180_000);

it('risk:regression --save refuses on a branch that names no ticket and keeps saving on a slice branch of the same ticket (WR-02)', async () => {
  const b = sandbox({ onMain: true });
  gitRun(b.repo, 'switch', '-q', '-c', 'scratch');
  const other = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(other.code, other.out + other.err).toBe(1);
  expect(other.out).toContain('not saved: ');
  expect(other.out).toContain('scratch');
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);

  gitRun(b.repo, 'switch', '-q', '-c', 'slice/T-1/1', 'main');
  const slice = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(slice.code, slice.out + slice.err).toBe(0);
  expect(readFileSync(join(b.repo, SCOUT), 'utf8')).toBe(REPLY);
  expect(gitRun(b.bare, 'rev-parse', 'refs/heads/slice/T-1/1').trim()).toBe(head(b.repo));
}, 180_000);

const FAILING = '## Files\n- `src/untracked.ts`\n';
const record = (n: number, text: string): string => RUNS + '00' + n + '-' + createHash('sha256').update(text).digest('hex').slice(0, 8) + '.json';

/** A sandbox whose reply has two pending attempts, a failing one and then the passing one, so a save writes two records. */
async function twoAttempts(): Promise<Box> {
  const b = sandbox();
  writeFileSync(b.reply, FAILING);
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(1);
  writeFileSync(b.reply, REPLY);
  expect((await run(['scout', 'check', b.reply], b.repo)).code).toBe(0);
  return b;
}

function failingCommit(repo: string): void {
  const hook = join(repo, '.git', 'hooks', 'pre-commit');
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(hook, 0o755);
}

/** `git status --porcelain` for the saved report alone, with the leading space of an unstaged change kept. */
const scoutStatus = (repo: string): string => gitRun(repo, 'status', '--porcelain', '--', SCOUT);

it('risk:data-loss a record that another process creates between the check and the write stays, with its bytes, after the save that fails on it', async () => {
  const b = await twoAttempts();
  const before = head(b.repo);
  atSecondRecord.does = 'another process creates it first';
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('not saved: ');
  expect(existsSync(join(b.repo, record(2, REPLY)))).toBe(true);
  expect(readFileSync(join(b.repo, record(2, REPLY)), 'utf8')).toBe("another session's record\n");
  // what this run did create is gone: the report and the first record
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(readdirSync(join(b.repo, RUNS))).toHaveLength(1);
  expect(gitRun(b.repo, 'diff', '--cached', '--name-only').trim()).toBe('');
  expect(head(b.repo)).toBe(before);
}, 180_000);

it('risk:data-loss a record whose write stops halfway is this run\'s own and is removed with the report and the first record', async () => {
  const b = await twoAttempts();
  atSecondRecord.does = 'the write stops halfway';
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('not saved: ');
  expect(existsSync(join(b.repo, SCOUT))).toBe(false);
  expect(existsSync(join(b.repo, RUNS))).toBe(false);
  expect(gitRun(b.repo, 'status', '--porcelain').trim()).toBe('');
}, 180_000);

it('risk:data-loss a scout.md committed at HEAD and deleted on disk keeps its index entry when the commit of a save fails', async () => {
  const b = sandbox();
  writeFiles(b.repo, { [SCOUT]: 'skipped: no scout ran\n' });
  commitMsg(b.repo, 'saved report');
  rmSync(join(b.repo, SCOUT));
  failingCommit(b.repo);
  const before = head(b.repo);
  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('not saved: ');
  expect(scoutStatus(b.repo)).toBe(' D ' + SCOUT + '\n');
  expect(head(b.repo)).toBe(before);
}, 120_000);

it('risk:data-loss a version of scout.md somebody staged and then deleted on disk, and a deletion somebody staged, are staged again after a failed save', async () => {
  const staged = sandbox();
  writeFiles(staged.repo, { [SCOUT]: 'a version somebody staged\n' });
  gitRun(staged.repo, 'add', '--', SCOUT);
  rmSync(join(staged.repo, SCOUT));
  failingCommit(staged.repo);
  const first = await run(['scout', 'check', staged.reply, '--ticket', 'T-1', '--save'], staged.repo);
  expect(first.code, first.out + first.err).toBe(1);
  expect(gitRun(staged.repo, 'show', ':' + SCOUT)).toBe('a version somebody staged\n');

  const removed = sandbox();
  writeFiles(removed.repo, { [SCOUT]: 'skipped: no scout ran\n' });
  commitMsg(removed.repo, 'saved report');
  gitRun(removed.repo, 'rm', '-q', '--', SCOUT);
  failingCommit(removed.repo);
  const second = await run(['scout', 'check', removed.reply, '--ticket', 'T-1', '--save'], removed.repo);
  expect(second.code, second.out + second.err).toBe(1);
  expect(scoutStatus(removed.repo)).toBe('D  ' + SCOUT + '\n');
}, 180_000);
