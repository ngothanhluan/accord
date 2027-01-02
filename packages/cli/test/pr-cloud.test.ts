// A Claude Code cloud session is refused every GraphQL call, with an answer that says GraphQL is not available from Claude Code sessions. The pull requests that wait, their feedback, the check of a fix commit and the reply go over REST there. `gh` is intercepted (a recorded argument array, never a
// spawn); git stays real in temporary sandboxes.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inboxLines, itemMark, startLine } from '@accord-dev/accord-core';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { readInbox } from '../src/load/pr-inbox.js';
import { fakeFeedbackGh, feedbackAnswers, POSTER, withoutGraphql } from './helpers/gh-feedback.js';
import type { Endpoint, FeedbackSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, ghFailed, ghTimedOut, githubRepo, inboxAnswer, REFUSAL, restGh, STRANGER, VIEWER } from './helpers/gh-inbox.js';
import type { Account, InboxSpec } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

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

  // a declared repository whose list did not come in the time is named, and this repository stays read
  rest(ONE, { fail: (path) => (path.startsWith('repos/acme/lib/') ? ghTimedOut() : undefined) });
  const declared = readInbox('.', {}, { repos: [{ slug: 'acme/app' }, { slug: 'acme/lib', name: 'lib' }], limitMs: 10_000 });
  expect(declared !== undefined && 'read' in declared && inboxLines(declared.read, () => ({}))).toEqual(['PR #12: 1 unhandled item, no accord ticket -> gh pr view 12 --web', 'not read: repository lib']);

  // control: any other failure of a list is a failed read, since half a list is never taken for a quiet one
  rest(three, { fail: (path) => (path === 'repos/acme/app/pulls/2/comments' ? ghFailed('gh: Server Error (HTTP 500)\n') : undefined) });
  const failed = readInbox('.', {}, { repos: [{ slug: 'acme/app' }], limitMs: 10_000 });
  expect(failed !== undefined && 'failed' in failed).toBe(true);
});

// the proxy of a cloud session serves only the repositories attached to it: the words a refused one is documented to start with and to hold
const UNATTACHED = ghFailed('gh: GitHub access to acme/lib is not enabled for this session (HTTP 403)\n');
const DECLARED = CONFIG + 'repos:\n  lib:\n    remote: https://github.com/acme/lib.git\n  web:\n    remote: https://github.com/acme/web.git\n';

const three: InboxSpec = {
  mine: [
    { number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] },
    { number: 3, repo: 'acme/lib', comments: [{ id: 103, by: COLLEAGUE }] },
    { number: 5, repo: 'acme/web', comments: [{ id: 105, by: COLLEAGUE }] },
  ],
};

it('risk:availability a declared repository that is refused is named as not read, and the other lines and the start line stay', async () => {
  const repo = githubRepo(dirs);
  writeFiles(repo, { 'accord/config.yml': DECLARED });
  rest(three, { fail: (path) => (path.startsWith('repos/acme/lib/') ? UNATTACHED : undefined) });
  const r = await start(repo, { CLAUDE_CODE_SESSION_ID: 's-1', CLAUDE_PID: String(process.pid) });

  expect(r.code, r.out + r.err).toBe(0);
  expect(inboxOf(r.out)).toEqual([
    'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12',
    'PR web#5: 1 unhandled item, no accord ticket -> gh pr view https://github.com/acme/web/pull/5 --web',
    'not read: repository lib',
    startLine(12, 'T-1'),
  ]);
}, 120_000);

it('risk:availability a refused feedback read of a declared repository names that pull request, and a refusal on this repository stays a failed read', () => {
  const repos = [{ slug: 'acme/app' }, { slug: 'acme/lib', name: 'lib' }, { slug: 'acme/web', name: 'web' }];
  const read = (refused: string) => {
    rest(three, { fail: (path) => (path.startsWith(refused) ? UNATTACHED : undefined) });
    return readInbox('.', {}, { repos, limitMs: 10_000 });
  };
  const got = read('repos/acme/lib/pulls/3/');
  expect(got !== undefined && 'read' in got && [got.read.mine.map((p) => p.number), got.read.unread?.map((p) => [p.repo, p.number])]).toEqual([[12, 5], [['lib', 3]]]);

  for (const own of ['repos/acme/app/pulls?', 'repos/acme/app/pulls/12/']) {
    const failed = read(own);
    expect(failed !== undefined && 'failed' in failed, own).toBe(true);
  }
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

const LEDGER = 'accord/tickets/T-1/ledger.md';
const LINK = 'https://github.com/acme/app/pull/12#discussion_r101';
const LEFT = `left open: ${LINK}: threads cannot be resolved without GraphQL`;
const THREAD: FeedbackSpec = { inline: [{ id: 101, by: COLLEAGUE, body: 'off by one' }] };
const KEY = `discussion_r101:101:${itemMark([{ id: 101, body: 'off by one' }])}`;

/** A fake of the feedback reads with GraphQL refused; `more` puts another answer in place of one read. */
function refused(spec: FeedbackSpec, more: Partial<Record<Endpoint, string | Error>> = {}): ReturnType<typeof fakeFeedbackGh> {
  const fake = fakeFeedbackGh({ ...withoutGraphql(feedbackAnswers(spec)), ...more });
  gh.answer = fake.answer;
  return fake;
}

const record = (repo: string): { selves?: string[]; pulls: Record<string, { held: unknown[] }> } => JSON.parse(readFileSync(join(repo, '.git', 'accord', 'pr-work.json'), 'utf8'));

it('risk:regression without GraphQL accord pr feedback writes everything it reads over REST, and each thread is unknown', async () => {
  const repo = githubRepo(dirs);
  const spec: FeedbackSpec = { ...THREAD, reviews: [{ id: 7, by: COLLEAGUE, body: 'two things', state: 'CHANGES_REQUESTED' }], comments: [{ id: 8, by: STRANGER, body: 'a typo' }], threads: [{ first: 101, resolved: true }] };
  refused(spec);
  const r = await run(['pr', 'feedback', '12', '--out', 'f.md'], repo);

  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('items: 3 unhandled, 0 handled\nthreads: states not readable here\n');
  expect(r.out).toContain('changes requested by dana');
  const file = readFileSync(join(repo, '.accord-reports', '_diff', 'f.md'), 'utf8');
  expect(file).toContain('## item 3: discussion_r101 (thread, unknown, person, unhandled)');
  expect(file).toContain('> off by one');
  expect(file).toContain('> a typo');
  expect(file).not.toMatch(/\(thread, (open|resolved|outdated),/);

  // the read of a run nobody typed goes the same way
  refused(spec);
  const unasked = await run(['pr', 'feedback', '12', '--out', 'u.md', '--unasked'], repo);
  expect(unasked.code, unasked.out + unasked.err).toBe(0);
  expect(unasked.out).toContain('not for this run: 1 item from people outside the repository\nthreads: states not readable here\n');

  // no thread at all is known from REST alone
  refused({ comments: [{ id: 8, by: COLLEAGUE }] });
  expect((await run(['pr', 'feedback', '12', '--out', 'n.md'], repo)).out).toContain('threads: none');
}, 120_000);

it('risk:regression a refused gh api user is gone on without only where GraphQL is refused too', async () => {
  const repo = githubRepo(dirs);
  refused(THREAD, { user: NO_USER });
  const cloud = await run(['pr', 'feedback', '12', '--out', 'f.md'], repo);
  expect(cloud.code, cloud.out + cloud.err).toBe(0);
  expect(cloud.out).toContain('items: 1 unhandled, 0 handled');

  gh.answer = fakeFeedbackGh({ ...feedbackAnswers(THREAD), user: NO_USER }).answer;
  const machine = await run(['pr', 'feedback', '12', '--out', 'm.md'], repo);
  expect([machine.code, machine.out]).toEqual([2, 'pr feedback: not read (gh: Resource not accessible by integration (HTTP 403))\n']);
}, 120_000);

/** T-1's claim branch with one fix commit, on a repository whose default branch sets `level`. */
function fixed(level: 'draft' | 'auto' = 'auto'): { repo: string; sha: string } {
  const repo = githubRepo(dirs);
  writeFiles(repo, { 'accord/config.yml': CONFIG + `  post: ${level}\n  resolve: on\n` });
  commitMsg(repo, 'set the review keys');
  gitRun(repo, 'push', '-q', 'origin', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  return { repo, sha: commitMsg(repo, 'fix: write the second value') };
}

interface Refs {
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  baseRefOid: string;
}

/** The two answers of a check of a fix commit: `gh pr view` refused, and the pull request over REST; `commented` is the commit the comment was made on. */
function refsOver(refs: Refs, commented: string): string[][] {
  const calls: string[][] = [];
  gh.answer = (args) => {
    calls.push(args);
    if (args[0] === 'pr') return ghFailed('HTTP 403: GitHub GraphQL is not available from Claude Code sessions (https://api.github.com/graphql)\n');
    if (args[1] === 'repos/acme/app/pulls/12') return JSON.stringify(refs) + '\n';
    return JSON.stringify({ original_commit_id: commented });
  };
  return calls;
}

const threadFix = (repo: string, commit: string) => run(['pr', 'thread-fix', 'T-1', '--pr', '12', '--thread', LINK, '--commit', commit], repo);

it('risk:regression without GraphQL accord pr thread-fix reads the four refs over REST and makes every refusal on them', async () => {
  const { repo, sha } = fixed();
  const main = gitRun(repo, 'rev-parse', 'main').trim();
  const refs: Refs = { headRefName: 't/T-1', headRefOid: sha, baseRefName: 'main', baseRefOid: main };
  const before = readFileSync(join(repo, LEDGER), 'utf8');
  const cases: [string, Refs, string, string, string][] = [
    ['not on the branch', { ...refs, headRefOid: main }, sha, main, 'is not on t/T-1, the branch of pull request #12'],
    ['on the default branch', refs, main, main, 'is already on the default branch'],
    ['in the base of a stacked pull request', { ...refs, baseRefName: 'slice/T-1/9', baseRefOid: sha }, sha, main, 'is already on slice/T-1/9'],
    ['the commit the comment was made on', refs, sha, sha, 'is the commit the comment was made on'],
  ];
  for (const [name, answer, commit, commented, why] of cases) {
    refsOver(answer, commented);
    const r = await threadFix(repo, commit);
    expect(r.code, name + r.out + r.err).toBe(1);
    expect(r.out, name).toContain(why);
    expect(readFileSync(join(repo, LEDGER), 'utf8'), name).toBe(before);
  }

  const calls = refsOver(refs, main);
  const r = await threadFix(repo, sha);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`thread-fix: recorded #12 discussion_r101: fixed in ${sha.slice(0, 12)} on t/T-1`);
  expect(calls.map((a) => a.slice(0, 2).join(' '))).toEqual(['pr view', 'api repos/acme/app/pulls/12', 'api repos/acme/app/pulls/comments/101']);

  // control: a failure that is no refusal of GraphQL starts no REST read
  const others: string[][] = [];
  gh.answer = (args) => {
    others.push(args);
    return ghFailed('HTTP 403: Resource not accessible by integration (https://api.github.com/graphql)\n');
  };
  const denied = await threadFix(repo, sha);
  expect([denied.code, others.length], denied.out + denied.err).toEqual([2, 1]);
  expect(denied.out).toContain('thread-fix: unavailable:');
}, 300_000);

function bodyFile(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-cloud-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, text);
  return file;
}

const reply = (repo: string, sha: string) => run(['pr', 'reply', 'T-1', '--pr', '12', '--item', KEY, '--kind', 'fixed', '--body', bodyFile(`Fixed in ${sha.slice(0, 12)}.\n`), '--commit', sha], repo);

/** The fix commit with its `accord pr thread-fix` line, which a fixed reply rests on. */
async function recorded(level: 'draft' | 'auto'): Promise<{ repo: string; sha: string }> {
  const s = fixed(level);
  refsOver({ headRefName: 't/T-1', headRefOid: s.sha, baseRefName: 'main', baseRefOid: gitRun(s.repo, 'rev-parse', 'main').trim() }, gitRun(s.repo, 'rev-parse', 'main').trim());
  const r = await threadFix(s.repo, s.sha);
  expect(r.code, r.out + r.err).toBe(0);
  commitMsg(s.repo, 'record the fixed answer');
  return s;
}

const mutations = (calls: string[][]): string[][] => calls.filter((a) => a.some((x) => x.startsWith('query=mutation')));

it('risk:regression without GraphQL a reply at auto is posted, its thread is left open, and the account that posted it counts as the owner’s side', async () => {
  const { repo, sha } = await recorded('auto');
  const fake = refused(THREAD);
  const r = await reply(repo, sha);

  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe(`posted: ${LINK.replace('101', '555')}\n${LEFT}\n`);
  expect(mutations(fake.calls)).toEqual([]);
  expect(fake.writes.map((w) => w.args.at(-1))).toEqual(['.id, .user.login']);
  expect(record(repo).selves).toEqual([POSTER]);

  // the next reads take that account's comment for the owner's own, in the feedback file and in the lines
  const poster: Account = { login: 'claude', type: 'Bot' };
  refused({ inline: [...THREAD.inline!, { id: 555, by: { login: POSTER, type: 'Bot' }, replyTo: 101 }] });
  expect((await run(['pr', 'feedback', '12', '--out', 'f.md'], repo)).out).toContain('items: 0 unhandled, 1 handled');
  rest({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE, replies: [{ id: 555, by: poster }] }] }] });
  const got = readInbox(repo, {}, { repos: [{ slug: 'acme/app' }], limitMs: 5000 });
  expect(got !== undefined && 'read' in got && got.read.mine[0].items.map((i) => i.who)).toEqual(['self']);
}, 300_000);

it('risk:regression without GraphQL a held reply and its later send say that the thread stays open', async () => {
  const { repo, sha } = await recorded('draft');
  refused(THREAD);
  const held = await reply(repo, sha);
  expect(held.code, held.out + held.err).toBe(0);
  expect(held.out.split('\n')[0]).toContain(`held: ${KEY} (`);
  expect(held.out).toContain(LEFT);

  refused(THREAD);
  const list = await run(['pr', 'reply', 'T-1', '--pr', '12', '--held'], repo);
  expect(list.out, list.out + list.err).toContain(`held: 1 fixed ${LINK}`);

  const fake = refused(THREAD);
  const sent = await run(['pr', 'reply', 'T-1', '--pr', '12', '--held', '--owner-yes'], repo);
  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(sent.out).toBe(`posted: ${LINK.replace('101', '555')}\n${LEFT}\n`);
  expect(mutations(fake.calls)).toEqual([]);
  expect(record(repo)).toEqual({ version: 1, pulls: {}, selves: [POSTER] });
}, 300_000);
