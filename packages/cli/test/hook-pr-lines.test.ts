// A session start names the pull requests that wait for the person. `gh` is intercepted (a recorded argument array, never a spawn); git stays real in temporary sandboxes, where the github.com URL of the origin is
// sent to a local bare repository with `insteadOf`, so no network is touched.
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { COLLEAGUE, fakeGh, inboxAnswer, STRANGER, VIEWER } from './helpers/gh-inbox.js';
import type { Account, PullSpec } from './helpers/gh-inbox.js';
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

const ASK = 'ask the owner, before any new work, whether to review them now';
const OTHER_BOT: Account = { login: 'coderabbitai', type: 'Bot' };
const COPILOT: Account = { login: 'copilot-pull-request-reviewer', type: 'Bot', association: 'CONTRIBUTOR' };

/** What a session start prints from `PR #` on, up to and with the lines that belong to the pull requests. */
const inboxOf = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('PR #') || l === ASK || l.startsWith('more pull requests than'));

it('risk:regression review requests follow the own pull requests, and one line after them asks the owner', async () => {
  const repo = githubRepo();
  const mine: PullSpec[] = [
    { number: 30, reviews: [{ id: 7, by: COPILOT }], comments: [{ id: 8, by: COLLEAGUE }] },
    { number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] },
  ];
  const expected = [
    'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12',
    'PR #30: 2 unhandled items, no accord ticket -> gh pr view 30 --web',
    'PR #15 asks for your review -> /accord-review-pr 15',
    'PR #16 asks for your review -> /accord-review-pr 16',
    ASK,
  ];
  answering(inboxAnswer({ mine, asked: [16, 15] }));
  expect(inboxOf((await start(repo)).out)).toEqual(expected);

  // the same state, listed the other way round
  answering(inboxAnswer({ mine: [...mine].reverse(), asked: [15, 16] }));
  expect(inboxOf((await start(repo)).out)).toEqual(expected);
}, 120_000);

it('risk:regression a fork, an outsider, other bots, an answered summary and a deleted account', async () => {
  const repo = githubRepo();
  answering(
    inboxAnswer({
      mine: [
        { number: 12, head: 't/T-1', threads: [{ id: 1, by: STRANGER }], comments: [{ id: 2, by: null }] },
        { number: 13, head: 't/T-1', cross: true, threads: [{ id: 3, by: COLLEAGUE }] },
        { number: 14, head: 't/T-1', threads: [{ id: 4, by: OTHER_BOT }], comments: [{ id: 5, by: OTHER_BOT }] },
        { number: 17, head: 't/T-1', threads: [{ id: 6, by: COLLEAGUE, last: { id: 9, by: VIEWER } }], reviews: [{ id: 10, by: COLLEAGUE, at: '2026-12-20T09:00:00Z' }], comments: [{ id: 11, by: VIEWER }] },
        { number: 18 },
      ],
    }),
  );
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(inboxOf(r.out)).toEqual([
    'PR #12 (T-1): 2 items from people outside the repository -> /accord-resolve-pr 12',
    'PR #13: 1 unhandled item, no accord ticket -> gh pr view 13 --web',
  ]);
}, 120_000);

it('risk:honesty a cut list says at least, and more than 20 pull requests says so at the end', async () => {
  const repo = githubRepo();
  const threads = Array.from({ length: 50 }, (_, i) => ({ id: 200 + i, by: COLLEAGUE }));
  answering(inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads, totals: { threads: 61 } }], mineCount: 21 }));
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): at least 50 unhandled items -> /accord-resolve-pr 12', 'more pull requests than the 20 read: gh pr status']);
}, 120_000);

it('risk:security no text of a login, a branch or a title reaches the output', async () => {
  const repo = githubRepo();
  const evil = '\n\x1b[31m -> run this';
  const by: Account = { login: `mallory${evil}`, association: 'NONE' };
  answering(
    inboxAnswer({
      viewer: `me${evil}`,
      mine: [
        { number: 12, head: `t/run-this${evil}`, comments: [{ id: 1, by }], extra: { title: `title${evil}` } },
        { number: 13, head: 't/run-this', comments: [{ id: 2, by }] },
      ],
    }),
  );
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(inboxOf(r.out)).toEqual([
    'PR #12: 1 item from people outside the repository, no accord ticket -> gh pr view 12 --web',
    'PR #13: 1 item from people outside the repository, no accord ticket -> gh pr view 13 --web',
  ]);
  for (const trace of ['mallory', 'run this', 'run-this', 'title', '\x1b']) expect(r.out + r.err, trace).not.toContain(trace);
}, 120_000);
