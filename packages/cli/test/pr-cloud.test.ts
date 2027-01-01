// A Claude Code cloud session is refused every GraphQL call. The pull requests that wait, their feedback, the check of a fix commit and the reply go over REST there. `gh` is intercepted (a recorded argument array, never a
// spawn); git stays real in temporary sandboxes.
import { afterEach, expect, it, vi } from 'vitest';
import { readInbox } from '../src/load/pr-inbox.js';
import { COLLEAGUE, ghFailed, ghTimedOut, githubRepo, inboxAnswer, REFUSAL, restGh, STRANGER, VIEWER } from './helpers/gh-inbox.js';
import type { Account, InboxSpec } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, gitRun, run } from './helpers/repo.js';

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
  vi.restoreAllMocks();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

function rest(spec: InboxSpec, script: Parameters<typeof restGh>[1] = {}): ReturnType<typeof restGh> {
  const fake = restGh(spec, script);
  gh.answer = fake.answer;
  return fake;
}

const graphql = (spec: InboxSpec): void => {
  const answer = inboxAnswer(spec);
  gh.answer = () => answer;
};

const COPILOT: Account = { login: 'copilot-pull-request-reviewer', type: 'Bot', association: 'CONTRIBUTOR' };

const inboxOf = (out: string): string[] => out.split('\n').filter((l) => /^(PR [a-z0-9-]*#|not read:|pull requests:|review requests:|ask the owner|accord rule: this session handles)/.test(l));

const start = (repo: string, env: NodeJS.ProcessEnv = {}) => run(['hook', 'session-start'], repo, env, JSON.stringify({ cwd: repo, session_id: 's-1', source: 'startup' }));

const ONE: InboxSpec = { mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] }] };

it('risk:regression a session start without GraphQL names the same pull requests with the same lines as with it', async () => {
  const repo = githubRepo(dirs);
  const spec: InboxSpec = {
    mine: [
      { number: 30, reviews: [{ id: 7, by: COPILOT }], comments: [{ id: 8, by: COLLEAGUE }] },
      { number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }, { id: 102, by: COLLEAGUE, replies: [{ id: 103, by: VIEWER }] }], comments: [{ id: 104, by: STRANGER }] },
      { number: 13, head: 't/T-1', cross: true, threads: [{ id: 105, by: COLLEAGUE }] },
      { number: 18 },
    ],
    asked: [16, 15],
  };
  graphql(spec);
  const with_ = await start(repo);
  const fake = rest(spec);
  const without = await start(repo);

  expect(without.code, without.out + without.err).toBe(0);
  expect(inboxOf(without.out)).toEqual(inboxOf(with_.out));
  expect(inboxOf(without.out)).toEqual([
    'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12',
    'PR #13: 1 unhandled item, no accord ticket -> gh pr view 13 --web',
    'PR #30: 2 unhandled items, no accord ticket -> gh pr view 30 --web',
    'PR #15 asks for your review -> /accord-review-pr 15',
    'PR #16 asks for your review -> /accord-review-pr 16',
    'ask the owner, before any new work, whether to review them now',
  ]);
  expect(fake.calls.slice(0, 3).map((c) => c.args[1])).toEqual(['graphql', 'user', 'repos/acme/app/pulls?state=open&sort=updated&direction=desc&per_page=100']);
  // REST only reads: nothing carries a method or a field
  expect(fake.calls.slice(1).flatMap((c) => c.args.filter((a) => a === '-f' || a === '-F' || a === '--method'))).toEqual([]);
}, 120_000);

it('risk:honesty a thread GitHub holds as resolved counts as unhandled without GraphQL unless the owner wrote last, since its state is unknown', async () => {
  const repo = githubRepo(dirs);
  const resolved: InboxSpec = { mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE, resolved: true }] }] };
  graphql(resolved);
  expect(inboxOf((await start(repo)).out)).toEqual([]);
  rest(resolved);
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);

  rest({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE, replies: [{ id: 102, by: VIEWER }] }] }] });
  expect(inboxOf((await start(repo)).out)).toEqual([]);

  const got = readInbox(repo, {}, { repos: [{ slug: 'acme/app' }], limitMs: 5000 });
  expect(got !== undefined && 'read' in got && got.read.mine[0].items.map((i) => i.resolved)).toEqual(['unknown']);
}, 120_000);

it('risk:availability a 403 for another reason, a 401 and a timeout are failed reads and start no REST call', () => {
  const failures: Error[] = [
    ghFailed('gh: Resource not accessible by personal access token (HTTP 403)\n'),
    ghFailed('GraphQL: Resource not accessible by integration (HTTP 403)\n'),
    ghFailed('gh: Bad credentials (HTTP 401)\n'),
    ghFailed('gh: GitHub GraphQL is not available right now (HTTP 502)\n'),
    ghTimedOut(),
  ];
  for (const failure of failures) {
    const fake = rest(ONE, { graphql: failure });
    const got = readInbox('.', {}, { repos: [{ slug: 'acme/app' }], limitMs: 5000 });
    expect(got !== undefined && 'failed' in got, failure.message).toBe(true);
    expect(fake.calls.map((c) => c.args[1]), failure.message).toEqual(['graphql']);
  }
});

const seven: InboxSpec = { mine: [1, 2, 3, 4, 5, 6, 7].map((number) => ({ number, comments: [{ id: 100 + number, by: COLLEAGUE }] })) };

it('risk:availability at most five own pull requests are read, and the others are named as not read', async () => {
  const repo = githubRepo(dirs);
  const fake = rest(seven);
  const r = await start(repo);

  expect(r.code, r.out + r.err).toBe(0);
  expect(inboxOf(r.out)).toEqual([...[1, 2, 3, 4, 5].map((n) => `PR #${n}: 1 unhandled item, no accord ticket -> gh pr view ${n} --web`), 'not read: PR #6, PR #7']);
  expect(fake.calls.filter((c) => /\/(reviews|comments)$/.test(c.args[1])).length).toBe(15);
}, 120_000);

it('risk:availability the REST reads share one limit that only goes down, and a pull request not read in it is named', () => {
  const three: InboxSpec = { mine: seven.mine!.slice(0, 3) };
  let now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const fake = rest(three, { seen: () => void (now += 1500) });
  const got = readInbox('.', {}, { repos: [{ slug: 'acme/app' }], limitMs: 10_000 });

  expect(fake.calls.map((c) => c.timeout)).toEqual([10_000, 8500, 7000, 5500, 4000, 2500, 1000]);
  expect(got !== undefined && 'read' in got && [got.read.mine.map((p) => p.number), got.read.unread?.map((p) => p.number)]).toEqual([[1], [2, 3]]);

  // a call that runs over the limit itself is the same: what was read stays
  const cut = rest(three, { fail: (path) => (path === 'repos/acme/app/pulls/2/comments' ? ghTimedOut() : undefined) });
  const over = readInbox('.', {}, { repos: [{ slug: 'acme/app' }], limitMs: 10_000 });
  expect(over !== undefined && 'read' in over && [over.read.mine.map((p) => p.number), over.read.unread?.map((p) => p.number)]).toEqual([[1], [2, 3]]);
  expect(cut.calls.at(-1)?.args[1]).toBe('repos/acme/app/pulls/2/comments');

  // control: any other failure of a list is a failed read, since half a list is never taken for a quiet one
  rest(three, { fail: (path) => (path === 'repos/acme/app/pulls/2/comments' ? ghFailed('gh: Server Error (HTTP 500)\n') : undefined) });
  const failed = readInbox('.', {}, { repos: [{ slug: 'acme/app' }], limitMs: 10_000 });
  expect(failed !== undefined && 'failed' in failed).toBe(true);
});

const NO_USER = ghFailed('gh: Resource not accessible by integration (HTTP 403)\n');
const NEITHER = 'pull requests: not read (GitHub names no account here and no ticket is claimed by your git user.email)';

it('risk:regression where gh api user is refused the own pull requests are those of the tickets claimed by the git email', async () => {
  const repo = githubRepo(dirs);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  gitRun(repo, 'switch', '-q', 'main');
  const spec: InboxSpec = {
    mine: [
      { number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] },
      { number: 13, head: 't/T-1', cross: true, threads: [{ id: 105, by: COLLEAGUE }] },
      { number: 30, comments: [{ id: 8, by: COLLEAGUE }] },
    ],
    asked: [15],
  };
  rest(spec, { user: NO_USER });
  const local = await start(repo);
  expect(inboxOf(local.out), local.out + local.err).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);

  rest(spec, { user: NO_USER });
  const cloud = await start(repo, { CLAUDE_CODE_REMOTE: 'true' });
  expect(inboxOf(cloud.out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12', 'review requests: not read (GitHub names no account here)']);
}, 240_000);

it('risk:regression with neither an account nor a claimed ticket one line says so, only in the dashboard and in a cloud session', async () => {
  const repo = githubRepo(dirs);
  const fake = rest(ONE, { user: NO_USER });

  expect(inboxOf((await start(repo)).out)).toEqual([]);
  expect(inboxOf((await start(repo, { CLAUDE_CODE_REMOTE: 'true' })).out)).toEqual([NEITHER]);
  expect(inboxOf((await run(['dashboard'], repo)).out)).toEqual([NEITHER]);
  expect(inboxOf((await run(['dashboard'], repo, { CLAUDE_CODE_REMOTE: 'true' })).out)).toEqual([NEITHER]);
  // with nobody to tell apart, no list is read
  expect(fake.calls.filter((c) => c.args[1].startsWith('repos/'))).toEqual([]);
  expect(REFUSAL).toContain('not available from Claude Code sessions');
}, 240_000);
