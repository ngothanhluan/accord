// The resolve step of `accord pr reply`: after a posted reply the thread is read again, core's resolveRule is asked, and a thread that stays open says why. `gh` is intercepted as in pr-reply.test.ts, and the fake
// thread grows by what is posted into it, so the second read sees the reply as GitHub would.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { itemMark, recordThreadAnswer } from '@accord-dev/accord-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { fakeFeedbackGh, feedbackAnswers } from './helpers/gh-feedback.js';
import type { FeedbackSpec, InlineSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, ghFailed, githubRepo, VIEWER } from './helpers/gh-inbox.js';
import type { Account } from './helpers/gh-inbox.js';
import { claimedUnder, cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
beforeEach(() => {
  gh.answer = () => '';
});
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LEDGER = 'accord/tickets/T-1/ledger.md';
const LINK = 'https://github.com/acme/app/pull/12#discussion_r';
const REPLIES = 'repos/acme/app/pulls/12/comments/101/replies';
const ONE_THREAD: FeedbackSpec = { inline: [{ id: 101, by: COLLEAGUE, body: 'off by one' }] };
const KEY = `discussion_r101:101:${itemMark([{ id: 101, body: 'off by one' }])}`;

interface Fake {
  /** Every call, in order. */
  calls: string[][];
  /** The calls that resolve a thread. */
  resolves: () => string[][];
}

interface Script {
  /** What the resolve call answers; left out, GitHub resolves the thread. */
  resolve?: () => string | Error;
  /** Comments that stand in the thread after the reply, beside it. */
  beside?: InlineSpec[];
  /** The comments of the thread as they stand once the reply was posted, where somebody changed them meanwhile. */
  after?: InlineSpec[];
  /** The read of the thread states fails once the reply was posted. */
  noStates?: boolean;
}

const isResolve = (args: string[]): boolean => args.some((a) => a.startsWith('query=mutation'));

/** A fake GitHub whose thread holds the reply once it was posted. */
function answering(spec: FeedbackSpec, script: Script = {}): Fake {
  const calls: string[][] = [];
  let replies = feedbackAnswers(spec);
  let posted = false;
  gh.answer = (args) => {
    calls.push(args);
    if (isResolve(args)) return script.resolve === undefined ? 'true\n' : script.resolve();
    if (posted && script.noStates === true && args[1] === 'graphql') return ghFailed('GraphQL: Resource not accessible by integration\n');
    const fake = fakeFeedbackGh(replies, (write) => {
      posted = true;
      const reply: InlineSpec = { id: 555, by: VIEWER, replyTo: 101, body: write.body };
      replies = feedbackAnswers({ ...spec, inline: [...(script.after ?? spec.inline ?? []), reply, ...(script.beside ?? [])] });
      return '555\n';
    });
    return fake.answer(args);
  };
  return { calls, resolves: () => calls.filter(isResolve) };
}

interface Options {
  level?: 'draft' | 'auto';
  resolve?: 'on';
  /** The version the ticket was claimed under, for one from before the record of a fix. */
  claimed?: string;
}

interface Sandbox {
  repo: string;
  sha: string;
}

/** The repository of the fake GitHub with the review keys on its default branch, on T-1's claim branch with one fix commit and its `accord pr thread-fix` line for the thread on pull request 12. */
function sandbox({ level = 'auto', resolve, claimed }: Options = {}): Sandbox {
  const repo = githubRepo(dirs);
  writeFiles(repo, { 'accord/config.yml': CONFIG + `  post: ${level}\n` + (resolve === undefined ? '' : `  resolve: ${resolve}\n`) });
  commitMsg(repo, 'set the review keys');
  gitRun(repo, 'push', '-q', 'origin', 'main');
  if (claimed !== undefined) {
    claimedUnder(repo, claimed);
    commitMsg(repo, 'upgrade the pin');
    gitRun(repo, 'push', '-q', 'origin', 'main');
  }
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  const sha = commitMsg(repo, 'fix: write the second value');
  if (claimed === undefined) {
    const ledger = readFileSync(join(repo, LEDGER), 'utf8');
    writeFiles(repo, { [LEDGER]: recordThreadAnswer(ledger, { pr: 12, ref: 'discussion_r101', sha: sha.slice(0, 12), branch: 't/T-1' }) as string });
    commitMsg(repo, 'record the fixed answer');
  }
  return { repo, sha };
}

function bodyFile(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-reply-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, text);
  return file;
}

const reply = (s: Sandbox, kind: string, more: string[] = [], key = KEY) =>
  run(['pr', 'reply', 'T-1', '--pr', '12', '--item', key, '--kind', kind, '--body', bodyFile(kind === 'fixed' ? `Fixed in ${s.sha.slice(0, 12)}.\n` : 'Not here.\n'), ...(kind === 'fixed' ? ['--commit', s.sha] : []), ...more], s.repo);

/** What a call does, short enough to list in order. */
const what = (args: string[]): string => (isResolve(args) ? 'resolve' : args.includes('--method') ? `POST ${args[1]}` : args[1]);
const READ = ['user', 'repos/acme/app/pulls/12', 'repos/acme/app/pulls/12/reviews', 'repos/acme/app/pulls/12/comments', 'repos/acme/app/issues/12/comments', 'graphql'];

it('risk:regression with review.resolve on, a posted fixed reply to a person is followed by one resolve of that thread', async () => {
  const s = sandbox({ resolve: 'on' });
  const fake = answering(ONE_THREAD);

  const r = await reply(s, 'fixed');

  expect([r.code, r.err, r.out]).toEqual([0, '', `posted: ${LINK}555\nresolved: ${LINK}101\n`]);
  expect(fake.calls.map(what)).toEqual([...READ, `POST ${REPLIES}`, ...READ, 'resolve']);
  const [call] = fake.resolves();
  expect(call).toEqual(['api', 'graphql', '-f', 'id=PRRT_101', '-f', 'query=mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}', '--jq', '.data.resolveReviewThread.thread.isResolved']);
}, 300_000);

interface Row {
  name: string;
  options: Options;
  spec?: FeedbackSpec;
  script?: Script;
  kind?: string;
  /** The owner's yes, for a text that never goes out without it. */
  yes?: boolean;
  why: string;
}

const COPILOT: Account = { login: 'copilot-pull-request-reviewer', type: 'Bot' };
const NOT_POSTED = 'the reply was not posted';
const NEWER = 'the thread has a newer comment than the reply';
const EDITED = 'a comment of the thread was changed since it was read';
const ON: Options = { resolve: 'on' };
const LATER = '2026-12-21T10:00:00Z';

const ROWS: Row[] = [
  { name: 'the switch is off', options: {}, why: 'review.resolve is off' },
  { name: 'the reply declines', options: ON, kind: 'declined', yes: true, why: 'only a thread with a fixed reply is resolved' },
  { name: 'the reply asks', options: ON, kind: 'question', yes: true, why: 'only a thread with a fixed reply is resolved' },
  { name: 'the reply answers a question', options: ON, kind: 'answer', yes: true, why: 'only a thread with a fixed reply is resolved' },
  { name: 'the reply was held', options: { resolve: 'on', level: 'draft' }, why: NOT_POSTED },
  { name: 'a comment came after the posted reply', options: ON, script: { beside: [{ id: 600, by: COLLEAGUE, replyTo: 101, at: LATER, body: 'still wrong' }] }, why: NEWER },
  { name: 'a comment came between the read and the post', options: ON, script: { beside: [{ id: 300, by: COLLEAGUE, replyTo: 101, body: 'and this' }] }, why: NEWER },
  { name: 'the judged comment was edited after the reply was sent', options: ON, script: { after: [{ id: 101, by: COLLEAGUE, body: 'off by one, and drop the file' }] }, why: EDITED },
  { name: 'the judged comment was deleted after the reply was sent', options: ON, script: { after: [] }, why: 'no state was read for this thread' },
  { name: 'this account may not resolve it', options: ON, spec: { ...ONE_THREAD, threads: [{ first: 101, canResolve: false }] }, why: 'GitHub says this account may not resolve it' },
  { name: 'the thread is Copilot’s, outside a loop', options: ON, spec: { inline: [{ id: 101, by: COPILOT, body: 'off by one' }] }, why: "outside a loop only a person's thread is resolved" },
  { name: 'the ticket is from before the record of a fix', options: { resolve: 'on', claimed: '0.33.0' }, yes: true, why: 'accord has no record of the fix' },
  { name: 'no thread states could be read after the post', options: ON, script: { noStates: true }, why: 'the thread states could not be read: GraphQL: Resource not accessible by integration' },
  { name: 'no state was read for this thread', options: ON, spec: { ...ONE_THREAD, threads: [] }, why: 'no state was read for this thread' },
];

it.each(ROWS)('risk:consent the thread is left open when $name', async ({ options, spec = ONE_THREAD, script, kind = 'fixed', yes, why }) => {
  const s = sandbox(options);
  const fake = answering(spec, script);

  const r = await reply(s, kind, yes === true ? ['--owner-yes'] : []);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out.split('\n').slice(1)).toEqual([`left open: ${LINK}101: ${why}`, '']);
  expect(fake.resolves()).toEqual([]);
}, 300_000);

it('risk:regression a thread that is resolved already is said to be, and is not resolved again', async () => {
  const s = sandbox(ON);
  const fake = answering({ ...ONE_THREAD, threads: [{ first: 101, resolved: true, canResolve: false }] });

  const r = await reply(s, 'fixed');

  expect([r.code, r.out]).toEqual([0, `posted: ${LINK}555\nresolved: ${LINK}101 (already)\n`]);
  expect(fake.resolves()).toEqual([]);
}, 300_000);

it('risk:regression a refused resolve leaves the reply standing, and the same command again posts nothing and resolves', async () => {
  const s = sandbox(ON);
  let refuse = true;
  const fake = answering(ONE_THREAD, { resolve: () => (refuse ? ghFailed('GraphQL: Resource not accessible (resolveReviewThread)\nmore\n') : 'true\n') });

  const first = await reply(s, 'fixed');
  expect([first.code, first.out]).toEqual([0, `posted: ${LINK}555\nleft open: ${LINK}101: GraphQL: Resource not accessible (resolveReviewThread)\n`]);

  refuse = false;
  const again = await reply(s, 'fixed');
  expect([again.code, again.out]).toEqual([0, `already posted: ${LINK}555\nresolved: ${LINK}101\n`]);
  expect(fake.calls.filter((a) => a.includes('--method'))).toHaveLength(1);
  expect(fake.resolves()).toHaveLength(2);
}, 300_000);

it('risk:consent the same command again leaves the thread open when somebody wrote after the reply', async () => {
  const s = sandbox(ON);
  const fake = answering({ inline: [...(ONE_THREAD.inline ?? []), { id: 555, by: VIEWER, replyTo: 101, body: `Fixed in ${s.sha.slice(0, 12)}.` }, { id: 600, by: COLLEAGUE, replyTo: 101, at: LATER, body: 'still wrong' }] });

  const r = await reply(s, 'fixed');

  expect([r.code, r.out]).toEqual([0, `already posted: ${LINK}555\nleft open: ${LINK}101: ${NEWER}\n`]);
  expect(fake.resolves()).toEqual([]);
}, 300_000);

it('risk:consent the same command again leaves the thread open when a comment that was judged has been edited since', async () => {
  const s = sandbox(ON);
  const first = answering(ONE_THREAD, { resolve: () => ghFailed('HTTP 502: Bad Gateway\n') });
  expect((await reply(s, 'fixed')).out).toContain('left open: ');
  expect(first.resolves()).toHaveLength(1);

  const again = answering({ inline: [{ id: 101, by: COLLEAGUE, body: 'off by two' }, { id: 555, by: VIEWER, replyTo: 101, body: `Fixed in ${s.sha.slice(0, 12)}.` }] });
  const r = await reply(s, 'fixed');

  expect([r.code, r.out]).toEqual([0, `already posted: ${LINK}555\nleft open: ${LINK}101: ${EDITED}\n`]);
  expect(again.resolves()).toEqual([]);
}, 300_000);

it('risk:regression a held reply sent later with the yes resolves by the same rule', async () => {
  const s = sandbox({ resolve: 'on', level: 'draft' });
  const fake = answering(ONE_THREAD);
  expect((await reply(s, 'fixed')).out).toContain(`left open: ${LINK}101: ${NOT_POSTED}\n`);

  const r = await run(['pr', 'reply', 'T-1', '--pr', '12', '--held', '--owner-yes'], s.repo);

  expect([r.code, r.out]).toEqual([0, `posted: ${LINK}555\nresolved: ${LINK}101\n`]);
  expect(fake.resolves()).toHaveLength(1);
}, 300_000);

it('risk:regression a reply on the conversation says nothing about a thread', async () => {
  const s = sandbox(ON);
  const fake = answering({ comments: [{ id: 900, by: COLLEAGUE, body: 'and the docs?' }] });
  const key = `issuecomment-900:900:${itemMark([{ id: 900, body: 'and the docs?' }])}`;

  const r = await reply(s, 'answer', ['--owner-yes'], key);

  expect([r.code, r.out]).toEqual([0, 'posted: https://github.com/acme/app/pull/12#issuecomment-555\n']);
  expect(fake.resolves()).toEqual([]);
}, 300_000);
