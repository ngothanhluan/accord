// `accord pr reply` answers feedback on a ticket's pull request: it reads the item again, asks the rule of core's pr/levels.ts, then posts or holds. `gh` is intercepted as in pr-feedback.test.ts (a recorded argv array,
// never a spawn), so nothing reaches GitHub; `git` stays real in temporary sandboxes.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordThreadAnswer } from '@accord-dev/accord-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { fakeFeedbackGh, feedbackAnswers } from './helpers/gh-feedback.js';
import type { FeedbackSpec, WriteReply } from './helpers/gh-feedback.js';
import { COLLEAGUE, githubRepo } from './helpers/gh-inbox.js';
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
function sandbox(o: { level?: Level; recorded?: string[] } = {}): Sandbox {
  const repo = githubRepo(dirs);
  if (o.level !== undefined) {
    writeFiles(repo, { 'accord/config.yml': configAt(o.level) });
    commitMsg(repo, 'set review.post');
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
