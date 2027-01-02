// `accord pr request` opens one round of a bot review loop: it asks the rules of core's pr/loop.ts, sends at most one request (two where GitHub refuses the level), and remembers the round before it sends. Each
// request is a paid review, so every case counts the POSTs. `gh` is intercepted (a recorded argument array, never a spawn), so nothing reaches GitHub; `git` stays real in temporary sandboxes. The answers to the
// request are those of core's fixtures/bot-review.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { ghFailed, ghTimedOut, githubRepo, REFUSAL } from './helpers/gh-inbox.js';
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
    if (path === 'repos/acme/app/pulls/12') return lines([{ state: pull.state, merged: pull.merged, head: pull.head, author: pull.author, authorType: 'User', branch: pull.branch, from: pull.from, asked: pull.asked }]);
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

const fixture = (name: string): { status: number; body: Record<string, string> } => JSON.parse(readFileSync(fileURLToPath(new URL(`../../core/test/fixtures/bot-review/${name}.json`, import.meta.url)), 'utf8')) as { status: number; body: Record<string, string> };

/** What `execFileSync` throws for a request GitHub refused: the body on stdout, and `gh`'s line on stderr. */
const refused = (status: number, body: Record<string, string> = { message: `Invented: refused with ${status}` }): Error =>
  Object.assign(new Error('Command failed: gh api'), { status: 1, stderr: `gh: ${body.message} (HTTP ${status})\n`, stdout: JSON.stringify(body) });

const LEVEL_422 = (): Error => refused(422, fixture('request-422-level').body);
const INELIGIBLE = {
  message: "The actor does not have a Copilot license that includes code review, or code review is disabled by their organization's Copilot policy.",
  status: '422',
  failure_reason: 'ACTOR_INELIGIBLE',
};
const SHORT = (head: string): string => head.slice(0, 12);
const heads = (k: number): string => k.toString(16).padStart(40, '0');
const NOT_ALLOWED = 'level: balanced is not allowed here';

/** Writes `loop` as the record's loop of the pull request, as earlier runs left it. */
function seed(repo: string, loop: Loop, ticket = 'T-1'): void {
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(recordFile(repo), JSON.stringify({ version: 1, pulls: { 'acme/app#12': { ticket, at: '2027-01-01T00:00:00.000Z', loop, held: [] } } }));
}
const finished = (k: number, level = 'lite'): Loop['rounds'][number] => ({ head: heads(k), after: 0, level, review: k });

it('risk:cost rounds 1 to 5 open, the sixth is a question to the owner with no POST, and with --go-on rounds 6 to 10 open', async () => {
  const repo = sandbox();
  const fake = github();
  const round = async (k: number, args: string[] = []) => {
    fake.pull.head = heads(k);
    const r = await request(repo, args);
    if (r.code === 0) finish(repo);
    return [r.code, r.out.split(':')[0], r.out];
  };

  for (let k = 1; k <= 5; k++) expect((await round(k)).slice(0, 2), `round ${k}`).toEqual([0, `round ${k} of 5`]);
  expect(await round(6)).toEqual([1, 'ask the owner', 'ask the owner: 5 of 5 rounds used\n']);
  expect(fake.sent).toHaveLength(5);

  expect((await round(6, ['--go-on'])).slice(0, 2)).toEqual([0, 'round 6 of 10']);
  for (let k = 7; k <= 10; k++) expect((await round(k)).slice(0, 2), `round ${k}`).toEqual([0, `round ${k} of 10`]);
  expect(await round(11)).toEqual([1, 'ask the owner', 'ask the owner: 10 of 10 rounds used\n']);
  expect(fake.sent).toHaveLength(10);
}, 900_000);

it('risk:cost review.bot_rounds "1" stops after one round, and the keys choose the levels', async () => {
  const repo = sandbox('  bot_rounds: "1"\n  bot_effort_first: lite\n');
  const fake = github();
  await request(repo);
  finish(repo);
  fake.pull.head = HEAD_B;

  const r = await request(repo);

  expect([r.code, r.out]).toEqual([1, 'ask the owner: 1 of 1 rounds used\n']);
  expect(fake.sent.map(levelArgs)).toEqual([['-f', 'review_effort=lite']]);
}, 300_000);

it('risk:cost no request goes out for a head that did not move since the last finished round, or while a round for it is open', async () => {
  const repo = sandbox();
  const fake = github({ head: heads(2) });
  seed(repo, { bot: 'copilot', rounds: [finished(1), finished(2)] });

  expect([(await request(repo, ['--go-on'])).out, fake.sent.length]).toEqual(['refused: nothing changed since round 2\n', 0]);

  fake.pull.head = heads(3);
  await request(repo);
  const again = await request(repo);
  expect([again.code, again.out]).toEqual([0, `already requested: round 3 waits for the review of ${SHORT(heads(3))}\n`]);
  expect(fake.sent).toHaveLength(1);
}, 300_000);

it('risk:cost a level is max only when it was typed, and what was sent is said and kept', async () => {
  const repo = sandbox();
  const fake = github();

  const r = await request(repo, ['--effort', 'max']);

  expect(r.out).toBe(`round 1 of 5: asked copilot for a review of ${SHORT(HEAD_A)} at level max\n`);
  expect(fake.sent.map(levelArgs)).toEqual([['-f', 'review_effort=max']]);
  expect(loopOf(repo)?.rounds[0].level).toBe('max');
  for (const [args, bot] of [[['--effort', 'turbo'], 'copilot'], [['--effort', 'lite'], 'some-reviewer']] as const) {
    const wrong = await request(repo, [...args], {}, bot);
    expect([wrong.code, wrong.err.includes('--effort')], bot).toEqual([2, true]);
  }
  expect(fake.sent).toHaveLength(1);
}, 300_000);

it('risk:cost a refused level is asked again once without a level, and the owner is told', async () => {
  const repo = sandbox();
  const fake = github({ posts: [LEVEL_422()] });

  const r = await request(repo);

  expect([r.code, r.out]).toEqual([0, `round 1 of 5: asked copilot for a review of ${SHORT(HEAD_A)} without a level\n${NOT_ALLOWED}, asked without a level; the review says which one it used\n`]);
  expect(fake.sent).toEqual([['api', ASK, '--method', 'POST', '-f', 'review_effort=balanced'], ['api', ASK, '--method', 'POST']]);
  expect(loopOf(repo)?.rounds).toEqual([{ head: HEAD_A, after: 0 }]);
}, 300_000);

it('risk:cost after a review at max the refused level is replaced by the cheapest listed one, never by none', async () => {
  const repo = sandbox();
  const fake = github({ reviews: [{ id: 5, user: COPILOT, effort: 'max' }], posts: [LEVEL_422()] });

  const r = await request(repo);

  expect([r.code, r.out]).toEqual([0, `round 1 of 5: asked copilot for a review of ${SHORT(HEAD_A)} at level lite\n${NOT_ALLOWED} and an earlier review of this pull request ran at max, so asked at level lite\n`]);
  expect(fake.sent.map(levelArgs)).toEqual([['-f', 'review_effort=balanced'], ['-f', 'review_effort=lite']]);
  expect(loopOf(repo)?.rounds).toEqual([{ head: HEAD_A, after: 5, level: 'lite' }]);
}, 300_000);

it('risk:cost a max of the record counts too, and with no readable list nothing more is sent and the round is taken back', async () => {
  const repo = sandbox();
  const before: Loop = { bot: 'copilot', rounds: [finished(1, 'max')], closed: true };
  seed(repo, before);
  const fake = github({ posts: [refused(422, { message: 'The requested review effort is not available.', failure_reason: 'INVALID_REVIEW_EFFORT' })] });

  const r = await request(repo);

  expect([r.code, r.out]).toEqual([1, 'ask the owner: an earlier review of this pull request ran at max and GitHub lists no cheaper level, so nothing is sent\n']);
  expect(fake.sent).toHaveLength(1);
  expect(loopOf(repo)).toEqual(before);
}, 300_000);

it('risk:cost a second refusal takes the round back', async () => {
  const repo = sandbox();
  const fake = github({ posts: [LEVEL_422(), LEVEL_422()] });

  const r = await request(repo);

  expect([r.code, r.out.startsWith('refused: gh: The requested review effort is not available')]).toEqual([1, true]);
  expect(fake.sent).toHaveLength(2);
  expect(loopOf(repo)).toBeUndefined();
}, 300_000);

it('risk:regression a pending request is said, the open round stands, and no round is counted twice', async () => {
  const repo = sandbox();
  const pending = (): Error => refused(fixture('request-409').status, fixture('request-409').body);
  const fake = github({ posts: [pending()] });

  const first = await request(repo);

  expect([first.code, first.out]).toEqual([0, 'already requested: copilot has a request pending on #12, and round 1 of 5 stands\n']);
  // the level of the pending request is not known, so the round names none
  expect(loopOf(repo)?.rounds).toEqual([{ head: HEAD_A, after: 0 }]);

  // the head moved while that request is pending: the open round stays the only one
  fake.pull.head = HEAD_B;
  fake.pull.posts = [pending()];
  const second = await request(repo);

  expect([second.code, second.out]).toEqual([0, 'already requested: copilot has a request pending on #12, and round 1 of 5 stands\n']);
  expect(loopOf(repo)?.rounds).toEqual([{ head: HEAD_A, after: 0 }]);
  expect(fake.sent).toHaveLength(2);
}, 300_000);

it('risk:regression a request GitHub refuses for good is said with its line, sent once, and opens no round', async () => {
  const repo = sandbox();
  const fake = github();
  for (const [status, body] of [[403], [404], [429], [503], [422], [422, INELIGIBLE]] as const) {
    fake.pull.posts = [refused(status, body)];
    const sent = fake.sent.length;

    const r = await request(repo, ['--effort', 'lite']);

    const why = body?.message ?? `Invented: refused with ${status}`;
    expect([r.code, r.out], `${status} ${why}`).toEqual([1, `refused: ${`gh: ${why} (HTTP ${status})`.slice(0, 200)}\n`]);
    expect(fake.sent.length - sent, String(status)).toBe(1);
    expect(loopOf(repo), String(status)).toBeUndefined();
  }
}, 600_000);

it('risk:cost a request whose fate is unknown stays counted', async () => {
  for (const failure of [ghTimedOut(), refused(502)]) {
    const repo = sandbox();
    const fake = github({ posts: [failure] });

    const r = await request(repo);

    expect([r.code, r.out.split('\n')[0].startsWith('unavailable: ')]).toEqual([2, true]);
    expect(r.out).toContain('note: GitHub may have taken the request, so round 1 of 5 stays counted\n');
    expect(fake.sent).toHaveLength(1);
    expect(loopOf(repo)?.rounds).toEqual([{ head: HEAD_A, after: 0, level: 'balanced' }]);
  }
}, 300_000);

it('risk:regression another bot gets no request: the push is its round', async () => {
  const repo = sandbox();
  const fake = github();

  const r = await request(repo, [], {}, 'some-reviewer');

  expect([r.code, r.out]).toEqual([0, `round 1 of 5: waiting for some-reviewer after the push of ${SHORT(HEAD_A)}\nnote: some-reviewer has not been seen on this pull request, so it is not yet known to be a bot account\n`]);
  expect(fake.sent).toEqual([]);
  expect(loopOf(repo)).toEqual({ bot: 'some-reviewer', rounds: [{ head: HEAD_A, after: 0 }] });

  // seen as a bot, under the other spelling of its login: nothing to add
  finish(repo);
  fake.pull.head = HEAD_B;
  fake.pull.inline = [{ login: 'some-reviewer[bot]', type: 'Bot' }];
  expect((await request(repo, [], {}, 'Some-Reviewer[bot]')).out).toBe(`round 2 of 5: waiting for some-reviewer after the push of ${SHORT(HEAD_B)}\n`);
  expect(fake.sent).toEqual([]);
}, 300_000);

it('risk:security the account of a person is no bot, wherever the pull request shows it', async () => {
  const repo = sandbox();
  const dana: User = { login: 'dana', type: 'User' };
  for (const [where, over] of [
    ['a review', { reviews: [{ id: 1, user: dana }] }],
    ['an inline comment', { inline: [dana] }],
    ['a conversation comment', { comments: [dana] }],
    ['a requested reviewer', { asked: [dana] }],
    ['the author', { viewer: 'dana', author: 'dana' }],
  ] as const) {
    const fake = github(over as Partial<Pull>);

    const r = await request(repo, [], {}, 'Dana');

    expect([r.code, r.out], where).toEqual([1, "refused: dana is a person's account on this pull request, and a loop names a bot's\n"]);
    expect(fake.sent, where).toEqual([]);
    expect(loopOf(repo), where).toBeUndefined();
  }
}, 600_000);

it('risk:regression every spelling of Copilot is copilot', async () => {
  for (const bot of ['Copilot', 'copilot-pull-request-reviewer[bot]']) {
    const repo = sandbox();
    const fake = github();

    expect((await request(repo, [], {}, bot)).out, bot).toContain('asked copilot for a review');
    expect(fake.sent, bot).toHaveLength(1);
    expect(loopOf(repo)?.bot, bot).toBe('copilot');
  }
}, 300_000);

it('risk:regression a merged, closed, foreign or fork pull request is refused, and so is a --head it is not at', async () => {
  const repo = sandbox();
  for (const [over, args, said] of [
    [{ state: 'closed', merged: true }, [], 'refused: pull request #12 is merged'],
    [{ state: 'closed' }, [], 'refused: pull request #12 is closed'],
    [{ author: 'dana' }, [], 'refused: pull request #12 is not yours: dana opened it'],
    [{ from: 'someone/app' }, [], 'refused: pull request #12 is on t/T-1 of another repository, which is no branch of T-1'],
    [{ branch: 't/T-2' }, [], 'refused: pull request #12 is on t/T-2, which is no branch of T-1'],
    [{}, ['--head', HEAD_B], `refused: ${SHORT(HEAD_B)} is not the head of #12, which GitHub holds at ${SHORT(HEAD_A)}: push the commit first`],
  ] as const) {
    const fake = github(over as Partial<Pull>);

    const r = await request(repo, [...args]);

    expect([r.code, r.out], said).toEqual([1, said + '\n']);
    expect(fake.sent, said).toEqual([]);
    expect(loopOf(repo), said).toBeUndefined();
  }
  const fake = github();
  expect((await request(repo, ['--head', HEAD_A.slice(0, 7)])).code).toBe(0);
  expect(fake.sent).toHaveLength(1);
}, 600_000);

it('risk:cost a record that lost its count asks the owner before a pull request the bot has reviewed', async () => {
  const repo = sandbox();
  seed(repo, { bot: 'copilot', rounds: [finished(1), finished(2), finished(3), finished(4), finished(5)] });
  writeFileSync(recordFile(repo), readFileSync(recordFile(repo), 'utf8').slice(0, 60));
  const fake = github({ reviews: [{ id: 9, user: COPILOT }] });

  const r = await request(repo);

  expect([r.code, r.out.includes('note: the record of this clone could not be read; it was moved to ')]).toEqual([1, true]);
  expect(r.out).toContain('ask the owner: the record of rounds was damaged, so how many reviews this pull request was asked for is not known\n');
  // and the next run reads a whole file, which still says so
  expect((await request(repo)).out.startsWith('ask the owner: ')).toBe(true);
  expect(fake.sent).toEqual([]);

  expect((await request(repo, ['--go-on'])).out).toContain('round 1 of 5: asked copilot');
  expect(fake.sent).toHaveLength(1);
}, 300_000);

it('risk:regression a damaged record asks nothing for a pull request the bot never reviewed', async () => {
  const repo = sandbox();
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(recordFile(repo), 'broken');
  const fake = github();

  expect((await request(repo)).out).toContain('round 1 of 5: asked copilot');
  expect(fake.sent).toHaveLength(1);
}, 300_000);

const LEDGER = 'accord/tickets/T-1/ledger.md';
const CLOUD = { CLAUDE_CODE_REMOTE: 'true' };
const NEXT_CLOUD = 'next: push this commit before this session ends: accord worktree push T-1 --branch';
const ledger = (repo: string): string => readFileSync(join(repo, LEDGER), 'utf8');
const loopLines = (repo: string): string[] => ledger(repo).split('\n').filter((line) => line.startsWith('- loop '));

it('risk:cost in a cloud session the round is committed to the ledger before the request, and reads back with the record gone', async () => {
  const repo = sandbox();
  const fake = github({ viewer: ghFailed(REFUSAL.replace('GraphQL is', 'this is')) });

  const r = await request(repo, [], CLOUD);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out).toBe(`note: GitHub names no account here, so #12 is taken as yours by its branch t/T-1\nround 1 of 5: asked copilot for a review of ${SHORT(HEAD_A)} at level balanced\n${NEXT_CLOUD}\n`);
  expect(loopLines(repo)).toEqual([`- loop #12 {"bot":"copilot","rounds":[{"head":"${HEAD_A}","after":0,"level":"balanced"}]}`]);
  expect(gitRun(repo, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe(LEDGER);
  expect(gitRun(repo, 'status', '--porcelain').trim()).toBe('');

  // the session's machine is gone, and the next one has the commit from origin only
  rmSync(recordFile(repo));
  gitRun(repo, 'push', '-q', 'origin', 't/T-1');
  gitRun(repo, 'reset', '-q', '--hard', 'HEAD~1');
  const again = await request(repo, [], CLOUD);

  expect([again.code, again.out]).toContain(0);
  expect(again.out).toContain(`already requested: round 1 waits for the review of ${SHORT(HEAD_A)}\n`);
  expect(fake.sent).toHaveLength(1);
}, 300_000);

it('risk:cost a loop of the ledger counts on a machine too, which keeps it up to date', async () => {
  const repo = sandbox();
  const fake = github();
  await request(repo, [], CLOUD);
  rmSync(recordFile(repo));
  fake.pull.head = HEAD_B;

  const r = await request(repo);

  expect(r.out).toBe(`round 2 of 5: asked copilot for a review of ${SHORT(HEAD_B)} at level lite\nnext: push this commit (accord worktree push T-1 --branch)\n`);
  expect(loopOf(repo)?.rounds.map((round) => round.head)).toEqual([HEAD_A, HEAD_B]);
  expect(loopLines(repo)).toHaveLength(1);
  expect(loopLines(repo)[0]).toContain(HEAD_B);
}, 300_000);

it('risk:cost a record that lost its count asks the owner even where the ledger holds a loop, which may be an older one', async () => {
  const repo = sandbox();
  const fake = github({ reviews: [{ id: 9, user: COPILOT }] });
  await request(repo, [], CLOUD);
  writeFileSync(recordFile(repo), 'broken');
  fake.pull.head = HEAD_B;

  const r = await request(repo);

  expect([r.code, r.out.includes('ask the owner: the record of rounds was damaged')]).toEqual([1, true]);
  expect(fake.sent).toHaveLength(1);
  expect((await request(repo, ['--go-on'])).out).toContain('round 2 of 5: asked copilot');
  expect(fake.sent).toHaveLength(2);
}, 300_000);

it('risk:cost in a cloud session a refused request leaves no round in the ledger, and no request goes out where the ledger cannot be written', async () => {
  const repo = sandbox();
  const before = ledger(repo);
  const fake = github({ posts: [refused(404)] });

  const r = await request(repo, [], CLOUD);

  expect([r.code, ledger(repo), loopOf(repo)]).toEqual([1, before, undefined]);
  expect(r.out).toContain('refused: gh: Invented: refused with 404 (HTTP 404)\n');

  // git ignores the ledger, so a round kept there would not reach a later session
  appendFileSync(join(repo, '.git', 'info', 'exclude'), LEDGER + '\n');
  const unwritable = await request(repo, [], CLOUD);
  expect([unwritable.code, unwritable.out.split('\n')[0]]).toEqual([1, `refused: the round cannot be kept in ${LEDGER} (git ignores accord/), so a later session would not count it; nothing was sent`]);
  expect([fake.sent.length, loopOf(repo)]).toEqual([1, undefined]);
}, 300_000);

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

/** Loaded before the built CLI: answers its reads from the environment, and holds the last one until a second run has come as far, so that both decide at once. Each POST leaves a file. */
const FAKE_GH = `
import cp from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = cp.execFileSync;
const answers = JSON.parse(process.env.FAKE_GH);
const meet = process.env.FAKE_GH_MEET;
const came = () => readdirSync(meet).filter((f) => f.startsWith('read-')).length;
cp.execFileSync = (file, args, options) => {
  if (file !== 'gh') return real(file, args, options);
  if (args.includes('--method')) {
    writeFileSync(meet + '/post-' + process.pid, '');
    return '';
  }
  if (args[1].endsWith('/reviews')) {
    writeFileSync(meet + '/read-' + process.pid, '');
    const stop = Date.now() + 120000;
    while (came() < 2 && Date.now() < stop) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
  return answers[args[1]];
};
syncBuiltinESMExports();
`;

it('risk:concurrency two runs that open a round at once end with one request and one round', async () => {
  const repo = sandbox();
  const folder = mkdtempSync(join(tmpdir(), 'accord-fake-gh-'));
  dirs.push(folder);
  const preload = join(folder, 'fake-gh.mjs');
  const meet = join(folder, 'meet');
  mkdirSync(meet);
  writeFileSync(preload, FAKE_GH);
  const answers = {
    user: 'me\n',
    'repos/acme/app/pulls/12': lines([{ state: 'open', merged: false, head: HEAD_A, author: 'me', authorType: 'User', branch: 't/T-1', from: 'acme/app', asked: [] }]),
    'repos/acme/app/pulls/12/reviews': '',
  };
  const env = { ...process.env, FAKE_GH: JSON.stringify(answers), FAKE_GH_MEET: meet };
  const start = () => {
    const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, cli, 'pr', 'request', 'T-1', '--pr', '12', '--bot', 'copilot'], { cwd: repo, env });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    return new Promise<[number | null, string]>((done) => child.on('close', (code) => done([code, out])));
  };

  const both = await Promise.all([start(), start()]);

  expect(readdirSync(meet).filter((f) => f.startsWith('post-'))).toHaveLength(1);
  expect(both.map(([code]) => code)).toEqual([0, 0]);
  expect(both.map(([, out]) => out).sort()).toEqual([`already requested: round 1 waits for the review of ${SHORT(HEAD_A)}\n`, `round 1 of 5: asked copilot for a review of ${SHORT(HEAD_A)} at level balanced\n`]);
  expect(loopOf(repo)?.rounds).toHaveLength(1);
}, 300_000);
