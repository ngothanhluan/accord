// A session start names the pull requests that wait for the person. `gh` is intercepted (a recorded argument array, never a spawn); git stays real in temporary sandboxes, where the github.com URL of the origin is
// sent to a local bare repository with `insteadOf`, so no network is touched.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { readInbox } from '../src/load/pr-inbox.js';
import { COLLEAGUE, fakeGh, ghFailed, ghMissing, ghTimedOut, githubRepo, inboxAnswer, localOriginOf, ORIGIN, STRANGER, VIEWER } from './helpers/gh-inbox.js';
import type { Account, PullSpec } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[], timeout?: number) => string | Error,
  /** How long the fake waits before a git read whose arguments hold this text. */
  slowGit: {} as Record<string, number>,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: { timeout?: number }) => {
      if (file !== 'gh') {
        const wait = Object.entries(gh.slowGit).find(([read]) => args.join(' ').includes(read))?.[1];
        if (wait !== undefined) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
        return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      }
      const out = gh.answer(args, opts.timeout);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
afterEach(() => {
  gh.answer = () => '';
  gh.slowGit = {};
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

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
  const repo = githubRepo(dirs);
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
  // what is left of the 4.5 s of the whole read once the git reads before it are done
  expect(fake.calls[0].timeout).toBeLessThanOrEqual(4500);
  expect(fake.calls[0].timeout).toBeGreaterThan(2000);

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
const inboxOf = (out: string): string[] => out.split('\n').filter((l) => /^PR [a-z0-9-]*#/.test(l) || l === ASK || l.startsWith('more pull requests than'));

it('risk:regression review requests follow the own pull requests, and one line after them asks the owner', async () => {
  const repo = githubRepo(dirs);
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
  const repo = githubRepo(dirs);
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
  const repo = githubRepo(dirs);
  const threads = Array.from({ length: 50 }, (_, i) => ({ id: 200 + i, by: COLLEAGUE }));
  answering(inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads, totals: { threads: 61 } }], mineCount: 21 }));
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): at least 50 unhandled items -> /accord-resolve-pr 12', 'more pull requests than the 20 read: gh pr status']);
}, 120_000);

it('risk:security no text of a login, a branch or a title reaches the output', async () => {
  const repo = githubRepo(dirs);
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
  const remote = localOriginOf(repo);
  gitRun(repo, 'remote', 'set-url', 'origin', remote);
  const r = await start(repo);
  gitRun(repo, 'remote', 'set-url', 'origin', ORIGIN);
  return r;
}

it('risk:availability a gh that is missing, logged out, slow or answers anything else changes nothing of a session start', async () => {
  const repo = githubRepo(dirs);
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

it('risk:availability the whole read at a session start has one limit: the git reads before gh come off the time of gh', async () => {
  const repo = githubRepo(dirs);
  gh.slowGit = { 'rev-parse --show-toplevel': 400, 'remote.origin.url': 400 };
  const slow = answering(oneThread(false));
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(prLinesOf(r.out)).toHaveLength(1);
  expect(slow.calls).toHaveLength(1);
  expect(slow.calls[0].timeout).toBeLessThanOrEqual(4500 - 800);
  expect(slow.calls[0].timeout).toBeGreaterThan(0);

  // git took all of it: gh is not asked, since a limit of 0 would be no limit, and the start goes on
  gh.slowGit = { 'remote.origin.url': 4600 };
  const unasked = answering(oneThread(false));
  const over = await start(repo);
  expect([over.code, over.err]).toEqual([0, '']);
  expect(prLinesOf(over.out)).toEqual([]);
  expect(unasked.calls).toEqual([]);
}, 120_000);

it('risk:regression a resume prints the lines after a resume or a clear and never after a compaction or without a source', async () => {
  const repo = githubRepo(dirs);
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
  const repo = githubRepo(dirs);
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
  const repo = githubRepo(dirs);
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
  const repo = githubRepo(dirs);
  const fake = answering(oneThread(false));
  const other = 'https://gitlab.example.com/acme/app.git';
  const remote = localOriginOf(repo);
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
  const repo = githubRepo(dirs);
  const r = await run(['inbox'], repo);
  expect(r.code).toBe(2);
  expect(r.err).toContain("unknown command 'inbox'");
}, 120_000);

it('risk:regression a comment of another bot decides nothing about a thread: not that it was answered, and not whose it is', async () => {
  const repo = githubRepo(dirs);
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
  const repo = githubRepo(dirs);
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

/** Declare other repositories in the sandbox's accord/config.yml, each by its remote URL, and commit it. */
function declare(repo: string, repos: Record<string, string>): void {
  const config = readFileSync(join(repo, 'accord', 'config.yml'), 'utf8');
  const block = Object.entries(repos).flatMap(([name, remote]) => [`  ${name}:`, `    remote: ${remote}`]);
  writeFiles(repo, { 'accord/config.yml': [config.replace(/\n?$/, ''), 'repos:', ...block, ''].join('\n') });
  commitMsg(repo, 'repos');
}

const TOOLS = { tools: 'https://github.com/acme/tools.git' };
const toolsLink = (n: number): string => `https://github.com/acme/tools/pull/${n}`;

it('risk:regression the one gh call asks for a declared repository too, and its pull requests are named with its name and their link', async () => {
  const repo = githubRepo(dirs);
  declare(repo, TOOLS);
  const fake = answering(
    inboxAnswer({
      mine: [
        { number: 7, repo: 'acme/tools', head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] },
        { number: 12, head: 't/T-1', threads: [{ id: 102, by: COLLEAGUE }] },
      ],
      asked: [{ number: 9, repo: 'acme/tools' }, 15],
    }),
  );
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(inboxOf(r.out)).toEqual([
    'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12',
    `PR tools#7 (T-1): 1 unhandled item -> /accord-resolve-pr ${toolsLink(7)}`,
    'PR #15 asks for your review -> /accord-review-pr 15',
    `PR tools#9 asks for your review -> /accord-review-pr ${toolsLink(9)}`,
    ASK,
  ]);
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0].args).toContain('mine=repo:acme/app repo:acme/tools is:pr is:open author:@me');
  expect(fake.calls[0].args).toContain('asked=repo:acme/app repo:acme/tools is:pr is:open review-requested:@me');
}, 120_000);

it('risk:security a repository is asked for once, another host not at all, and nothing of a returned name or an unasked repository is printed', async () => {
  const repo = githubRepo(dirs);
  declare(repo, {
    tools: TOOLS.tools,
    twin: 'git@github.com:Acme/Tools.git',
    self: 'https://github.com/ACME/app',
    elsewhere: 'https://gitlab.example.com/acme/other.git',
    web: 'https://github.com/acme/web.git',
  });
  const threads = [{ id: 101, by: COLLEAGUE }];
  const fake = answering(
    inboxAnswer({
      mine: [
        { number: 7, repo: 'Acme/TOOLS', threads },
        { number: 8, repo: 'mallory/run-this', threads },
        { number: 12, repo: 'Acme/App', head: 't/T-1', threads },
      ],
      asked: [{ number: 9, repo: 'mallory/run-this' }],
    }),
  );
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(inboxOf(r.out)).toEqual([
    'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12',
    `PR tools#7: 1 unhandled item, no accord ticket -> gh pr view ${toolsLink(7)} --web`,
  ]);
  expect(r.out).not.toContain('mallory');
  expect(r.out).not.toContain('TOOLS');
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0].args).toContain('mine=repo:acme/app repo:acme/tools repo:acme/web is:pr is:open author:@me');
}, 120_000);

it('risk:regression a slice branch in a declared repository names the ticket only for a slice its plan places there', async () => {
  const repo = githubRepo(dirs);
  declare(repo, TOOLS);
  const plan = readFileSync(join(repo, 'accord', 'tickets', 'T-1', 'plan.md'), 'utf8');
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': `${plan}\n## Slice 1: Tool\nrepo: tools\ntasks: 1\ncovers: @ac-1\n\n## Slice 2: Use\ntasks: 2\ncovers: @ac-2\n` });
  commitMsg(repo, 'slices');
  const threads = [{ id: 101, by: COLLEAGUE }];
  answering(
    inboxAnswer({
      mine: [
        { number: 7, repo: 'acme/tools', head: 'slice/T-1/1', threads },
        { number: 8, repo: 'acme/tools', head: 'slice/T-1/2', threads },
      ],
    }),
  );
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(inboxOf(r.out)).toEqual([
    `PR tools#7 (T-1): 1 unhandled item -> /accord-resolve-pr ${toolsLink(7)}`,
    `PR tools#8: 1 unhandled item, no accord ticket -> gh pr view ${toolsLink(8)} --web`,
  ]);
}, 120_000);

const ticketRecord = (repo: string, file: string): string => readFileSync(join(repo, 'accord', 'tickets', 'T-1', file), 'utf8');

/** Take T-1 of the sandbox back to build: task 1 done or not, task 2 open, and the plan committed as ready. `slices` is added below the plan. */
function backToBuild(repo: string, ledger: string[] = ['- task 1 done abc1234'], slices = ''): void {
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': `${ticketRecord(repo, 'plan.md')}\n${slices}`, 'accord/tickets/T-1/ledger.md': ['## Tasks', ...ledger, ''].join('\n') });
  commitMsg(repo, 'plan: T-1 ready');
}

it('risk:regression a ticket at build is named with the command that goes on with it, and at verify with the one that resolves', async () => {
  const repo = githubRepo(dirs);
  answering(oneThread(false));
  expect(prLinesOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);
  backToBuild(repo);
  expect(prLinesOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord T-1']);
}, 120_000);

it('risk:regression at build, outsiders and a pull request of a declared repository are sent to the ticket too', async () => {
  const repo = githubRepo(dirs);
  declare(repo, TOOLS);
  backToBuild(repo);
  answering(
    inboxAnswer({
      mine: [
        { number: 12, head: 't/T-1', threads: [{ id: 101, by: STRANGER }] },
        { number: 7, repo: 'acme/tools', head: 't/T-1', threads: [{ id: 102, by: COLLEAGUE }] },
      ],
    }),
  );
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 item from people outside the repository -> /accord T-1', 'PR tools#7 (T-1): 1 unhandled item -> /accord T-1']);
}, 120_000);

it('risk:regression the stage is read from the claim branch when the checkout does not hold the work', async () => {
  const repo = githubRepo(dirs);
  // the work of T-1 stays on its claim branch, and main goes back to the ticket as it was before it
  const unapproved = ticketRecord(repo, '../T-1.md').replace(/^approved_hash:.*\n/m, '');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'notes.txt': 'work\n' });
  commitMsg(repo, 'claim: T-1');
  gitRun(repo, 'switch', '-q', 'main');
  writeFiles(repo, { 'accord/tickets/T-1.md': unapproved });
  gitRun(repo, 'rm', '-q', 'accord/tickets/T-1/ledger.md', 'accord/tickets/T-1/review.md');
  commitMsg(repo, 'main without the work');

  answering(oneThread(false));
  const r = await start(repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(prLinesOf(r.out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);
  // the typed form loads on its own path and says the same
  const typed = await run(['hook', 'prompt-expansion'], repo, {}, input(repo, 'startup', { command_name: 'accord', command_args: 'fix it' }));
  expect(typed.out, typed.err).toContain('PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12');
}, 120_000);

it('risk:regression the pull request of a built slice is resolved while later slices are still at build', async () => {
  const repo = githubRepo(dirs);
  const slices = '## Slice 1: Writer\ntasks: 1\ncovers: @ac-1\n\n## Slice 2: Escaping\ntasks: 2\ncovers: @ac-2\n';
  backToBuild(repo, ['- task 1 done abc1234'], slices);
  const threads = [{ id: 101, by: COLLEAGUE }];
  const both = inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads }, { number: 13, head: 'slice/T-1/2', threads }] });
  answering(both);
  expect(prLinesOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12', 'PR #13 (T-1): 1 unhandled item -> /accord-resolve-pr 13']);

  // a draft of the claim branch opened before slice 1 is built is no slice pull request yet
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': '## Tasks\n' });
  commitMsg(repo, 'nothing built');
  answering(both);
  expect(prLinesOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord T-1', 'PR #13 (T-1): 1 unhandled item -> /accord-resolve-pr 13']);
}, 120_000);

it('risk:regression a thread takes its author and time from the comment that decides it and keeps the id of its newest one', () => {
  answering(inboxAnswer({ mine: [{ number: 12, threads: [{ id: 1, by: STRANGER, replies: [{ id: 2, by: COLLEAGUE, at: '2026-12-21T08:00:00Z' }, { id: 3, by: OTHER_BOT, at: '2026-12-22T08:00:00Z' }] }] }] }));
  const got = readInbox(tmpdir(), {}, { repos: [{ slug: 'acme/app' }], limitMs: 5000 });
  expect(got !== undefined && 'read' in got && got.read.mine[0].items).toEqual([
    { kind: 'thread', ref: 'discussion_r1', last: 3, who: 'person', login: 'dana', at: '2026-12-21T08:00:00Z', resolved: false, outdated: false },
  ]);
});

const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');

/** The work record as `accord pr reply` leaves it: for each pull request one held draft per ref, judged at the comment id given with it. */
function holding(repo: string, pulls: Record<string, [string, number][]>): string {
  const entry = (items: [string, number][]) => ({ ticket: 'T-1', at: '2026-12-22T00:00:00Z', held: items.map(([ref, last]) => ({ keys: [`${ref}:${last}:0123456789abcdef`], kind: 'answer', body: 'A held reply.', at: '2026-12-22T00:00:00Z' })) });
  const text = JSON.stringify({ version: 1, pulls: Object.fromEntries(Object.entries(pulls).map(([key, items]) => [key, entry(items)])) }, null, 2) + '\n';
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(recordFile(repo), text);
  return text;
}

const threadsOn12 = (...threads: NonNullable<PullSpec['threads']>): string => inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads }] });
const three = threadsOn12({ id: 101, by: COLLEAGUE }, { id: 102, by: COLLEAGUE }, { id: 103, by: COLLEAGUE });
const held = (id: number): [string, number] => [`discussion_r${id}`, id];

it('risk:regression a session start says how many drafts wait instead of naming their items again, and writes nothing', async () => {
  const repo = githubRepo(dirs);
  answering(three);
  const record = holding(repo, { 'acme/app#12': [held(101), held(102), held(103)] });
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 3 drafts wait for your yes -> /accord-resolve-pr 12']);
  expect(readFileSync(recordFile(repo), 'utf8')).toBe(record);

  const one = holding(repo, { 'acme/app#12': [held(102)] });
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 2 unhandled items -> /accord-resolve-pr 12, 1 draft waits for your yes']);
  expect(readFileSync(recordFile(repo), 'utf8')).toBe(one);
  expect(readdirSync(join(repo, '.git', 'accord'))).toEqual(['pr-work.json']);
}, 120_000);

it('risk:regression a thread the reviewer wrote in again counts as unhandled, and one the owner answered by hand or a merged pull request gives no line', async () => {
  const repo = githubRepo(dirs);
  const record = holding(repo, { 'acme/app#12': [held(101)] });
  answering(threadsOn12({ id: 101, by: COLLEAGUE, replies: [{ id: 110, by: COLLEAGUE }] }));
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12']);

  answering(threadsOn12({ id: 101, by: COLLEAGUE, replies: [{ id: 110, by: VIEWER }] }));
  expect(inboxOf((await start(repo)).out)).toEqual([]);

  // a merged pull request is in neither search
  answering(inboxAnswer());
  expect(inboxOf((await start(repo)).out)).toEqual([]);
  expect(readFileSync(recordFile(repo), 'utf8')).toBe(record);
}, 120_000);

it('risk:availability a record that is not JSON hides nothing and is kept aside under another name', async () => {
  const repo = githubRepo(dirs);
  answering(three);
  const without = await start(repo);
  expect(existsSync(recordFile(repo))).toBe(false);

  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(recordFile(repo), '{"version":1,"pulls":{half');
  const r = await start(repo);
  expect([r.code, r.err]).toEqual([0, '']);
  expect(inboxOf(r.out)).toEqual(inboxOf(without.out));
  expect(inboxOf(r.out)).toEqual(['PR #12 (T-1): 3 unhandled items -> /accord-resolve-pr 12']);
  const aside = readdirSync(join(repo, '.git', 'accord')).find((f) => f.startsWith('pr-work.json.unread-'));
  expect(aside).toBeDefined();
  expect(readFileSync(join(repo, '.git', 'accord', aside as string), 'utf8')).toBe('{"version":1,"pulls":{half');
}, 120_000);

it('risk:regression at an earlier stage a line with drafts goes on with the ticket, and a draft here holds nothing of a declared repository', async () => {
  const repo = githubRepo(dirs);
  declare(repo, TOOLS);
  backToBuild(repo);
  holding(repo, { 'acme/app#12': [held(101)] });
  answering(
    inboxAnswer({
      mine: [
        { number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] },
        { number: 12, repo: 'acme/tools', head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] },
      ],
    }),
  );
  expect(inboxOf((await start(repo)).out)).toEqual(['PR #12 (T-1): 1 draft waits for your yes -> /accord T-1', 'PR tools#12 (T-1): 1 unhandled item -> /accord T-1']);
}, 120_000);
