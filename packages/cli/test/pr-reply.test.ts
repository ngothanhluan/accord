// `accord pr reply` answers feedback on a ticket's pull request: it reads the item again, asks the rule of core's pr/levels.ts, then posts or holds. `gh` is intercepted as in pr-feedback.test.ts (a recorded argv array,
// never a spawn), so nothing reaches GitHub; `git` stays real in temporary sandboxes.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordThreadAnswer } from '@accord-dev/accord-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { fakeFeedbackGh, feedbackAnswers } from './helpers/gh-feedback.js';
import type { FeedbackSpec, WriteReply } from './helpers/gh-feedback.js';
import { COLLEAGUE, ghFailed, githubRepo, STRANGER, VIEWER } from './helpers/gh-inbox.js';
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

const answering = (spec: FeedbackSpec, write?: WriteReply) => {
  const fake = fakeFeedbackGh(feedbackAnswers(spec), write);
  gh.answer = fake.answer;
  return fake;
};

const LEDGER = 'accord/tickets/T-1/ledger.md';
type Level = 'draft' | 'post' | 'auto';

const configAt = (level: Level): string => CONFIG + `  post: ${level}\n`;

interface Sandbox {
  repo: string;
  /** The fix commit on the ticket's branch. */
  sha: string;
}

/**
 * The repository of the fake GitHub with `level` committed on its default branch, checked out on T-1's claim branch t/T-1, which holds one fix commit and, for each ref of `recorded`, the line `accord pr thread-fix`
 * writes for it on pull request 12.
 */
function sandbox(o: { level?: Level; recorded?: string[]; attribution?: 'off'; claimed?: string } = {}): Sandbox {
  const repo = githubRepo(dirs);
  if (o.level !== undefined) {
    writeFiles(repo, { 'accord/config.yml': configAt(o.level) + (o.attribution === undefined ? '' : `  attribution: ${o.attribution}\n`) });
    commitMsg(repo, 'set review.post');
    gitRun(repo, 'push', '-q', 'origin', 'main');
  }
  if (o.claimed !== undefined) {
    // the claim stands on the default branch, and the config after it pins the running release again
    claimedUnder(repo, o.claimed);
    commitMsg(repo, 'upgrade the pin');
    gitRun(repo, 'push', '-q', 'origin', 'main');
  }
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  const sha = commitMsg(repo, 'fix: write the second value');
  record(repo, sha, o.recorded ?? ['discussion_r101']);
  return { repo, sha };
}

function record(repo: string, sha: string, refs: string[]): void {
  if (refs.length === 0) return;
  let ledger = readFileSync(join(repo, LEDGER), 'utf8');
  for (const ref of refs) ledger = recordThreadAnswer(ledger, { pr: 12, ref, sha: sha.slice(0, 12), branch: 't/T-1' }) ?? ledger;
  writeFiles(repo, { [LEDGER]: ledger });
  commitMsg(repo, 'record the fixed answer');
}

/** A file outside the repository, so that a body never shows in `git status`. */
function bodyFile(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-reply-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, text);
  return file;
}

const ONE_THREAD: FeedbackSpec = { inline: [{ id: 101, by: COLLEAGUE, body: 'off by one' }] };
const KEY = 'discussion_r101:101';
const REPLIES = 'repos/acme/app/pulls/12/comments/101/replies';
const LINK = 'https://github.com/acme/app/pull/12#discussion_r';

const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');
interface Held {
  keys: string[];
  kind: string;
  body: string;
  commit?: string;
  at: string;
}
const held = (repo: string): Held[] => (existsSync(recordFile(repo)) ? ((JSON.parse(readFileSync(recordFile(repo), 'utf8')) as { pulls: Record<string, { held: Held[] }> }).pulls['acme/app#12']?.held ?? []) : []);

const reply = (repo: string, args: string[]) => run(['pr', 'reply', 'T-1', '--pr', '12', ...args], repo);
const fixed = (s: Sandbox, file = bodyFile(`Fixed in ${s.sha.slice(0, 12)}.\n`), key = KEY) => reply(s.repo, ['--item', key, '--kind', 'fixed', '--body', file, '--commit', s.sha]);

it('risk:regression at auto, a fixed reply to a person on the own pull request is one POST into the thread, with the attribution line', async () => {
  const s = sandbox({ level: 'auto' });
  const fake = answering(ONE_THREAD);

  const r = await fixed(s);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out).toBe(`posted: ${LINK}555\n`);
  expect(fake.writes.map((w) => [w.path, w.method, w.body])).toEqual([[REPLIES, 'POST', `Fixed in ${s.sha.slice(0, 12)}.\n\nDrafted by accord\n`]]);
  // the text goes to gh in a file accord wrote in the git directory, which is gone afterwards, and no text is a field value
  const [args] = fake.writes.map((w) => w.args);
  expect(args.slice(0, 4)).toEqual(['api', REPLIES, '--method', 'POST']);
  expect(args[4]).toBe('-F');
  expect(args[5]).toMatch(/^body=@.*[/\\]\.git[/\\]accord-reply-\d+\.md$/);
  expect(existsSync(args[5].slice('body=@'.length))).toBe(false);
  expect(held(s.repo)).toEqual([]);
}, 300_000);

it.each(['draft', 'post'] as const)('risk:consent at %s the same reply is not sent: it stands in the record with its key and kind', async (level) => {
  const s = sandbox({ level });
  const fake = answering(ONE_THREAD);

  const r = await fixed(s);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out).toBe(`held: ${KEY} (review.post is ${level}, so a reply waits for the owner's yes)\n`);
  expect(fake.writes).toEqual([]);
  expect(held(s.repo)).toEqual([{ keys: [KEY], kind: 'fixed', body: `Fixed in ${s.sha.slice(0, 12)}.`, commit: s.sha, at: expect.any(String) }]);
  expect(gitRun(s.repo, 'status', '--porcelain')).toBe('');
}, 300_000);

it('risk:consent a level set only in the working tree does not count: the default branch says draft', async () => {
  const s = sandbox({ level: 'draft' });
  writeFiles(s.repo, { 'accord/config.yml': configAt('auto') });
  const fake = answering(ONE_THREAD);

  const r = await fixed(s);

  expect([r.code, r.err]).toEqual([0, '']);
  expect(r.out).toContain('held: ' + KEY);
  expect(fake.writes).toEqual([]);
}, 300_000);

it('risk:consent a fixed reply without the record of its fix, or whose text does not name the commit, is refused and neither sent nor held', async () => {
  const s = sandbox({ level: 'auto', recorded: [] });
  const fake = answering(ONE_THREAD);

  const unrecorded = await fixed(s);
  expect([unrecorded.code, unrecorded.out]).toEqual([1, 'refused: a fixed reply needs the record of its fix, and there is none\n']);

  record(s.repo, s.sha, ['discussion_r101']);
  const unnamed = await fixed(s, bodyFile('Fixed.\n'));
  expect([unnamed.code, unnamed.out]).toEqual([1, `refused: the text does not name the commit ${s.sha.slice(0, 12)}\n`]);

  expect(fake.writes).toEqual([]);
  expect(held(s.repo)).toEqual([]);
}, 300_000);

const DANA = COLLEAGUE;
/** Two threads on one line, a review with text and a comment on the conversation. */
const BUSY: FeedbackSpec = {
  reviews: [{ id: 7, by: DANA, body: 'rename it' }],
  inline: [
    { id: 101, by: DANA, body: 'off by one' },
    { id: 202, by: DANA, body: 'why here' },
  ],
  comments: [{ id: 900, by: DANA, body: 'and the docs?' }],
};
const THREAD_A = 'discussion_r101:101';
const THREAD_B = 'discussion_r202:202';
const REVIEW = 'pullrequestreview-7:7';
const COMMENT = 'issuecomment-900:900';
const CONVERSATION = 'repos/acme/app/issues/12/comments';
const repliesTo = (id: number): string => `repos/acme/app/pulls/12/comments/${id}/replies`;
const ALL = ['discussion_r101', 'discussion_r202', 'pullrequestreview-7', 'issuecomment-900'];

const say = (repo: string, key: string | string[], kind: string, text: string, more: string[] = []) =>
  reply(repo, [...[key].flat().flatMap((k) => ['--item', k]), '--kind', kind, '--body', bodyFile(text), ...more]);
const listed = (repo: string) => reply(repo, ['--held']);
const send = (repo: string) => reply(repo, ['--held', '--owner-yes']);
const heldKeys = (repo: string): string[] => held(repo).map((h) => h.keys.join(' '));
const NEW_COMMENT = 'https://github.com/acme/app/pull/12#issuecomment-';

it('risk:regression items without a thread are answered in one comment, and two threads on one line get a reply each', async () => {
  const s = sandbox({ level: 'auto', recorded: ALL });
  const fake = answering(BUSY);
  const text = `Fixed in ${s.sha.slice(0, 7)}.`;

  const both = await say(s.repo, [REVIEW, COMMENT], 'fixed', text, ['--commit', s.sha]);
  expect([both.code, both.out]).toEqual([0, `posted: ${NEW_COMMENT}555\n`]);
  for (const key of [THREAD_A, THREAD_B]) expect((await say(s.repo, key, 'fixed', text, ['--commit', s.sha])).code).toBe(0);

  expect(fake.writes.map((w) => w.path)).toEqual([CONVERSATION, repliesTo(101), repliesTo(202)]);
}, 300_000);

it.each(['declined', 'question', 'answer'])('risk:consent a %s reply waits at auto too, and goes out once the owner says yes', async (kind) => {
  const s = sandbox({ level: 'auto' });
  const fake = answering(ONE_THREAD);
  const text = 'The list is never empty here.';

  const waits = await say(s.repo, KEY, kind, text);
  expect([waits.code, waits.out]).toEqual([0, `held: ${KEY} (a decline, a question and an answer wait for the owner's yes at every level)\n`]);
  expect(fake.writes).toEqual([]);

  const yes = await say(s.repo, KEY, kind, text, ['--owner-yes']);
  expect([yes.code, yes.out]).toEqual([0, `posted: ${LINK}555\n`]);
  // the owner saw the text, so no line says accord drafted it; the draft held before goes with the posted reply
  expect(fake.writes.map((w) => w.body)).toEqual([text + '\n']);
  expect(held(s.repo)).toEqual([]);
}, 300_000);

it('risk:consent at auto only a person or Copilot on the own pull request is answered without a yes', async () => {
  const s = sandbox({ level: 'auto' });
  const text = `Fixed in ${s.sha}.`;
  const waits = "held: discussion_r101:101 (only a reply to a person or Copilot goes out without the owner's yes)\n";
  const cases: [string, FeedbackSpec, string][] = [
    ['somebody outside the repository', { inline: [{ id: 101, by: STRANGER }] }, waits],
    ['another bot', { inline: [{ id: 101, by: { login: 'ci', type: 'Bot' } }] }, waits],
    ["another person's pull request", { ...ONE_THREAD, pull: { author: 'dana' } }, "held: discussion_r101:101 (the pull request is not the owner's own, so the reply waits for the owner's yes)\n"],
    ['Copilot', { inline: [{ id: 101, by: { login: 'copilot-pull-request-reviewer', type: 'Bot' } }] }, `posted: ${LINK}555\n`],
  ];
  for (const [name, spec, out] of cases) {
    const fake = answering(spec);
    const r = await say(s.repo, KEY, 'fixed', text, ['--commit', s.sha]);
    expect([r.code, r.out, fake.writes.length], name).toEqual([0, out, out.startsWith('posted') ? 1 : 0]);
  }
}, 300_000);

it('risk:regression review.attribution off leaves the line away', async () => {
  const s = sandbox({ level: 'auto', attribution: 'off' });
  const fake = answering(ONE_THREAD);

  expect((await fixed(s)).code).toBe(0);
  expect(fake.writes.map((w) => w.body)).toEqual([`Fixed in ${s.sha.slice(0, 12)}.\n`]);
}, 300_000);

it('risk:regression a text that ends with the attribution line gets no second one, and a tab is listed as spaces', async () => {
  const s = sandbox({ level: 'auto' });
  const fake = answering(ONE_THREAD);

  expect((await fixed(s, bodyFile(`Fixed in ${s.sha}.\n\nDrafted by accord\n`))).code).toBe(0);
  expect(fake.writes.map((w) => w.body)).toEqual([`Fixed in ${s.sha}.\n\nDrafted by accord\n`]);

  await say(s.repo, KEY, 'declined', 'No:\n\n\tkeep();');
  // the fixed reply above is not in this fake's thread, so the decline is held for the same item
  expect((await listed(s.repo)).out).toBe(`held: 1 declined ${LINK}101\n> No:\n>\n>     keep();\n`);
}, 300_000);

it('risk:consent a ticket from before the record of a fix holds its fixed reply at auto', async () => {
  const s = sandbox({ level: 'auto', recorded: [], claimed: '0.33.0' });
  const fake = answering(ONE_THREAD);

  const r = await fixed(s);

  expect([r.code, r.out]).toEqual([0, `held: ${KEY} (this ticket is from before accord kept the record of a fix, so the reply waits for the owner's yes)\n`]);
  expect(fake.writes).toEqual([]);
  expect((await send(s.repo)).out).toBe(`posted: ${LINK}555\n`);
}, 300_000);

it('risk:security what cannot be a reply is refused, and nothing is sent or held', async () => {
  const s = sandbox({ level: 'auto' });
  const fake = answering(BUSY);
  const file = bodyFile('no');
  const usage: [string, string[]][] = [
    ['no item', ['--kind', 'declined', '--body', file]],
    ['a key without its comment', ['--item', 'discussion_r101', '--kind', 'declined', '--body', file]],
    ['a thread and a summary item', ['--item', THREAD_A, '--item', COMMENT, '--kind', 'declined', '--body', file]],
    ['two threads', ['--item', THREAD_A, '--item', THREAD_B, '--kind', 'declined', '--body', file]],
    ['an item twice', ['--item', COMMENT, '--item', COMMENT, '--kind', 'declined', '--body', file]],
    ['an unknown kind', ['--item', THREAD_A, '--kind', 'approve', '--body', file]],
    ['an empty body', ['--item', THREAD_A, '--kind', 'declined', '--body', bodyFile(' \n\n ')]],
    ['a body over 60000 characters', ['--item', THREAD_A, '--kind', 'declined', '--body', bodyFile('x'.repeat(60_001))]],
    ['no body file', ['--item', THREAD_A, '--kind', 'declined', '--body', join(s.repo, 'nothing.md')]],
    ['a fixed reply with no commit', ['--item', THREAD_A, '--kind', 'fixed', '--body', file]],
    ['a commit on a decline', ['--item', THREAD_A, '--kind', 'declined', '--body', file, '--commit', s.sha]],
    ['--held with a text', ['--held', '--body', file]],
  ];
  for (const [name, args] of usage) {
    const r = await reply(s.repo, args);
    expect([r.code, r.out], name).toEqual([2, '']);
  }
  expect(fake.calls).toEqual([]);

  const unknown = await say(s.repo, 'discussion_r999:999', 'declined', 'no', ['--owner-yes']);
  expect([unknown.code, unknown.out]).toEqual([1, 'refused: no item discussion_r999 on #12: read the feedback again\n']);
  expect(fake.writes).toEqual([]);
  expect(held(s.repo)).toEqual([]);
}, 300_000);

it("risk:security a pull request that is on no branch of the ticket, or a checkout on none, is a usage error and nothing is sent", async () => {
  const s = sandbox({ level: 'auto' });
  for (const [name, pull, why] of [
    ['another branch', { branch: 'topic' }, 'is on topic, which is no branch of T-1'],
    ['a fork with a branch of that name', { from: 'someone/app' }, 'is on t/T-1 of another repository, which is no branch of T-1'],
  ] as const) {
    const fake = answering({ ...ONE_THREAD, pull });
    const r = await say(s.repo, KEY, 'declined', 'no', ['--owner-yes']);
    expect([r.code, fake.writes.length], name).toEqual([2, 0]);
    expect(r.err, name).toContain(why);
  }
  gitRun(s.repo, 'switch', '-q', 'main');
  const fake = answering(ONE_THREAD);
  const r = await say(s.repo, KEY, 'declined', 'no', ['--owner-yes']);
  expect([r.code, fake.calls.length]).toEqual([2, 0]);
  expect(r.err).toContain('this checkout is on main, which is no branch of T-1');
}, 300_000);

it('risk:concurrency a thread that got a newer comment since it was read is not answered, with or without a yes', async () => {
  const s = sandbox({ level: 'auto' });
  const fake = answering({ inline: [{ id: 101, by: DANA }, { id: 300, by: DANA, replyTo: 101, body: 'and this' }] });

  for (const more of [[], ['--owner-yes']]) {
    const r = await say(s.repo, KEY, 'fixed', `Fixed in ${s.sha}.`, ['--commit', s.sha, ...more]);
    expect([r.code, r.out]).toEqual([1, `refused: ${LINK}101 has a newer comment, read it again\n`]);
  }
  expect(fake.writes).toEqual([]);
  expect(held(s.repo)).toEqual([]);
}, 300_000);

it('risk:data-loss a send that fails keeps the text, and the next run finds it on the pull request instead of sending it twice', async () => {
  const s = sandbox({ level: 'auto' });
  const first = answering(ONE_THREAD, () => ghFailed('HTTP 502: Bad Gateway\n'));

  const failed = await fixed(s);
  expect([failed.code, failed.out]).toEqual([2, `unavailable: HTTP 502: Bad Gateway\nheld: ${KEY} (the reply was not confirmed, so it is kept)\n`]);
  expect(heldKeys(s.repo)).toEqual([KEY]);

  // GitHub had taken it all the same: its text stands in the thread, as this account's
  const again = answering({ inline: [...(ONE_THREAD.inline ?? []), { id: 555, by: VIEWER, replyTo: 101, body: first.writes[0].body.replace(/\n/g, '\r\n') }] });
  const found = await fixed(s);
  expect([found.code, found.out]).toEqual([0, `already posted: ${LINK}555\n`]);
  expect(again.writes).toEqual([]);
  expect(held(s.repo)).toEqual([]);
}, 300_000);

it('risk:regression a comment that already answers the items is not sent again, and an older one of the same text does not count', async () => {
  const s = sandbox({ level: 'auto', recorded: ALL });
  const text = `Fixed in ${s.sha}.`;
  const later = '2026-12-21T10:00:00Z';
  const summary = answering({ ...BUSY, comments: [...(BUSY.comments ?? []), { id: 901, by: VIEWER, body: text, at: later }] });
  const one = await say(s.repo, [REVIEW, COMMENT], 'fixed', text, ['--commit', s.sha]);
  expect([one.code, one.out, summary.writes.length]).toEqual([0, `already posted: ${NEW_COMMENT}901\n`, 0]);

  // the reviewer wrote again after the same words: they answer the new comment, which is a new reply
  const thread = answering({
    inline: [
      { id: 101, by: DANA },
      { id: 200, by: VIEWER, replyTo: 101, body: text },
      { id: 300, by: DANA, replyTo: 101, at: later, body: 'still wrong' },
    ],
  });
  const two = await say(s.repo, 'discussion_r101:300', 'fixed', text, ['--commit', s.sha]);
  expect([two.code, two.out, thread.writes.length]).toEqual([0, `posted: ${LINK}555\n`, 1]);
}, 300_000);

it('risk:regression --held lists number, kind, link and text, and with the yes sends them in the order made; a failure stops there and keeps the rest', async () => {
  const s = sandbox({ level: 'draft' });
  answering(BUSY);
  const refs = gitRun(s.repo, 'for-each-ref');
  await say(s.repo, THREAD_A, 'declined', 'No: the list is never empty.\n\nSee `src\\export.ts`.\u001b[2J');
  await say(s.repo, THREAD_B, 'question', 'Which case?');
  await say(s.repo, [COMMENT, REVIEW], 'answer', 'In the README.');
  expect([gitRun(s.repo, 'status', '--porcelain'), gitRun(s.repo, 'for-each-ref')]).toEqual(['', refs]);

  const list = await listed(s.repo);
  expect([list.code, list.out]).toEqual([
    0,
    [
      `held: 1 declined ${LINK}101`,
      '> No: the list is never empty.',
      '>',
      '> See `src\\export.ts`.<U+001B>[2J',
      `held: 2 question ${LINK}202`,
      '> Which case?',
      `held: 3 answer ${NEW_COMMENT}900 https://github.com/acme/app/pull/12#pullrequestreview-7`,
      '> In the README.',
      '',
    ].join('\n'),
  ]);

  const broken = answering(BUSY, (_, n) => (n === 2 ? ghFailed('HTTP 502: Bad Gateway\n') : `${554 + n}\n`));
  const first = await send(s.repo);
  expect([first.code, first.out]).toEqual([2, `posted: ${LINK}555\nunavailable: HTTP 502: Bad Gateway\n`]);
  expect(broken.writes.map((w) => w.path)).toEqual([repliesTo(101), repliesTo(202)]);
  expect(heldKeys(s.repo)).toEqual([THREAD_B, `${COMMENT} ${REVIEW}`]);

  const mended = answering(BUSY);
  const rest = await send(s.repo);
  expect([rest.code, rest.out]).toEqual([0, `posted: ${LINK}555\nposted: ${NEW_COMMENT}556\n`]);
  expect(mended.writes.map((w) => [w.path, w.body])).toEqual([
    [repliesTo(202), 'Which case?\n'],
    [CONVERSATION, 'In the README.\n'],
  ]);
  expect(held(s.repo)).toEqual([]);
  const none = await listed(s.repo);
  expect([none.code, none.out]).toEqual([0, 'held: none\n']);
}, 300_000);

it('risk:consent the yes does not reach a draft held after the list was shown', async () => {
  const s = sandbox({ level: 'draft' });
  const fake = answering(BUSY);
  await say(s.repo, THREAD_A, 'declined', 'No.');
  await listed(s.repo);
  await say(s.repo, THREAD_B, 'question', 'Which case?');

  const first = await send(s.repo);
  expect([first.code, first.out]).toEqual([0, `posted: ${LINK}555\nheld: ${THREAD_B} (held after the list was shown: run --held and show it first)\n`]);
  expect(fake.writes.map((w) => w.path)).toEqual([repliesTo(101)]);

  await listed(s.repo);
  expect((await send(s.repo)).out).toBe(`posted: ${LINK}556\n`);
}, 300_000);

it('risk:consent a held draft whose item changed is not sent and stays, and the others go out', async () => {
  const s = sandbox({ level: 'draft' });
  answering(BUSY);
  await say(s.repo, THREAD_A, 'declined', 'No.');
  await say(s.repo, THREAD_B, 'declined', 'No either.');
  const fake = answering({ ...BUSY, inline: [...(BUSY.inline ?? []), { id: 300, by: DANA, replyTo: 101 }] });

  const r = await send(s.repo);

  expect([r.code, r.out]).toEqual([1, `refused: ${LINK}101 has a newer comment, read it again\nposted: ${LINK}555\n`]);
  expect(fake.writes.map((w) => w.path)).toEqual([repliesTo(202)]);
  expect(heldKeys(s.repo)).toEqual([THREAD_A]);
}, 300_000);

it('risk:data-loss a record that cannot be read is moved aside and said, not written over', async () => {
  const s = sandbox({ level: 'draft' });
  answering(BUSY);
  mkdirSync(join(s.repo, '.git', 'accord'), { recursive: true });
  writeFileSync(recordFile(s.repo), '{"version":1,"pulls":{half');

  const r = await say(s.repo, THREAD_A, 'declined', 'No.');

  expect(r.code).toBe(0);
  const aside = readdirSync(join(s.repo, '.git', 'accord')).find((f) => f.startsWith('pr-work.json.unread-'))!;
  expect(r.out).toContain('note: the record of held replies could not be read; it was moved to ');
  expect(r.out).toContain(aside);
  expect(readFileSync(join(s.repo, '.git', 'accord', aside), 'utf8')).toBe('{"version":1,"pulls":{half');
  expect(heldKeys(s.repo)).toEqual([THREAD_A]);

  writeFileSync(recordFile(s.repo), 'broken');
  const list = await listed(s.repo);
  expect([list.code, list.out.split('\n')[1]]).toEqual([0, 'held: none']);
  expect(list.out).toContain('it was moved to ');
}, 300_000);

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

/** Loaded before the built CLI: answers its `gh` reads from the environment, and waits at the last read until a second run has come that far, so that both write the record at once. A write is a failure. */
const FAKE_GH = `
import cp from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = cp.execFileSync;
const answers = JSON.parse(process.env.FAKE_GH);
cp.execFileSync = (file, args, options) => {
  if (file !== 'gh') return real(file, args, options);
  if (args.includes('--method')) throw new Error('a write in a run that only holds');
  if (args[1] === 'graphql') {
    writeFileSync(process.env.FAKE_GH_MEET + '/' + process.pid, '');
    const stop = Date.now() + 120000;
    while (readdirSync(process.env.FAKE_GH_MEET).length < 2 && Date.now() < stop) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
  return answers[args[1]];
};
syncBuiltinESMExports();
`;

it('risk:concurrency two processes that each hold a draft at once leave both in the file', async () => {
  const s = sandbox({ level: 'draft' });
  const folder = mkdtempSync(join(tmpdir(), 'accord-fake-gh-'));
  dirs.push(folder);
  const preload = join(folder, 'fake-gh.mjs');
  const meet = join(folder, 'meet');
  mkdirSync(meet);
  writeFileSync(preload, FAKE_GH);
  const answers = feedbackAnswers(BUSY);
  const env = {
    ...process.env,
    FAKE_GH_MEET: meet,
    FAKE_GH: JSON.stringify({ user: answers.user, 'repos/acme/app/pulls/12': answers.pull, 'repos/acme/app/pulls/12/reviews': answers.reviews, 'repos/acme/app/pulls/12/comments': answers.inline, [CONVERSATION]: answers.comments, graphql: answers.threads }),
  };
  const holds = (key: string): Promise<[number | null, string]> =>
    new Promise((done) => {
      const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, cli, 'pr', 'reply', 'T-1', '--pr', '12', '--item', key, '--kind', 'declined', '--body', bodyFile('No.')], { cwd: s.repo, env });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('close', (code) => done([code, out]));
    });

  const both = await Promise.all([holds(THREAD_A), holds(THREAD_B)]);

  const waits = "a decline, a question and an answer wait for the owner's yes at every level";
  expect(both).toEqual([
    [0, `held: ${THREAD_A} (${waits})\n`],
    [0, `held: ${THREAD_B} (${waits})\n`],
  ]);
  expect(heldKeys(s.repo).sort()).toEqual([THREAD_A, THREAD_B]);
}, 300_000);
