// `accord pr loop <id> --pr <n>` says where a loop of a bot's reviews stands and what it did, and `--close` ends it. `gh` is intercepted (a recorded argument array, never a spawn), so nothing reaches GitHub;
// `git` stays real in temporary sandboxes, so the head of the pull request is a real commit.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { heldFromLedger, heldSection, itemMark, recordThreadAnswer } from '@accord-dev/accord-core';
import type { PrLoop } from '@accord-dev/accord-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeFeedbackGh, feedbackAnswers } from './helpers/gh-feedback.js';
import type { FeedbackReviewSpec, FeedbackSpec, InlineSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, ghFailed, githubRepo } from './helpers/gh-inbox.js';
import type { Account } from './helpers/gh-inbox.js';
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

const LEDGER = 'accord/tickets/T-1/ledger.md';
const CLOUD = { CLAUDE_CODE_REMOTE: 'true' };
const BOT: Account = { login: 'Copilot', type: 'Bot', association: 'CONTRIBUTOR' };
const BOT_REVIEWS: Account = { login: 'copilot-pull-request-reviewer[bot]', type: 'Bot', association: 'CONTRIBUTOR' };
const LINK = 'https://github.com/acme/app/pull/12#';
const OVERVIEW = 'Pull request overview: two files.';

interface Sandbox {
  repo: string;
  /** The commit the first round reviewed, which the recorded fix is. */
  first: string;
}

/** T-1's claim branch with one fix commit, and on top of it the ledger line of that fix for the bot's thread 101. */
function sandbox(): Sandbox {
  const repo = githubRepo(dirs);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  const first = commitMsg(repo, 'fix: write the second value');
  const ledger = readFileSync(join(repo, LEDGER), 'utf8');
  writeFiles(repo, { [LEDGER]: recordThreadAnswer(ledger, { pr: 12, ref: 'discussion_r101', sha: first.slice(0, 12), branch: 't/T-1' }) as string });
  commitMsg(repo, 'record the fixed answer');
  return { repo, first };
}

const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();

function code(repo: string): string {
  writeFiles(repo, { 'src/export.ts': 'export const write = 3;\n' });
  return commitMsg(repo, 'fix: write the third value');
}

const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');

function loopIs(repo: string, loop: PrLoop | undefined, held: unknown[] = []): void {
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(recordFile(repo), JSON.stringify({ version: 1, pulls: { 'acme/app#12': { ticket: 'T-1', at: '2026-12-20T09:00:00.000Z', held, ...(loop === undefined ? {} : { loop }) } } }));
}

const loopNow = (repo: string): PrLoop | undefined => (JSON.parse(readFileSync(recordFile(repo), 'utf8')) as { pulls: Record<string, { loop?: PrLoop }> }).pulls['acme/app#12']?.loop;

/** The bot's review of `commit`. */
const review = (id: number, commit: string, body = ''): FeedbackReviewSpec => ({ id, by: BOT_REVIEWS, commit, body });
const thread = (id: number, sent: number, body: string, by: Account = BOT): InlineSpec => ({ id, by, body, review: sent, path: 'src/export.ts', line: 1 });
const key = (ref: string, id: number, body: string): string => `${ref}:${id}:${itemMark([{ id, body }])}`;

interface Fake {
  /** The calls that write. */
  writes: () => string[];
}

function answering(repo: string, spec: FeedbackSpec): Fake {
  const fake = fakeFeedbackGh(feedbackAnswers({ ...spec, pull: { head: head(repo), ...spec.pull } }));
  gh.answer = fake.answer;
  return { writes: () => fake.writes.map((w) => w.path) };
}

const loopCommand = (repo: string, args: string[] = [], env: NodeJS.ProcessEnv = {}) => run(['pr', 'loop', 'T-1', '--pr', '12', ...args], repo, env);
const stateLine = async (repo: string): Promise<string> => (await loopCommand(repo)).out.split('\n')[0];

const one = (head1: string, over: Partial<PrLoop> = {}): PrLoop => ({ bot: 'copilot', rounds: [{ head: head1, after: 0, level: 'balanced', used: 'lite', review: 900 }], ...over });

it('risk:regression with no loop it is not started, and the next command asks for one', async () => {
  const s = sandbox();
  answering(s.repo, {});

  const r = await loopCommand(s.repo);

  expect([r.code, r.out, r.err]).toEqual([0, 'loop: #12 not started, next: accord pr request T-1 --pr 12 --bot <name>\n', '']);
}, 300_000);

it("risk:regression the report holds the rounds, what was fixed, declined and is open, and the comments of people, and no word of the bot", async () => {
  const s = sandbox();
  const second = code(s.repo);
  const reason = 'The list is never empty here.\n# not a heading \u001b[31m';
  loopIs(s.repo, {
    bot: 'copilot',
    rounds: [
      { head: s.first, after: 0, level: 'balanced', used: 'lite', review: 900 },
      { head: second, after: 900, level: 'lite', review: 950 },
    ],
    declined: [{ key: key('discussion_r401', 401, 'no test covers this'), path: 'src/export.ts', line: 1, reason }],
    noPoint: [key('pullrequestreview-900', 900, OVERVIEW)],
  });
  const fake = answering(s.repo, {
    reviews: [review(900, s.first, OVERVIEW), review(950, second)],
    inline: [thread(101, 900, 'off by one'), thread(401, 900, 'no test covers this'), thread(601, 950, 'the name misleads'), { id: 201, by: COLLEAGUE, body: 'rename this', review: 910 }],
  });

  const r = await loopCommand(s.repo, ['--out', 'loop.md']);

  expect([r.code, r.err]).toEqual([0, '']);
  const path = join(s.repo, '.accord-reports', '_diff', 'loop.md');
  expect(r.out.replace(/^file: .*\n/m, 'file: <path>\n')).toBe(
    [
      'loop: #12 goes on, round 2 of 5 with copilot, next: accord pr feedback 12 --round --out <file>',
      `round 1: head ${s.first.slice(0, 12)}, asked at balanced, the review ran at lite`,
      `round 2: head ${second.slice(0, 12)}, asked at lite, the review names no level`,
      'Fixed:',
      `- ${LINK}discussion_r101 in ${s.first.slice(0, 12)}`,
      'Declined:',
      `- ${LINK}discussion_r401`,
      '  The list is never empty here.',
      '  \\# not a heading <U+001B>[31m',
      'No point:',
      `- ${LINK}pullrequestreview-900`,
      'Open:',
      `- ${LINK}discussion_r601`,
      'Comments of people that wait: /accord-resolve-pr 12',
      `- ${LINK}discussion_r201`,
      'file: <path>',
      '',
    ].join('\n'),
  );
  const file = readFileSync(path, 'utf8');
  expect(file).toContain('> the name misleads');
  expect(file).toContain(`> ${OVERVIEW}`);
  expect(file).not.toContain('rename this');
  expect(fake.writes()).toEqual([]);
}, 300_000);

it('risk:complex-branching a round declined whole ends the loop while the code stands, ledger commits included', async () => {
  const s = sandbox();
  // the head has moved since the round by the ledger line alone
  const declined = [{ key: key('discussion_r101', 101, 'off by one'), reason: 'It is not.' }];
  const spec = { reviews: [review(900, s.first)], inline: [thread(401, 900, 'no test covers this')] };
  loopIs(s.repo, one(s.first, { declined: [{ key: key('discussion_r401', 401, 'no test covers this'), reason: 'It is.' }, ...declined] }));
  answering(s.repo, spec);

  expect(await stateLine(s.repo)).toBe('loop: #12 declined, round 1 of 5 with copilot, the loop is over');

  code(s.repo);
  // the decline was posted, so the item is answered and the next round can be asked for
  const posted = { id: 402, replyTo: 401, by: { login: 'me', type: 'User', association: 'OWNER' } satisfies Account, body: 'It is.' };
  answering(s.repo, { ...spec, inline: [...spec.inline, posted] });
  expect(await stateLine(s.repo)).toBe('loop: #12 goes on, round 1 of 5 with copilot, next: accord pr request T-1 --pr 12 --bot copilot');
}, 300_000);

it('risk:regression replies that wait for the yes are named, and the owner is asked', async () => {
  const s = sandbox();
  const k = key('discussion_r401', 401, 'no test covers this');
  loopIs(s.repo, one(s.first, { declined: [{ key: k, reason: 'It is.' }] }), [{ keys: [k], kind: 'declined', body: 'It is.', at: '2026-12-20T09:00:00.000Z' }]);
  answering(s.repo, { reviews: [review(900, s.first)], inline: [thread(401, 900, 'no test covers this')] });

  const r = await loopCommand(s.repo);

  expect(r.out.split('\n')[0]).toBe('loop: #12 declined, round 1 of 5 with copilot, next: ask the owner');
  expect(r.out).toContain('Waiting for your yes: 1 held reply, accord pr reply T-1 --pr 12 --held\n');
}, 300_000);

it('risk:complex-branching clean, a summary with no point, an open round, the cap and a refusal each say so', async () => {
  const s = sandbox();
  const at = head(s.repo);
  const said = async (loop: PrLoop, spec: FeedbackSpec): Promise<string> => {
    loopIs(s.repo, loop);
    answering(s.repo, spec);
    return (await loopCommand(s.repo)).out;
  };

  expect(await said(one(at), { reviews: [review(900, at)] })).toMatch(/^loop: #12 clean, round 1 of 5 with copilot, the loop is over\n/);

  const silent = await said(one(at, { noPoint: [key('pullrequestreview-900', 900, OVERVIEW)] }), { reviews: [review(900, at, OVERVIEW)] });
  expect(silent).toMatch(/^loop: #12 clean, round 1 of 5 with copilot, the loop is over\n/);
  expect(silent).toContain(`No point:\n- ${LINK}pullrequestreview-900\n`);

  expect(await said({ bot: 'copilot', rounds: [{ head: at, after: 0, level: 'balanced' }] }, {})).toBe(
    `loop: #12 waiting, round 1 of 5 with copilot, next: accord pr wait T-1 --bot copilot --pr 12\nround 1: head ${at.slice(0, 12)}, asked at balanced, no review yet\n`,
  );

  const full = { bot: 'copilot', rounds: Array.from({ length: 5 }, (_, i) => ({ head: at, after: i, review: 900 })) };
  expect(await said(full, { reviews: [review(900, at)], inline: [thread(101, 900, 'off by one')] })).toMatch(/^loop: #12 cap, round 5 of 5 with copilot, next: ask the owner\n/);

  expect(await said(one(at), { reviews: [review(900, at, 'Copilot was unable to review this pull request.')] })).toMatch(/^loop: #12 failed, round 1 of 5 with copilot, next: ask the owner\n/);
}, 300_000);

it('risk:regression --close ends the loop, a second time says so, and the next request starts at round 1 without the yes', async () => {
  const s = sandbox();
  loopIs(s.repo, one(s.first, { yes: true }));
  const spec = { reviews: [review(900, s.first)] };
  answering(s.repo, spec);

  const closed = await loopCommand(s.repo, ['--close']);

  expect([closed.code, closed.err]).toEqual([0, '']);
  expect(closed.out).toContain('closed: the loop with copilot on #12 after round 1; the next request starts at round 1 and asks for its own yes\n');
  expect(loopNow(s.repo)?.closed).toBe(true);
  const again = await loopCommand(s.repo, ['--close']);
  expect(again.code).toBe(0);
  expect(again.out).toMatch(/^loop: #12 closed, round 1 of 5 with copilot, next: accord pr request T-1 --pr 12 --bot copilot\n/);
  expect(again.out).toContain('already closed: the loop with copilot on #12\n');

  const asked = await run(['pr', 'request', 'T-1', '--pr', '12', '--bot', 'copilot'], s.repo);
  expect(asked.out).toContain('round 1 of 5: asked copilot');
  expect([loopNow(s.repo)?.rounds.length, loopNow(s.repo)?.yes, loopNow(s.repo)?.closed]).toEqual([1, undefined, undefined]);
}, 300_000);

it('risk:consent --close writes the loop the ledger holds too, and says where it cannot', async () => {
  const s = sandbox();
  writeFiles(s.repo, { [LEDGER]: heldSection(readFileSync(join(s.repo, LEDGER), 'utf8'), { loop: { pr: 12, loop: one(s.first, { yes: true }) } }) as string });
  commitMsg(s.repo, 'the loop of #12');
  gitRun(s.repo, 'push', '-q', 'origin', 't/T-1');
  const spec = { reviews: [review(900, s.first)] };

  answering(s.repo, spec);
  const exclude = readFileSync(join(s.repo, '.git', 'info', 'exclude'), 'utf8');
  appendFileSync(join(s.repo, '.git', 'info', 'exclude'), LEDGER + '\n');
  const unwritable = await loopCommand(s.repo, ['--close']);
  expect(unwritable.code).toBe(1);
  expect(unwritable.out).toContain(`not closed: ${LEDGER} still holds the loop as open (git ignores accord/)\n`);
  expect((await stateLine(s.repo)).startsWith('loop: #12 clean, ')).toBe(true);

  writeFileSync(join(s.repo, '.git', 'info', 'exclude'), exclude);
  const r = await loopCommand(s.repo, ['--close'], CLOUD);

  expect(r.code).toBe(0);
  expect(r.out).toContain('next: push this commit before this session ends: accord worktree push T-1 --branch\n');
  expect(heldFromLedger(readFileSync(join(s.repo, LEDGER), 'utf8')).loops?.[0].loop.closed).toBe(true);
  expect(gitRun(s.repo, 'status', '--porcelain')).toBe('');
}, 300_000);

it('risk:security a pull request that is not the ticket\'s and a read that fails say so', async () => {
  const s = sandbox();
  answering(s.repo, { pull: { branch: 'somebody/else' } });
  const other = await loopCommand(s.repo);
  expect([other.code, other.out]).toEqual([2, '']);
  expect(other.err).toContain('which is no branch of T-1');

  gh.answer = () => ghFailed('gh: Bad Gateway (HTTP 502)\n');
  const down = await loopCommand(s.repo, ['--close']);
  expect([down.code, down.out]).toEqual([2, 'unavailable: gh: Bad Gateway (HTTP 502)\n']);
}, 300_000);
