// `accord pr wait <id> --bot <name>` waits for one bot's review of the head of the open round and says which word it got: findings, nothing, or a refusal that looks like nothing. `gh` is intercepted (a recorded
// argument array, never a spawn), so nothing reaches GitHub; `git` stays real in temporary sandboxes; the clock is fake and every sleep advances it. The reviews are those of core's fixtures/bot-review.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { ghFailed, githubRepo } from './helpers/gh-inbox.js';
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
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, ms) => {
    vi.setSystemTime(Date.now() + Number(ms));
    return 'timed-out';
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

type Row = Record<string, unknown>;
const HEAD_A = 'a'.repeat(40);

const fixture = (name: string): Row[] => (JSON.parse(readFileSync(fileURLToPath(new URL(`../../core/test/fixtures/bot-review/${name}.json`, import.meta.url)), 'utf8')) as { body: Row[] }).body;
/** A recorded review as one of the head `a...a`. */
const review = (name: string, more: Row = {}): Row => ({ ...fixture(name)[0], commit_id: HEAD_A, ...more });
const [first, second, ownerReply] = fixture('comments');
/** The reply of the account `gh` acts as. */
const mine: Row = { ...ownerReply, user: { login: 'me', type: 'User' } };
const person = (id: number, login = 'dana'): Row => ({ id, user: { login, type: 'User' }, author_association: 'COLLABORATOR' });

/** What the fake GitHub holds of one pull request; `polls` counts the reads of the reviews, and `onPoll` runs before each of them. */
interface Pull {
  number: number;
  head: string;
  state: 'open' | 'closed';
  merged: boolean;
  branch: string;
  reviews: Row[];
  inline: Row[];
  comments: Row[];
}

const lines = (rows: unknown[]): string => rows.map((r) => JSON.stringify(r) + '\n').join('');

function github(over: Partial<Pull> = {}): { pull: Pull; calls: string[][]; others: Pull[]; polls: () => number; onPoll: (f: (poll: number) => void) => void; fail: (f: (path: string) => Error | undefined) => void } {
  const pull: Pull = { number: 12, head: HEAD_A, state: 'open', merged: false, branch: 't/T-1', reviews: [], inline: [], comments: [], ...over };
  const others: Pull[] = [];
  const calls: string[][] = [];
  let polls = 0;
  let before: (poll: number) => void = () => {};
  let failing: (path: string) => Error | undefined = () => undefined;
  gh.answer = (args) => {
    calls.push(args);
    const path = args[1] ?? '';
    const failed = failing(path);
    if (failed !== undefined) return failed;
    if (args.includes('--method')) return '';
    if (path === 'user') return 'me\n';
    const m = /^repos\/acme\/app\/(pulls|issues)\/(\d+)(?:\/(reviews|comments))?$/.exec(path);
    const p = m === null ? undefined : [pull, ...others].find((x) => x.number === Number(m[2]));
    if (m === null || p === undefined) return new Error('unexpected gh call: ' + args.join(' '));
    if (m[3] === undefined) {
      return lines([{ state: p.state, merged: p.merged, head: p.head, author: 'me', authorType: 'User', branch: p.branch, from: 'acme/app', asked: [] }]);
    }
    if (m[3] === 'reviews') {
      polls += 1;
      before(polls);
      return lines(p.reviews);
    }
    return lines(m[1] === 'pulls' ? p.inline : p.comments);
  };
  return { pull, calls, others, polls: () => polls, onPoll: (f) => (before = f), fail: (f) => (failing = f) };
}

function sandbox(config = ''): string {
  const repo = githubRepo(dirs);
  if (config !== '') {
    writeFiles(repo, { 'accord/config.yml': CONFIG + config });
    commitMsg(repo, 'set the keys');
    gitRun(repo, 'push', '-q', 'origin', 'main');
  }
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  return repo;
}

interface Round {
  head: string;
  after: number;
  level?: string;
  used?: string;
  review?: number;
}
interface Loop {
  bot: string;
  rounds: Round[];
  closed?: true;
}
const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');
const loopOf = (repo: string, n = 12): Loop | undefined => (existsSync(recordFile(repo)) ? (JSON.parse(readFileSync(recordFile(repo), 'utf8')) as { pulls: Record<string, { loop?: Loop }> }).pulls[`acme/app#${n}`]?.loop : undefined);

/** Writes the loops of pull requests into the record, as `accord pr request` leaves them. */
function seed(repo: string, loops: Record<number, Loop>): void {
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  const pulls = Object.fromEntries(Object.entries(loops).map(([n, loop]) => [`acme/app#${n}`, { ticket: 'T-1', at: '2027-01-01T00:00:00.000Z', loop, held: [] }]));
  writeFileSync(recordFile(repo), JSON.stringify({ version: 1, pulls }));
}
const open = (more: Partial<Round> = {}, bot = 'copilot'): Loop => ({ bot, rounds: [{ head: HEAD_A, after: 0, level: 'balanced', ...more }] });

const wait = (repo: string, args: string[] = [], bot = 'copilot', env: NodeJS.ProcessEnv = {}) => run(['pr', 'wait', 'T-1', '--bot', bot, ...args], repo, env);
const lastLine = (out: string): string => out.trimEnd().split('\n').at(-1) ?? '';

it('risk:regression a round open at head A is waited for until the bot reviewed it: two comments are two items', async () => {
  const repo = sandbox();
  const fake = github();
  expect((await run(['pr', 'request', 'T-1', '--pr', '12', '--bot', 'copilot'], repo)).code).toBe(0);
  fake.onPoll((poll) => {
    if (poll < 3) return;
    // the first read of the reviews is the request's own, the second the first poll of the wait
    fake.pull.reviews = [review('review-findings', { body: '' })];
    fake.pull.inline = [first, second];
  });

  const r = await wait(repo);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out).toBe(
    [
      'pr-wait: watching #12 https://github.com/acme/app/pull/12 for copilot, round 1, limit 118 minutes',
      'level: the review ran at balanced',
      'pr-wait: bot-review #12 round 1: 2 items',
      '',
    ].join('\n'),
  );
  expect(r.out).not.toContain('Invented text');
  expect(loopOf(repo)?.rounds).toEqual([{ head: HEAD_A, after: 0, level: 'balanced', used: 'balanced', review: 9000000101 }]);
  // every call is a REST read
  for (const args of fake.calls.filter((a) => !a.includes('--method'))) expect([args[0], args[1] === 'graphql']).toEqual(['api', false]);
}, 300_000);

it('risk:honesty a clean review and a refusal get their own last lines, and no word of the review is printed', async () => {
  for (const [name, more, line] of [
    ['review-clean', { body: '' }, 'pr-wait: bot-clean #12 round 1'],
    ['review-clean', {}, 'pr-wait: bot-review #12 round 1: 1 items'],
    ['review-failed', {}, 'pr-wait: bot-failed #12 round 1: copilot says it could not review this pull request'],
  ] as const) {
    const repo = sandbox();
    github({ reviews: [review(name, more)] });
    seed(repo, { 12: open() });

    const r = await wait(repo);

    expect([r.code, lastLine(r.out)], name).toEqual([0, line]);
    expect(r.out + r.err, name).not.toMatch(/Invented|quota/);
    expect(loopOf(repo)?.rounds[0].review, name).toBe(9000000201);
  }
}, 300_000);

it('risk:regression a red check, a comment of a person and a reply of the owner do not end the wait, and people give one progress line', async () => {
  const repo = sandbox();
  const fake = github({ comments: [person(1)] });
  seed(repo, { 12: open() });
  fake.onPoll((poll) => {
    if (poll === 2) {
      fake.pull.comments = [person(1), person(2), { ...person(3, 'me'), author_association: 'OWNER' }];
      fake.pull.inline = [mine];
    }
    if (poll === 4) fake.pull.reviews = [review('review-findings', { body: '' })];
    if (poll === 4) fake.pull.inline = [mine, first, second];
  });

  const r = await wait(repo);

  expect([r.code, lastLine(r.out)]).toEqual([0, 'pr-wait: bot-review #12 round 1: 2 items']);
  expect(r.out.split('\n').filter((l) => l.includes('people'))).toEqual(['pr-wait: new comments from people: 1, which do not end this wait']);
  expect(fake.polls()).toBe(4);
  // no check is read, so a red one cannot end the wait
  expect(fake.calls.flat().join(' ')).not.toMatch(/check|status/i);
}, 300_000);

it('risk:regression with no round open the exit is 2 and the line names accord pr request', async () => {
  const repo = sandbox();
  const fake = github();
  const none = await wait(repo);
  expect([none.code, none.out]).toEqual([2, 'pr-wait: no round of copilot is open on T-1; ask for one first: accord pr request T-1 --pr <n> --bot copilot\n']);

  for (const [loop, bot] of [
    [open({ review: 7 }), 'copilot'],
    [{ ...open(), closed: true as const }, 'copilot'],
    [open(), 'coderabbitai'],
  ] as const) {
    seed(repo, { 12: loop });
    const r = await wait(repo, ['--pr', '12'], bot);
    expect([r.code, r.out], bot).toEqual([2, `pr-wait: no round of ${bot} is open on T-1 #12; ask for one first: accord pr request T-1 --pr 12 --bot ${bot}\n`]);
  }
  expect(fake.calls).toEqual([]);
}, 300_000);

it('risk:regression merged, closed, the limit and five failed polls end it as they end the older form', async () => {
  const repo = sandbox('pr:\n  wait_minutes: "10"\n');
  seed(repo, { 12: open() });

  github({ state: 'closed', merged: true });
  expect([lastLine((await wait(repo)).out)]).toEqual(['pr-wait: merged #12']);
  github({ state: 'closed' });
  expect([lastLine((await wait(repo)).out)]).toEqual(['pr-wait: closed #12']);

  github();
  const limit = await wait(repo);
  expect([limit.code, lastLine(limit.out)]).toEqual([0, 'pr-wait: limit #12 after 10 minutes (0 polls failed): copilot did not answer']);

  const broken = github();
  broken.fail((path) => (path.endsWith('/reviews') ? ghFailed('gh: Bad Gateway (HTTP 502)\n') : undefined));
  const failing = await wait(repo);
  expect([failing.code, lastLine(failing.out)]).toEqual([2, 'pr-wait: unavailable: 5 polls in a row failed (last: gh: Bad Gateway (HTTP 502)); check gh auth status and gh --version']);

  // an answer of another shape is a failed poll and no clean review
  const odd = github();
  odd.pull.reviews = [{ message: 'Not Found' }];
  expect(lastLine((await wait(repo)).out)).toBe('pr-wait: unavailable: 5 polls in a row failed (last: gh printed an unexpected answer); check gh auth status and gh --version');
  expect(loopOf(repo)?.rounds[0].review).toBeUndefined();
}, 300_000);

it('risk:cost the level the review reports is kept and told, with the level asked where they differ', async () => {
  const cases: [Partial<Round>, Row, string, string | undefined][] = [
    [{ level: 'balanced' }, { copilot_code_review_effort: 'lite' }, 'level: the review ran at lite, asked at balanced', 'lite'],
    [{ level: undefined }, { copilot_code_review_effort: 'max' }, 'level: the review ran at max', 'max'],
    [{ level: 'lite' }, { copilot_code_review_effort: null }, 'level: not reported by the review', undefined],
  ];
  for (const [asked, said, line, used] of cases) {
    const repo = sandbox();
    github({ reviews: [review('review-findings', { body: '', ...said })], inline: [first] });
    seed(repo, { 12: open(asked) });

    const r = await wait(repo);

    expect(r.out.trimEnd().split('\n').at(-2), line).toBe(line);
    expect(loopOf(repo)?.rounds[0].used, line).toBe(used);
  }
}, 300_000);

it('risk:regression another bot is waited for in the same way, has no level line, and at the limit is said not to have answered', async () => {
  const repo = sandbox('pr:\n  wait_minutes: "1"\n');
  const asPerson = review('review-findings', { user: { login: 'coderabbitai', type: 'User' }, author_association: 'COLLABORATOR' });
  const fake = github({ reviews: [asPerson] });
  seed(repo, { 12: open({ level: undefined }, 'coderabbitai') });

  const silent = await wait(repo, [], 'coderabbitai');
  expect([silent.code, lastLine(silent.out)]).toEqual([0, 'pr-wait: limit #12 after 1 minutes (0 polls failed): coderabbitai did not answer']);

  fake.pull.reviews = [review('review-findings', { user: { login: 'coderabbitai[bot]', type: 'Bot' }, body: '' })];
  fake.pull.inline = [first];
  const r = await wait(repo, [], 'CodeRabbitAI[bot]');
  expect(lastLine(r.out)).toBe('pr-wait: bot-review #12 round 1: 1 items');
  expect(r.out).not.toContain('level:');
}, 300_000);

it('risk:regression without --pr the lowest open pull request with an open round is waited for, and --pr names another', async () => {
  const repo = sandbox();
  const fake = github({ number: 13, reviews: [review('review-clean', { body: '' })] });
  fake.others.push({ number: 11, head: HEAD_A, state: 'closed', merged: true, branch: 't/T-1', reviews: [], inline: [], comments: [] });
  fake.others.push({ number: 14, head: HEAD_A, state: 'open', merged: false, branch: 't/T-1', reviews: [review('review-failed')], inline: [], comments: [] });
  seed(repo, { 11: open(), 13: open(), 14: open() });

  expect(lastLine((await wait(repo)).out)).toBe('pr-wait: bot-clean #13 round 1');
  expect(lastLine((await wait(repo, ['--pr', '14'])).out)).toContain('pr-wait: bot-failed #14 round 1');
  expect([loopOf(repo, 11)?.rounds[0].review, loopOf(repo, 13)?.rounds[0].review, loopOf(repo, 14)?.rounds[0].review]).toEqual([undefined, 9000000201, 9000000201]);
}, 300_000);

it('risk:cost in a cloud session the round is found in the ledger, and the ledger says it is finished', async () => {
  const repo = sandbox();
  const fake = github();
  const cloud = { CLAUDE_CODE_REMOTE: 'true' };
  expect((await run(['pr', 'request', 'T-1', '--pr', '12', '--bot', 'copilot'], repo, cloud)).code).toBe(0);
  // the machine of that session is thrown away, and its record with it
  writeFileSync(recordFile(repo), JSON.stringify({ version: 1, pulls: {} }));
  fake.pull.reviews = [review('review-findings', { body: '' })];
  fake.pull.inline = [first, second];

  const r = await wait(repo, [], 'copilot', cloud);

  expect([r.code, lastLine(r.out)]).toEqual([0, 'pr-wait: bot-review #12 round 1: 2 items']);
  expect(r.out).toContain('next: push this commit before this session ends: accord worktree push T-1 --branch\n');
  const ledger = readFileSync(join(repo, 'accord', 'tickets', 'T-1', 'ledger.md'), 'utf8');
  expect(ledger).toContain('"review":9000000101');
  expect(loopOf(repo)?.rounds[0].review).toBe(9000000101);
  expect(gitRun(repo, 'status', '--porcelain', '--', 'accord').trim()).toBe('');
}, 300_000);

it('risk:regression without --bot the calls and the lines are those of before, and --pr goes with --bot only', async () => {
  const repo = sandbox();
  const calls: string[][] = [];
  gh.answer = (args) => {
    calls.push(args);
    if (args[1] === 'user') return 'me\n';
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify([{ number: 12, url: 'https://github.com/acme/app/pull/12', state: 'MERGED' }]);
    return JSON.stringify({ state: 'MERGED', mergedAt: '2027-01-01T10:00:00Z' });
  };
  seed(repo, { 12: open() });

  const r = await run(['pr', 'wait', 'T-1'], repo);

  expect([r.code, r.out]).toEqual([0, 'pr-wait: watching #12 https://github.com/acme/app/pull/12, limit 118 minutes\npr-wait: merged #12\n']);
  expect(calls.map((a) => a.slice(0, 2))).toEqual([['api', 'user'], ['pr', 'list'], ['pr', 'view']]);
  const wrong = await run(['pr', 'wait', 'T-1', '--pr', '12'], repo);
  expect([wrong.code, wrong.err.includes('--pr goes with --bot')]).toEqual([2, true]);
}, 300_000);
