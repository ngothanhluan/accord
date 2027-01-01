// A session start names the pull requests that wait for the person. `gh` is intercepted (a recorded argument array, never a spawn); git stays real in temporary sandboxes, where the github.com URL of the origin is
// sent to a local bare repository with `insteadOf`, so no network is touched.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { readInbox } from '../src/load/pr-inbox.js';
import { COLLEAGUE, fakeGh, ghFailed, ghMissing, ghTimedOut, inboxAnswer, STRANGER, VIEWER } from './helpers/gh-inbox.js';
import type { Account, PullSpec } from './helpers/gh-inbox.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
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
        { number: 17, head: 't/T-1', threads: [{ id: 6, by: COLLEAGUE, replies: [{ id: 9, by: VIEWER }] }], reviews: [{ id: 10, by: COLLEAGUE, at: '2026-12-20T09:00:00Z' }], comments: [{ id: 11, by: VIEWER }] },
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

/** What a session start prints when the repository gives the pull request read nothing to do: the same repository with its origin set to the local path it stands for. */
async function controlRun(repo: string): Promise<{ code: number; out: string; err: string }> {
  const remote = gitRun(repo, 'config', '--get-regexp', '^url\\..*\\.insteadof$').split('\n')[0].replace(/^url\./, '').replace(/\.insteadof .*$/, '');
  gitRun(repo, 'remote', 'set-url', 'origin', remote);
  const r = await start(repo);
  gitRun(repo, 'remote', 'set-url', 'origin', ORIGIN);
  return r;
}

it('risk:availability a gh that is missing, logged out, slow or answers anything else changes nothing of a session start', async () => {
  const repo = githubRepo();
  const unused = answering(oneThread(false));
  const control = await controlRun(repo);
  expect(unused.calls).toEqual([]);
  expect([control.code, control.err]).toEqual([0, '']);

  const partial = JSON.stringify({ ...(JSON.parse(oneThread(false)) as object), errors: [{ message: 'Resource not accessible' }] });
  const wrongField = oneThread(false).replace('"isResolved":false', '"isResolved":"no"');
  const cases: [string, string | Error][] = [
    ['gh not installed', ghMissing()],
    ['gh logged out', ghFailed('To get started with GitHub CLI, please run:  gh auth login\n')],
    ['gh over its limit', ghTimedOut()],
    ['an empty answer', ''],
    ['another shape', '{"data":{"viewer":null}}'],
    ['not an object', '[]'],
    ['one field of another type', wrongField],
    ['errors beside partial data', partial],
    ['nothing waits', inboxAnswer()],
    ['a pull request with empty lists', inboxAnswer({ mine: [{ number: 12, head: 't/T-1' }] })],
  ];
  for (const [name, reply] of cases) {
    const fake = answering(reply);
    const r = await start(repo);
    expect(fake.calls, name).toHaveLength(1);
    expect([r.code, r.out, r.err], name).toEqual([0, control.out, '']);
  }

  // control of the comparison: an answer with something that waits does change the output
  answering(oneThread(false));
  expect((await start(repo)).out).not.toBe(control.out);
}, 240_000);

it('risk:regression a resume prints the lines after a resume or a clear and never after a compaction or without a source', async () => {
  const repo = githubRepo();
  const resume = (more: Record<string, string>) => run(['hook', 'session-resume'], repo, {}, JSON.stringify({ cwd: repo, session_id: 's-1', ...more }));
  const line = 'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12';
  for (const source of ['resume', 'clear']) {
    answering(oneThread(false));
    const r = await resume({ source });
    expect(r.code, r.out + r.err).toBe(0);
    expect(prLinesOf(r.out), source).toEqual([line]);
  }
  for (const more of [{ source: 'compact' }, {}] as Record<string, string>[]) {
    const fake = answering(oneThread(false));
    const r = await resume(more);
    expect(r.code, r.out + r.err).toBe(0);
    expect(prLinesOf(r.out), JSON.stringify(more)).toEqual([]);
    expect(fake.calls, JSON.stringify(more)).toEqual([]);
  }
}, 120_000);

it('risk:regression a subagent makes no gh call', async () => {
  const repo = githubRepo();
  const fake = answering(oneThread(false));
  const calls: [string, Record<string, string>][] = [
    ['session-start', { agent_id: 'a-1' }],
    ['session-resume', { agent_id: 'a-1', source: 'resume' }],
    ['subagent-start', { agent_type: 'accord-executor' }],
  ];
  for (const [event, more] of calls) {
    const r = await run(['hook', event], repo, {}, input(repo, 'startup', more));
    expect(r.code, r.out + r.err).toBe(0);
    expect(prLinesOf(r.out), event).toEqual([]);
  }
  expect(fake.calls).toEqual([]);
}, 120_000);

it('risk:regression a quiet repository and a clone that is off make no gh call, also in a session that typed /accord while off', async () => {
  const repo = githubRepo();
  const fake = answering(oneThread(false));

  expect((await run(['off'], repo)).code).toBe(0);
  expect((await start(repo)).out).toBe('');
  const woke = await run(['hook', 'prompt-expansion'], repo, {}, input(repo, 'startup', { command_name: 'accord', command_args: '' }));
  expect(woke.code, woke.out + woke.err).toBe(0);
  const woken = await start(repo);
  expect(woken.out.startsWith('# accord rules\n'), woken.out + woken.err).toBe(true);
  expect(prLinesOf(woken.out)).toEqual([]);
  expect(fake.calls).toEqual([]);

  // control: with accord on again the same session reads
  expect((await run(['on'], repo)).code).toBe(0);
  expect(prLinesOf((await start(repo)).out)).toHaveLength(1);
  expect(fake.calls).toHaveLength(1);

  const config = readFileSync(join(repo, 'accord', 'config.yml'), 'utf8');
  writeFiles(repo, { 'accord/config.yml': `${config.replace(/\n?$/, '\n')}hook_mode: quiet\n` });
  commitMsg(repo, 'quiet');
  const quiet = await run(['hook', 'session-start'], repo, {}, JSON.stringify({ cwd: repo, session_id: 's-2', source: 'startup' }));
  expect(quiet.out).toMatch(/^accord: quiet in this repository/);
  expect(prLinesOf(quiet.out)).toEqual([]);
  expect(fake.calls).toHaveLength(1);
}, 120_000);

it('risk:regression an origin on another host, a local path and no origin make no gh call', async () => {
  const repo = githubRepo();
  const fake = answering(oneThread(false));
  const other = 'https://gitlab.example.com/acme/app.git';
  const remote = gitRun(repo, 'config', '--get-regexp', '^url\\..*\\.insteadof$').split('\n')[0].replace(/^url\./, '').replace(/\.insteadof .*$/, '');
  gitRun(repo, 'config', '--add', `url.${remote}.insteadOf`, other);
  for (const url of [other, remote]) {
    gitRun(repo, 'remote', 'set-url', 'origin', url);
    const r = await start(repo);
    expect(r.code, r.out + r.err).toBe(0);
    expect(prLinesOf(r.out), url).toEqual([]);
  }
  gitRun(repo, 'remote', 'remove', 'origin');
  expect((await start(repo)).code).toBe(0);
  expect(fake.calls).toEqual([]);
}, 120_000);

it('risk:regression there is no inbox command', async () => {
  const repo = githubRepo();
  const r = await run(['inbox'], repo);
  expect(r.code).toBe(2);
  expect(r.err).toContain("unknown command 'inbox'");
}, 120_000);

it('risk:regression a comment of another bot decides nothing about a thread: not that it was answered, and not whose it is', async () => {
  const repo = githubRepo();
  const bot = (id: number) => ({ id, by: OTHER_BOT });
  const named = async (threads: NonNullable<PullSpec['threads']>): Promise<string[]> => {
    answering(inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads }] }));
    const r = await start(repo);
    expect(r.code, r.out + r.err).toBe(0);
    return prLinesOf(r.out);
  };
  const one = 'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12';

  expect(await named([{ id: 1, by: COLLEAGUE, replies: [bot(2)] }]), 'a person unanswered, then a bot').toEqual([one]);
  expect(await named([{ id: 1, by: COLLEAGUE, replies: [{ id: 2, by: VIEWER }, bot(3)] }]), 'answered, then a bot').toEqual([]);
  expect(await named([{ id: 1, by: COPILOT, replies: [bot(2)] }]), 'Copilot, then a bot').toEqual([one]);
  expect(await named([{ id: 1, by: OTHER_BOT, replies: [bot(2)] }]), 'bots only').toEqual([]);
}, 120_000);

it('risk:honesty a thread whose page of newest comments holds other bots only is not dropped while older comments stay unread', async () => {
  const repo = githubRepo();
  const replies = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, by: OTHER_BOT }));
  const named = async (by: Account): Promise<string[]> => {
    answering(inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 1, by, replies, total: 25 }] }] }));
    const r = await start(repo);
    expect(r.code, r.out + r.err).toBe(0);
    return prLinesOf(r.out);
  };
  const unread = 'PR #12 (T-1): 1 item from people outside the repository -> /accord-resolve-pr 12';

  expect(await named(COLLEAGUE), 'opened by a person').toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);
  // who wrote in the unread part is not known: the thread is named, and counts as nobody who could start a fix
  expect(await named(OTHER_BOT), 'opened by a bot').toEqual([unread]);
  expect(await named(VIEWER), 'opened by the viewer').toEqual([unread]);
}, 120_000);

it('risk:regression a thread takes its author and time from the comment that decides it and keeps the id of its newest one', () => {
  answering(inboxAnswer({ mine: [{ number: 12, threads: [{ id: 1, by: STRANGER, replies: [{ id: 2, by: COLLEAGUE, at: '2026-12-21T08:00:00Z' }, { id: 3, by: OTHER_BOT, at: '2026-12-22T08:00:00Z' }] }] }] }));
  const got = readInbox(tmpdir(), {}, { repos: ['acme/app'], limitMs: 5000 });
  expect(got !== undefined && 'read' in got && got.read.mine[0].items).toEqual([
    { kind: 'thread', ref: 'discussion_r1', last: 3, who: 'person', login: 'dana', at: '2026-12-21T08:00:00Z', resolved: false, outdated: false },
  ]);
});
