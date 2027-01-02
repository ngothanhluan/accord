// `accord pr request` opens one round of a bot review loop: it asks the rules of core's pr/loop.ts, sends at most one request (two where GitHub refuses the level), and remembers the round before it sends. Each
// request is a paid review, so every case counts the POSTs. `gh` is intercepted (a recorded argument array, never a spawn), so nothing reaches GitHub; `git` stays real in temporary sandboxes. The answers to the
// request are those of core's fixtures/bot-review.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { githubRepo } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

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

const HEAD_A = 'a'.repeat(40);
const HEAD_B = 'b'.repeat(40);
const ASK = 'repos/acme/app/pulls/12/copilot-code-review';

interface User {
  login: string;
  type: string;
}
const COPILOT: User = { login: 'copilot-pull-request-reviewer[bot]', type: 'Bot' };

interface Pull {
  viewer: string | Error;
  author: string;
  head: string;
  state: 'open' | 'closed';
  merged: boolean;
  branch: string;
  from: string;
  asked: User[];
  reviews: { id: number; user: User | null; effort?: string }[];
  inline: User[];
  comments: User[];
  /** What the next POST answers, in order; with none left it answers as request-201. */
  posts: (string | Error)[];
}

const lines = (rows: unknown[]): string => rows.map((r) => JSON.stringify(r) + '\n').join('');

/** A fake `gh` over one pull request, which a test changes between two runs. `sent` are the argument arrays of the requests. */
function github(over: Partial<Pull> = {}): { pull: Pull; sent: string[][]; calls: string[][] } {
  const pull: Pull = { viewer: 'me', author: 'me', head: HEAD_A, state: 'open', merged: false, branch: 't/T-1', from: 'acme/app', asked: [], reviews: [], inline: [], comments: [], posts: [], ...over };
  const sent: string[][] = [];
  const calls: string[][] = [];
  gh.answer = (args) => {
    calls.push(args);
    const path = args[1] ?? '';
    if (args.includes('--method')) {
      sent.push(args);
      return pull.posts.shift() ?? '';
    }
    if (path === 'user') return pull.viewer instanceof Error ? pull.viewer : pull.viewer + '\n';
    if (path === 'repos/acme/app/pulls/12') return lines([{ number: 12, state: pull.state, merged: pull.merged, head: pull.head, author: pull.author, branch: pull.branch, from: pull.from, asked: pull.asked }]);
    if (path === 'repos/acme/app/pulls/12/reviews') return lines(pull.reviews.map((r) => ({ id: r.id, effort: r.effort ?? null, user: r.user })));
    if (path === 'repos/acme/app/pulls/12/comments') return lines(pull.inline.map((user) => ({ user })));
    if (path === 'repos/acme/app/issues/12/comments') return lines(pull.comments.map((user) => ({ user })));
    return new Error('unexpected gh call: ' + args.join(' '));
  };
  return { pull, sent, calls };
}

/** The repository of the fake GitHub, with `review` lines added to the default branch's config, checked out on T-1's claim branch t/T-1. */
function sandbox(review = ''): string {
  const repo = githubRepo(dirs);
  if (review !== '') {
    writeFiles(repo, { 'accord/config.yml': CONFIG + review });
    commitMsg(repo, 'set the review keys');
    gitRun(repo, 'push', '-q', 'origin', 'main');
  }
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  return repo;
}

const request = (repo: string, args: string[] = [], env: NodeJS.ProcessEnv = {}, bot = 'copilot') => run(['pr', 'request', 'T-1', '--pr', '12', '--bot', bot, ...args], repo, env);

const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');
interface Loop {
  bot: string;
  rounds: { head: string; after: number; level?: string; used?: string; review?: number }[];
  until?: number;
  closed?: true;
}
const loopOf = (repo: string): Loop | undefined => (existsSync(recordFile(repo)) ? (JSON.parse(readFileSync(recordFile(repo), 'utf8')) as { pulls: Record<string, { loop?: Loop }> }).pulls['acme/app#12']?.loop : undefined);

/** Marks every round as reviewed, as the wait for the bot does. */
function finish(repo: string): void {
  const record = JSON.parse(readFileSync(recordFile(repo), 'utf8')) as { pulls: Record<string, { loop: Loop }> };
  record.pulls['acme/app#12'].loop.rounds.forEach((round, i) => (round.review ??= 1000 + i));
  writeFileSync(recordFile(repo), JSON.stringify(record));
}

const levelArgs = (args: string[]): string[] => args.slice(4);

it('risk:regression round 1 asks Copilot at balanced with one POST, says so, and the record holds the round', async () => {
  const repo = sandbox();
  const fake = github({ reviews: [{ id: 41, user: { login: 'dana', type: 'User' } }, { id: 77, user: COPILOT }] });

  const r = await request(repo);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out).toBe(`round 1 of 5: asked copilot for a review of ${HEAD_A.slice(0, 12)} at level balanced\n`);
  expect(fake.sent).toEqual([['api', ASK, '--method', 'POST', '-f', 'review_effort=balanced']]);
  expect(loopOf(repo)).toEqual({ bot: 'copilot', rounds: [{ head: HEAD_A, after: 77, level: 'balanced' }] });
}, 300_000);

it('risk:cost without a config the second round, after the head moved, is asked at lite', async () => {
  const repo = sandbox();
  const fake = github();
  await request(repo);
  finish(repo);
  fake.pull.head = HEAD_B;

  const r = await request(repo);

  expect([r.code, r.out]).toEqual([0, `round 2 of 5: asked copilot for a review of ${HEAD_B.slice(0, 12)} at level lite\n`]);
  expect(fake.sent.map(levelArgs)).toEqual([['-f', 'review_effort=balanced'], ['-f', 'review_effort=lite']]);
  expect(loopOf(repo)?.rounds).toEqual([{ head: HEAD_A, after: 0, level: 'balanced', review: 1000 }, { head: HEAD_B, after: 0, level: 'lite' }]);
}, 300_000);
