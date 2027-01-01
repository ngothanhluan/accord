// A session start names the pull requests that wait for the person. `gh` is intercepted (a recorded argument array, never a spawn); git stays real in temporary sandboxes, where the github.com URL of the origin is
// sent to a local bare repository with `insteadOf`, so no network is touched.
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { COLLEAGUE, fakeGh, inboxAnswer } from './helpers/gh-inbox.js';
import { cleanup, commitAll, gitRun, makeLaneRepo, run } from './helpers/repo.js';
import { verifyStage } from './helpers/worktree.js';

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[], timeout?: number) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: { timeout?: number }) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      const out = gh.answer(args, opts.timeout);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
afterEach(() => {
  gh.answer = () => '';
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const ORIGIN = 'https://github.com/acme/app.git';

/** A lane M ticket T-1 at verify on the default branch of a repository whose origin is ORIGIN. */
function githubRepo(): string {
  const repo = makeLaneRepo();
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-inbox-remote-')));
  dirs.push(repo, remote);
  commitAll(repo);
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'config', 'user.email', 'fixture@example.invalid');
  gitRun(repo, 'config', 'user.name', 'fixture');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  verifyStage(repo, 'T-1');
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  gitRun(repo, 'remote', 'add', 'origin', ORIGIN);
  gitRun(repo, 'config', `url.${remote.replace(/\\/g, '/')}.insteadOf`, ORIGIN);
  gitRun(repo, 'push', '-q', '-u', 'origin', 'main');
  gitRun(repo, 'remote', 'set-head', 'origin', 'main');
  return repo;
}

/** Install a fake `gh` that gives `reply` to every call. */
function answering(reply: string | Error): ReturnType<typeof fakeGh> {
  const fake = fakeGh(reply);
  gh.answer = fake.answer;
  return fake;
}

const input = (cwd: string, source = 'startup', more: Record<string, string> = {}): string => JSON.stringify({ cwd, session_id: 's-1', source, ...more });
const start = (repo: string) => run(['hook', 'session-start'], repo, {}, input(repo));
const prLinesOf = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('PR #'));

const oneThread = (resolved: boolean): string => inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE, resolved }] }] });

it('risk:regression a session start names an own pull request with one open thread and the command that handles it', async () => {
  const repo = githubRepo();
  const fake = answering(oneThread(false));
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(prLinesOf(r.out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);

  // one read, bounded by its own limit, and no typed argument that gh would convert or read from a file
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0].args.slice(0, 2)).toEqual(['api', 'graphql']);
  expect(fake.calls[0].args).not.toContain('-F');
  expect(fake.calls[0].args).toContain('mine=repo:acme/app is:pr is:open author:@me');
  expect(fake.calls[0].args).toContain('asked=repo:acme/app is:pr is:open review-requested:@me');
  expect(fake.calls[0].timeout).toBe(5000);

  // control: the same answer with the thread resolved names nothing
  answering(oneThread(true));
  const quiet = await start(repo);
  expect(quiet.code).toBe(0);
  expect(prLinesOf(quiet.out)).toEqual([]);
}, 120_000);
