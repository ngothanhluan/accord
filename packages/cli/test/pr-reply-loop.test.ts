// `accord pr reply` inside a loop of a bot's reviews: one yes covers the replies to the named bot and nobody else's. `gh` is intercepted as in pr-reply.test.ts (a recorded argument array, never a spawn), so nothing
// reaches GitHub; `git` stays real in temporary sandboxes. The fake pull request grows by what is posted into it, so the second read of the resolve step sees the reply as GitHub would.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { heldFromLedger, heldSection, itemMark, recordThreadAnswer } from '@accord-dev/accord-core';
import type { PrLoop } from '@accord-dev/accord-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { fakeFeedbackGh, feedbackAnswers, HEAD } from './helpers/gh-feedback.js';
import type { FeedbackSpec, InlineSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, githubRepo, VIEWER } from './helpers/gh-inbox.js';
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
const SUMMARY = 'Pull request overview: Copilot reviewed 2 files.';

/** The bot's threads 101 and 401, a colleague's 201, the bot's 301 that the colleague answered in, the colleague's 501 that the bot answered in, and the summary of the bot's review 900. */
const THREADS: InlineSpec[] = [
  { id: 101, by: BOT, body: 'off by one', path: 'src/export.ts', line: 1 },
  { id: 201, by: COLLEAGUE, body: 'rename this' },
  { id: 301, by: BOT, body: 'this can throw' },
  { id: 302, by: COLLEAGUE, body: 'I think it cannot', replyTo: 301 },
  { id: 401, by: BOT, body: 'no test covers this', path: 'src/export.ts', line: 1 },
  { id: 501, by: COLLEAGUE, body: 'why two writes?' },
  { id: 502, by: BOT, body: 'the second one is dead', replyTo: 501 },
];

const notes = (id: number): [number, string][] => THREADS.filter((c) => c.id === id || c.replyTo === id).map((c) => [c.id, c.body as string]);
const mark = (pairs: [number, string][]): string => itemMark(pairs.map(([id, body]) => ({ id, body })));
const keyOf = (id: number): string => `discussion_r${id}:${notes(id).at(-1)?.[0]}:${mark(notes(id))}`;
const SUMMARY_KEY = `pullrequestreview-900:900:${mark([[900, SUMMARY]])}`;

interface Posted {
  /** The comment a reply went to, 0 for the conversation. */
  to: number;
  body: string;
}

interface Fake {
  posted: Posted[];
  resolved: string[];
}

function answering(spec: FeedbackSpec = { inline: THREADS, reviews: [{ id: 900, by: BOT_REVIEWS, body: SUMMARY }] }): Fake {
  const fake: Fake = { posted: [], resolved: [] };
  const inline = [...(spec.inline ?? [])];
  const conversation = [...(spec.comments ?? [])];
  let next = 1000;
  gh.answer = (args) => {
    const query = args.find((a) => a.startsWith('query=mutation'));
    if (query !== undefined) {
      fake.resolved.push(args.join(' ').match(/PRRT_\d+/)?.[0] ?? '');
      return 'true\n';
    }
    return fakeFeedbackGh(feedbackAnswers({ ...spec, inline, comments: conversation }), (write) => {
      const to = Number(/\/comments\/(\d+)\/replies$/.exec(write.path)?.[1] ?? 0);
      fake.posted.push({ to, body: write.body });
      next += 1;
      if (to === 0) conversation.push({ id: next, by: VIEWER, body: write.body });
      else inline.push({ id: next, by: VIEWER, body: write.body, replyTo: to });
      return `${next}\n`;
    }).answer(args);
  };
  return fake;
}

interface Sandbox {
  repo: string;
  sha: string;
}

/** The repository of the fake GitHub with `review` lines committed on its default branch, on T-1's claim branch with one fix commit and its thread-fix line for each of `recorded`. */
function sandbox(review = '', recorded: number[] = [101, 201, 301, 401, 501]): Sandbox {
  const repo = githubRepo(dirs);
  if (review !== '') {
    writeFiles(repo, { 'accord/config.yml': CONFIG + review });
    commitMsg(repo, 'set the review keys');
    gitRun(repo, 'push', '-q', 'origin', 'main');
  }
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  const sha = commitMsg(repo, 'fix: write the second value');
  let ledger = readFileSync(join(repo, LEDGER), 'utf8');
  for (const id of recorded) ledger = recordThreadAnswer(ledger, { pr: 12, ref: `discussion_r${id}`, sha: sha.slice(0, 12), branch: 't/T-1' }) ?? ledger;
  writeFiles(repo, { [LEDGER]: ledger });
  commitMsg(repo, 'record the fixed answers');
  return { repo, sha };
}

const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');
const LOOP: PrLoop = { bot: 'copilot', rounds: [{ head: HEAD, after: 0, level: 'balanced', review: 900 }] };

/** The loop of #12 as `accord pr request` and the wait leave it, or none. */
function loopIs(repo: string, loop: PrLoop | undefined): void {
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(recordFile(repo), JSON.stringify({ version: 1, pulls: { 'acme/app#12': { ticket: 'T-1', at: '2026-12-20T09:00:00.000Z', held: [], ...(loop === undefined ? {} : { loop }) } } }));
}

const pull = (repo: string): { loop?: PrLoop; held: { keys: string[] }[]; dismissed?: string[] } => (JSON.parse(readFileSync(recordFile(repo), 'utf8')) as { pulls: Record<string, never> }).pulls['acme/app#12'];
const ledgerLoopOf = (repo: string): PrLoop | undefined => heldFromLedger(readFileSync(join(repo, LEDGER), 'utf8')).loops?.[0].loop;

function bodyFile(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-reply-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, text);
  return file;
}

const reply = (repo: string, args: string[], env: NodeJS.ProcessEnv = {}) => run(['pr', 'reply', 'T-1', '--pr', '12', ...args], repo, env);
const fixedText = (s: Sandbox): string => `Fixed in ${s.sha.slice(0, 12)}.`;
const fix = (s: Sandbox, id: number, env: NodeJS.ProcessEnv = {}) => reply(s.repo, ['--item', keyOf(id), '--kind', 'fixed', '--body', bodyFile(fixedText(s)), '--commit', s.sha], env);
const say = (s: Sandbox, kind: string, key: string, text: string, env: NodeJS.ProcessEnv = {}) => reply(s.repo, ['--item', key, '--kind', kind, '--body', bodyFile(text)], env);
const decline = (s: Sandbox, id: number, text = 'The list is never empty here.', env: NodeJS.ProcessEnv = {}) => say(s, 'declined', keyOf(id), text, env);
const yes = async (s: Sandbox, env: NodeJS.ProcessEnv = {}) => {
  await reply(s.repo, ['--held'], env);
  return reply(s.repo, ['--held', '--owner-yes'], env);
};
const to = (fake: Fake): number[] => fake.posted.map((p) => p.to);

it('risk:consent at ask, the replies to the bot wait for one yes, and that yes covers the later replies of the loop', async () => {
  const s = sandbox();
  loopIs(s.repo, LOOP);
  const fake = answering();

  expect((await fix(s, 101)).out).toContain(`held: ${keyOf(101)} (the replies of this loop wait for the owner's yes)`);
  expect(fake.posted).toEqual([]);
  expect(pull(s.repo).loop?.yes).toBeUndefined();

  const sent = await yes(s);

  expect([sent.code, sent.err]).toEqual([0, '']);
  expect(to(fake)).toEqual([101]);
  // the owner saw this text
  expect(fake.posted[0].body).toBe(`${fixedText(s)}\n`);
  expect(pull(s.repo).loop?.yes).toBe(true);

  await fix(s, 401);
  expect(fake.posted[1]).toEqual({ to: 401, body: `${fixedText(s)}\n\nDrafted by accord\n` });
}, 300_000);

it('risk:consent after that yes a declined reply to the bot goes out at once too, with the attribution line', async () => {
  const s = sandbox();
  loopIs(s.repo, { ...LOOP, yes: true });
  const fake = answering();

  const r = await decline(s, 401);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(fake.posted).toEqual([{ to: 401, body: 'The list is never empty here.\n\nDrafted by accord\n' }]);
}, 300_000);

it('risk:consent a yes for a reply to a person alone is no yes of the loop', async () => {
  const s = sandbox();
  loopIs(s.repo, LOOP);
  const fake = answering();
  await decline(s, 201);

  await yes(s);

  expect(to(fake)).toEqual([201]);
  expect(pull(s.repo).loop?.yes).toBeUndefined();
  expect((await decline(s, 401)).out).toContain('held: ');
  expect(to(fake)).toEqual([201]);
}, 300_000);

it('risk:consent at auto the first round goes out at once, and review.post stays draft for everybody else', async () => {
  const s = sandbox('  bot_replies: auto\n');
  loopIs(s.repo, LOOP);
  const fake = answering();

  await fix(s, 101);
  await decline(s, 401);
  const person = await fix(s, 201);

  expect(to(fake)).toEqual([101, 401]);
  expect(fake.posted.every((p) => p.body.endsWith('Drafted by accord\n'))).toBe(true);
  expect(person.out).toContain("(review.post is draft, so a reply waits for the owner's yes)");
}, 300_000);

it('risk:consent a new loop on the same pull request does not take the yes over', async () => {
  const s = sandbox();
  const fake = answering();

  loopIs(s.repo, { ...LOOP, yes: true, closed: true });
  expect((await fix(s, 101)).out).toContain("(review.post is draft, so a reply waits for the owner's yes)");
  loopIs(s.repo, { bot: 'copilot', rounds: [{ head: HEAD, after: 900, level: 'balanced' }] });
  expect((await fix(s, 401)).out).toContain("(the replies of this loop wait for the owner's yes)");
  expect(fake.posted).toEqual([]);
}, 300_000);

it.each([
  ['the yes of the loop', { ...LOOP, yes: true as const }, ''],
  ['bot_replies auto', LOOP, '  bot_replies: auto\n'],
])('risk:consent inside the loop with %s, a decline and a question to a person are held and resolve nothing', async (_name, loop, review) => {
  const s = sandbox(review);
  loopIs(s.repo, loop);
  const fake = answering();

  // a person's own thread, the bot's thread a person answered in, and a person's thread the bot answered in
  for (const id of [201, 301, 501]) {
    const declined = await decline(s, id);
    expect(declined.out, String(id)).toContain(`held: ${keyOf(id)} (a decline, a question and an answer wait for the owner's yes at every level)`);
  }
  expect((await say(s, 'question', keyOf(201), 'Which name?')).out).toContain('held: ');
  expect((await fix(s, 201)).out).toContain("(review.post is draft, so a reply waits for the owner's yes)");

  expect(fake.posted).toEqual([]);
  expect(fake.resolved).toEqual([]);
  expect(pull(s.repo).loop?.declined).toBeUndefined();
}, 300_000);

it('risk:consent inside the loop at review.post auto a fixed reply to a person goes out as outside it, and its thread follows review.resolve', async () => {
  const s = sandbox('  post: auto\n');
  loopIs(s.repo, { ...LOOP, yes: true });
  const fake = answering();

  const r = await fix(s, 201);

  expect(to(fake)).toEqual([201]);
  expect(r.out).toContain(`left open: ${LINK}discussion_r201: review.resolve is off`);
  expect(fake.resolved).toEqual([]);

  // a person's decline, with the loop's yes given and review.post at auto
  expect((await decline(s, 501)).out).toContain("(a decline, a question and an answer wait for the owner's yes at every level)");
  expect(to(fake)).toEqual([201]);
}, 300_000);

it("risk:regression the bot's thread is resolved after a fixed and after a declined reply, with review.resolve off", async () => {
  const s = sandbox('  bot_replies: auto\n');
  loopIs(s.repo, LOOP);
  const fake = answering();

  const fixed = await fix(s, 101);
  const declined = await decline(s, 401);

  expect(fixed.out).toContain(`resolved: ${LINK}discussion_r101`);
  expect(declined.out).toContain(`resolved: ${LINK}discussion_r401`);
  expect(fake.resolved).toEqual(['PRRT_101', 'PRRT_401']);
}, 300_000);

it('risk:regression a declined reply without the reason is a usage error', async () => {
  const s = sandbox();
  loopIs(s.repo, LOOP);
  const fake = answering();

  expect((await reply(s.repo, ['--item', keyOf(101), '--kind', 'declined'])).code).toBe(2);
  expect((await decline(s, 101, ' \n')).code).toBe(2);
  expect(fake.posted).toEqual([]);
  expect(pull(s.repo).loop?.declined).toBeUndefined();
}, 300_000);

it("risk:regression each declined reply to the bot adds key, path, line and reason to the loop's record, and a discarded one leaves it", async () => {
  const s = sandbox();
  loopIs(s.repo, LOOP);
  answering();

  await decline(s, 101, 'The list is never empty here.\n');
  await say(s, 'declined', SUMMARY_KEY, 'The overview asks for nothing to change.');
  await decline(s, 101, 'The caller checks for an empty list.');

  expect(pull(s.repo).loop?.declined).toEqual([
    { key: SUMMARY_KEY, reason: 'The overview asks for nothing to change.' },
    { key: keyOf(101), path: 'src/export.ts', line: 1, reason: 'The caller checks for an empty list.' },
  ]);

  await reply(s.repo, ['--held']);
  await reply(s.repo, ['--discard', `${LINK}discussion_r101`]);

  expect(pull(s.repo).loop?.declined).toEqual([{ key: SUMMARY_KEY, reason: 'The overview asks for nothing to change.' }]);
}, 300_000);

it('risk:consent in a cloud session the loop of the ledger takes the declined items and the yes', async () => {
  const s = sandbox();
  writeFiles(s.repo, { [LEDGER]: heldSection(readFileSync(join(s.repo, LEDGER), 'utf8'), { loop: { pr: 12, loop: LOOP } }) as string });
  commitMsg(s.repo, 'the loop of #12');
  const fake = answering();

  await decline(s, 101, undefined, CLOUD);
  expect(fake.posted).toEqual([]);
  expect(ledgerLoopOf(s.repo)?.declined?.map((d) => d.reason)).toEqual(['The list is never empty here.']);

  const sent = await yes(s, CLOUD);

  expect(to(fake)).toEqual([101]);
  expect(ledgerLoopOf(s.repo)?.yes).toBe(true);
  expect(sent.out).toContain('next: push this commit before this session ends');
  expect(gitRun(s.repo, 'status', '--porcelain')).toBe('');
}, 300_000);

const silent = (s: Sandbox, key: string, env: NodeJS.ProcessEnv = {}) => reply(s.repo, ['--holds-no-point', key], env);
/** The same pull request with a colleague's review summary and a comment of the bot on the conversation too. */
const withOthers: FeedbackSpec = {
  inline: THREADS,
  reviews: [
    { id: 900, by: BOT_REVIEWS, body: SUMMARY },
    { id: 910, by: COLLEAGUE, body: 'Looks fine to me.' },
  ],
  comments: [{ id: 920, by: BOT_REVIEWS, body: 'Walkthrough of the change.' }],
};

it('risk:consent a summary of the bot that holds no point gets no reply, with a yes or without one', async () => {
  const s = sandbox('  bot_replies: auto\n');
  loopIs(s.repo, LOOP);
  const fake = answering();

  const noted = await silent(s, SUMMARY_KEY);

  expect([noted.code, noted.out, noted.err]).toEqual([0, `holds no point: ${LINK}pullrequestreview-900: no reply goes out for it\n`, '']);
  expect(pull(s.repo).loop?.noPoint).toEqual([SUMMARY_KEY]);
  expect(pull(s.repo).dismissed).toEqual([SUMMARY_KEY]);
  for (const kind of ['declined', 'answer']) {
    const r = await say(s, kind, SUMMARY_KEY, 'Nothing to change.');
    expect([r.code, r.out]).toEqual([1, `refused: ${LINK}pullrequestreview-900 is recorded as holding no point, so it gets no reply: leave its key out\n`]);
  }
  const yesGiven = await reply(s.repo, ['--item', SUMMARY_KEY, '--kind', 'answer', '--body', bodyFile('Thanks.'), '--owner-yes']);
  expect(yesGiven.code).toBe(1);
  expect(fake.posted).toEqual([]);

  // said a second time, it says the same and holds the key once
  expect((await silent(s, SUMMARY_KEY)).code).toBe(0);
  expect(pull(s.repo).loop?.noPoint).toEqual([SUMMARY_KEY]);
}, 300_000);

it('risk:regression a draft held for that summary is taken out, and the yes sends nothing for it', async () => {
  const s = sandbox();
  loopIs(s.repo, LOOP);
  const fake = answering();
  await say(s, 'declined', SUMMARY_KEY, 'The overview asks for nothing.');
  await reply(s.repo, ['--held']);

  await silent(s, SUMMARY_KEY);

  expect(pull(s.repo).held).toEqual([]);
  expect(pull(s.repo).loop?.declined).toBeUndefined();
  expect((await reply(s.repo, ['--held', '--owner-yes'])).out).toBe('held: none\n');
  expect(fake.posted).toEqual([]);
}, 300_000);

it('risk:regression a held reply that answers the summary together with another item is taken out, and that is said', async () => {
  const s = sandbox();
  loopIs(s.repo, LOOP);
  const fake = answering(withOthers);
  const colleague = `pullrequestreview-910:910:${mark([[910, 'Looks fine to me.']])}`;
  await reply(s.repo, ['--item', SUMMARY_KEY, colleague, '--kind', 'answer', '--body', bodyFile('Thanks both.')]);

  const noted = await silent(s, SUMMARY_KEY);

  expect(noted.out).toContain('note: a held reply that answered other items too was taken out: write the reply to those again\n');
  expect(pull(s.repo).held).toEqual([]);
  expect(fake.posted).toEqual([]);
}, 300_000);

it("risk:consent only the summary of the loop's bot can be recorded so: never a thread, never a person's item", async () => {
  const s = sandbox();
  loopIs(s.repo, LOOP);
  answering(withOthers);
  const others = [
    keyOf(101),
    keyOf(201),
    `pullrequestreview-910:910:${mark([[910, 'Looks fine to me.']])}`,
    `issuecomment-920:920:${mark([[920, 'Walkthrough of the change.']])}`,
  ];

  for (const key of others) {
    const r = await silent(s, key);
    expect([r.code, r.out], key).toEqual([1, `refused: ${LINK}${key.split(':')[0]} is no summary of a review by copilot, and only that can be recorded as holding no point\n`]);
  }
  const edited = await silent(s, `pullrequestreview-900:900:${mark([[900, 'what it said before']])}`);
  expect(edited.out).toBe(`refused: ${LINK}pullrequestreview-900 was changed since it was read, read it again\n`);
  expect(pull(s.repo).loop?.noPoint).toBeUndefined();
  expect(pull(s.repo).dismissed).toBeUndefined();

  for (const loop of [undefined, { ...LOOP, closed: true as const }]) {
    loopIs(s.repo, loop);
    expect((await silent(s, SUMMARY_KEY)).out).toBe("refused: no loop of a bot's reviews is open on #12, so no summary can be recorded as holding no point\n");
  }
  expect((await reply(s.repo, ['--holds-no-point', SUMMARY_KEY, '--held'])).code).toBe(2);
  expect((await silent(s, 'pullrequestreview-900')).code).toBe(2);
}, 300_000);

it('risk:regression in a cloud session the ledger keeps that the summary holds no point', async () => {
  const s = sandbox();
  writeFiles(s.repo, { [LEDGER]: heldSection(readFileSync(join(s.repo, LEDGER), 'utf8'), { loop: { pr: 12, loop: LOOP } }) as string });
  commitMsg(s.repo, 'the loop of #12');
  answering();

  const r = await silent(s, SUMMARY_KEY, CLOUD);

  expect(r.code).toBe(0);
  expect(r.out).toContain('next: push this commit before this session ends');
  expect(ledgerLoopOf(s.repo)?.noPoint).toEqual([SUMMARY_KEY]);
  expect(heldFromLedger(readFileSync(join(s.repo, LEDGER), 'utf8')).dismissed).toEqual([{ pr: 12, key: SUMMARY_KEY }]);
  expect(gitRun(s.repo, 'status', '--porcelain')).toBe('');
}, 300_000);
