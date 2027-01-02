// `accord pr reply --discard` takes out a held reply the owner rejects and says what it took out. No line names what it answered until somebody writes there again. `gh` is intercepted (a recorded argument
// array, never a spawn); git stays real in temporary sandboxes.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { itemMark } from '@accord-dev/accord-core';
import { afterEach, expect, it, vi } from 'vitest';
import { fakeFeedbackGh, feedbackAnswers } from './helpers/gh-feedback.js';
import type { FeedbackSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, githubRepo, inboxAnswer } from './helpers/gh-inbox.js';
import type { ThreadSpec } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
afterEach(() => {
  gh.answer = () => '';
  gh.calls.length = 0;
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LINK = 'https://github.com/acme/app/pull/12#discussion_r';
const TWO: FeedbackSpec = { inline: [{ id: 101, by: COLLEAGUE, body: 'off by one' }, { id: 201, by: COLLEAGUE, body: 'and this' }] };
const key = (id: number, body: string): string => `discussion_r${id}:${id}:${itemMark([{ id, body }])}`;
const KEY = key(101, 'off by one');
const KEY2 = key(201, 'and this');

function sandbox(): string {
  const repo = githubRepo(dirs);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  commitMsg(repo, 'fix: write the second value');
  return repo;
}

const answering = (spec: FeedbackSpec = TWO): ReturnType<typeof fakeFeedbackGh> => {
  const fake = fakeFeedbackGh(feedbackAnswers(spec));
  gh.answer = fake.answer;
  return fake;
};

function bodyFile(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-discard-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, text);
  return file;
}

const reply = (repo: string, args: string[]) => run(['pr', 'reply', 'T-1', '--pr', '12', ...args], repo);
const decline = (repo: string, text: string, item = KEY) => reply(repo, ['--item', item, '--kind', 'declined', '--body', bodyFile(text)]);
const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');
const lines = (out: string): string[] => out.trimEnd().split('\n');

/** The lines of a session start and of the dashboard about pull requests, GitHub holding `threads` on pull request 12. */
async function named(repo: string, threads: ThreadSpec[]): Promise<{ start: string[]; dashboard: string[] }> {
  const answer = inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads }] });
  gh.answer = () => answer;
  const pick = (out: string): string[] => out.split('\n').filter((l) => /^(PR #|accord rule: this session handles)/.test(l));
  const start = await run(['hook', 'session-start'], repo, {}, JSON.stringify({ cwd: repo, session_id: 's-1', source: 'startup' }));
  const dashboard = await run(['dashboard'], repo);
  expect([start.code, dashboard.code], start.err + dashboard.err).toEqual([0, 0]);
  return { start: pick(start.out), dashboard: pick(dashboard.out) };
}

const ONE_OPEN: ThreadSpec[] = [{ id: 101, by: COLLEAGUE }];

it('risk:regression --discard takes out the draft, prints what it was, and no line names it again until somebody writes there', async () => {
  const repo = sandbox();
  answering();
  await decline(repo, 'No: the value is read elsewhere.\nSecond line.\n');
  expect((await named(repo, ONE_OPEN)).start).toEqual(['PR #12 (T-1): 1 draft waits for your yes -> /accord-resolve-pr 12']);
  answering();
  await reply(repo, ['--held']);
  gh.calls.length = 0;

  const r = await reply(repo, ['--discard', `${LINK}101`]);

  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out).slice(0, 3)).toEqual([`discarded: declined ${LINK}101`, '> No: the value is read elsewhere.', '> Second line.']);
  expect(lines(r.out)[3]).toMatch(/^note: /);
  // nothing of GitHub is needed to drop a draft of this machine
  expect(gh.calls).toEqual([]);
  expect((await reply(repo, ['--held'])).out).toBe('held: none\n');
  expect(await named(repo, ONE_OPEN)).toEqual({ start: [], dashboard: [] });
  expect(gitRun(repo, 'status', '--porcelain')).toBe('');

  // the reviewer writes again: the thread waits like any other
  const newer = await named(repo, [{ id: 101, by: COLLEAGUE, replies: [{ id: 102, by: COLLEAGUE }] }]);
  expect(newer.start[0]).toBe('PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12');
}, 300_000);

it('risk:regression the other drafts stay, and the feedback read afterwards marks the discarded item handled', async () => {
  const repo = sandbox();
  answering();
  await decline(repo, 'No.\n');
  await decline(repo, 'Not this either.\n', KEY2);

  const r = await reply(repo, ['--discard', KEY]);

  expect(r.code, r.out + r.err).toBe(0);
  expect((await reply(repo, ['--held'])).out).toBe(`held: 1 declined ${LINK}201\n> Not this either.\n`);
  answering();
  const read = await run(['pr', 'feedback', '12', '--out', 'f.md'], repo);
  expect(read.out, read.out + read.err).toContain('items: 1 unhandled, 1 handled');
  const file = readFileSync(join(repo, '.accord-reports', '_diff', 'f.md'), 'utf8');
  expect(file).toMatch(/discussion_r101 \(thread, [a-z ]+, person, handled\)/);
  expect(file).toMatch(/discussion_r201 \(thread, [a-z ]+, person, unhandled\)/);
}, 300_000);

it('risk:data-loss a draft held after the list was shown is not discarded, and a name no draft answers discards nothing', async () => {
  const repo = sandbox();
  answering();
  await decline(repo, 'No.\n');
  await reply(repo, ['--held']);
  await decline(repo, 'Later.\n', KEY2);

  const unshown = await reply(repo, ['--discard', 'discussion_r201']);
  expect(unshown.code, unshown.out + unshown.err).toBe(1);
  expect(unshown.out).toBe(`not discarded: ${LINK}201 (held after the list was shown: run --held and show it first)\n`);

  const unknown = await reply(repo, ['--discard', 'discussion_r101', 'discussion_r999']);
  expect(unknown.code, unknown.out + unknown.err).toBe(1);
  expect(unknown.out).toBe(`refused: no held reply of #12 answers ${LINK}999: run --held to see what is held\n`);
  expect((await reply(repo, ['--held'])).out).toContain('> No.');
  expect((await reply(repo, ['--held'])).out).toContain('> Later.');
}, 300_000);

it('risk:concurrency while another run is sending nothing is discarded', async () => {
  const repo = sandbox();
  answering();
  await decline(repo, 'No.\n');
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  const lock = join(repo, '.git', 'accord', 'pr-send-12.lock');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  const before = readFileSync(recordFile(repo), 'utf8');

  const r = await reply(repo, ['--discard', KEY]);

  expect(r.code, r.out + r.err).toBe(2);
  expect(r.out).toMatch(/^unavailable: another run is sending/);
  expect(readFileSync(recordFile(repo), 'utf8')).toBe(before);
  expect(existsSync(lock)).toBe(true);
}, 300_000);

it('risk:regression --discard takes no other form of the command, and a name that is no item or of another pull request is a usage error', async () => {
  const repo = sandbox();
  answering();
  await decline(repo, 'No.\n');
  for (const args of [['--discard', KEY, '--held'], ['--discard', KEY, '--owner-yes'], ['--discard', KEY, '--item', KEY], ['--discard', 'nonsense'], ['--discard', 'https://github.com/acme/app/pull/13#discussion_r101']]) {
    const r = await reply(repo, args);
    expect(r.code, args.join(' ') + r.out + r.err).toBe(2);
  }
  expect((await reply(repo, ['--held'])).out).toContain('> No.');
}, 300_000);
