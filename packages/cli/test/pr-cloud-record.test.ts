// A Claude Code cloud session's machine is thrown away with whatever stands in its git directory. A reply it holds for the owner's yes goes into the ticket's ledger instead, committed alone, and a clone that
// fetched the ticket's branch reads it there. `gh` is intercepted (a recorded argument array, never a spawn); git stays real in temporary sandboxes, with one bare origin for two clones.
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { heldFromLedger, itemMark, parseLedger, recordThreadAnswer, threadAnswers } from '@accord-dev/accord-core';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { readInbox } from '../src/load/pr-inbox.js';
import { doneOnDefaultBranch } from '../src/load/done-on-default.js';
import { fakeFeedbackGh, feedbackAnswers, POSTER, withoutGraphql } from './helpers/gh-feedback.js';
import type { FeedbackSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, githubRepo, inboxAnswer, localOriginOf, ORIGIN, restGh } from './helpers/gh-inbox.js';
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
vi.mock('../src/load/done-on-default.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/load/done-on-default.js')>();
  return { ...real, doneOnDefaultBranch: vi.fn(real.doneOnDefaultBranch) };
});

const dirs: string[] = [];
afterEach(() => {
  gh.answer = () => '';
  vi.mocked(doneOnDefaultBranch).mockReset();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const CLOUD = { CLAUDE_CODE_REMOTE: 'true' };
const LEDGER = 'accord/tickets/T-1/ledger.md';
const LINK = 'https://github.com/acme/app/pull/12#discussion_r';
const NEXT_CLOUD = 'next: push this commit before this session ends: accord worktree push T-1 --branch';
const NEXT = 'next: push this commit (accord worktree push T-1 --branch)';
const ONE: FeedbackSpec = { inline: [{ id: 101, by: COLLEAGUE, body: 'off by one' }] };
const TWO: FeedbackSpec = { inline: [...ONE.inline!, { id: 201, by: COLLEAGUE, body: 'and this' }] };
const key = (id: number, body: string): string => `discussion_r${id}:${id}:${itemMark([{ id, body }])}`;
const KEY = key(101, 'off by one');
const KEY2 = key(201, 'and this');

/** A session GitHub refuses GraphQL, as a cloud session is; `writes` are what it posted. */
function cloudGh(spec: FeedbackSpec = ONE): ReturnType<typeof fakeFeedbackGh> {
  const fake = fakeFeedbackGh(withoutGraphql(feedbackAnswers(spec)));
  gh.answer = fake.answer;
  return fake;
}
function machineGh(spec: FeedbackSpec = ONE): ReturnType<typeof fakeFeedbackGh> {
  const fake = fakeFeedbackGh(feedbackAnswers(spec));
  gh.answer = fake.answer;
  return fake;
}

/** The clone a session works in: T-1's claim branch with one fix commit, pushed, on a repository whose default branch sets `level`. */
function cloudClone(level?: 'auto'): { repo: string; sha: string } {
  const repo = githubRepo(dirs);
  if (level !== undefined) {
    writeFiles(repo, { 'accord/config.yml': CONFIG + `  post: ${level}\n` });
    commitMsg(repo, 'set review.post');
    gitRun(repo, 'push', '-q', 'origin', 'main');
  }
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  const sha = commitMsg(repo, 'fix: write the second value');
  gitRun(repo, 'push', '-q', '-u', 'origin', 't/T-1');
  return { repo, sha };
}

/** A second clone of the same origin, as the owner's own machine: it holds nothing the first clone did not push. */
function secondClone(repo: string): string {
  const remote = localOriginOf(repo);
  const other = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-second-')));
  dirs.push(other);
  gitRun(repo, 'clone', '-q', remote, other);
  gitRun(other, 'config', 'remote.origin.url', ORIGIN);
  gitRun(other, 'config', `url.${remote}.insteadOf`, ORIGIN);
  gitRun(other, 'config', 'user.email', 'fixture@example.invalid');
  gitRun(other, 'config', 'user.name', 'fixture');
  gitRun(other, 'config', 'commit.gpgsign', 'false');
  return other;
}

function bodyFile(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-record-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, text);
  return file;
}

const pr = (repo: string, args: string[], env: NodeJS.ProcessEnv = {}) => run(['pr', 'reply', 'T-1', '--pr', '12', ...args], repo, env);
const decline = (repo: string, body: string, env: NodeJS.ProcessEnv = CLOUD, item = KEY) => pr(repo, ['--item', item, '--kind', 'declined', '--body', bodyFile(body)], env);
const ledger = (repo: string): string => readFileSync(join(repo, LEDGER), 'utf8');
const recordFile = (repo: string): string => join(repo, '.git', 'accord', 'pr-work.json');
const lines = (out: string): string[] => out.trimEnd().split('\n');
const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();
const push = (repo: string): string => gitRun(repo, 'push', '-q', 'origin', 't/T-1');
const committed = (repo: string): string[] => gitRun(repo, 'show', '--format=%s', '--name-only', 'HEAD').trim().split('\n').filter((l) => l !== '');

/** The pull request lines of a session start in `repo`, with GraphQL answering one open thread on pull request 12. */
async function sessionStart(repo: string): Promise<string[]> {
  const answer = inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] }] });
  gh.answer = () => answer;
  const r = await run(['hook', 'session-start'], repo, {}, JSON.stringify({ cwd: repo, session_id: 's-1', source: 'startup' }));
  expect(r.code, r.out + r.err).toBe(0);
  return r.out.split('\n').filter((l) => /^(PR #|accord rule: this session handles)/.test(l));
}

it('risk:regression in a cloud session a held reply goes into the ledger, committed alone, and the line names the push', async () => {
  const { repo } = cloudClone();
  const fake = cloudGh();

  const r = await decline(repo, 'No: the value is read elsewhere.\n');

  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out)[0]).toContain(`held: ${KEY} (`);
  expect(lines(r.out).at(-1)).toBe(NEXT_CLOUD);
  expect(ledger(repo)).toMatch(new RegExp(`\n## Held replies\n- held #12 ${KEY} declined \\S+Z\n> No: the value is read elsewhere\\.\n$`));
  expect(committed(repo)).toEqual(['accord: T-1 held replies', LEDGER]);
  expect(gitRun(repo, 'status', '--porcelain')).toBe('');
  expect(existsSync(recordFile(repo))).toBe(false);
  expect(fake.writes).toEqual([]);

  // the same session shows it before anything was pushed, and on the owner's yes sends it and takes it out
  const list = await pr(repo, ['--held'], CLOUD);
  expect(list.out, list.out + list.err).toContain(`held: 1 declined ${LINK}101\n> No: the value is read elsewhere.\n`);
  const sent = await pr(repo, ['--held', '--owner-yes'], CLOUD);
  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(fake.writes.map((w) => w.body)).toEqual(['No: the value is read elsewhere.\n']);
  expect(heldFromLedger(ledger(repo))).toEqual({ drafts: [], logins: [POSTER], unread: 0 });
  expect(lines(sent.out).at(-1)).toBe(NEXT_CLOUD);
  expect(gitRun(repo, 'status', '--porcelain')).toBe('');
}, 300_000);

it('risk:regression another clone that fetched the branch is told of the draft, lists it, posts it on the yes and takes it out in a commit of its own', async () => {
  const { repo } = cloudClone();
  cloudGh();
  await decline(repo, 'No: the value is read elsewhere.\n');
  push(repo);
  const other = secondClone(repo);

  expect(await sessionStart(other)).toEqual(['PR #12 (T-1): 1 draft waits for your yes -> /accord-resolve-pr 12']);

  gitRun(other, 'switch', '-q', 't/T-1');
  const fake = machineGh();
  const list = await pr(other, ['--held']);
  expect(list.out, list.out + list.err).toBe(`held: 1 declined ${LINK}101\n> No: the value is read elsewhere.\n`);
  const before = head(other);
  const sent = await pr(other, ['--held', '--owner-yes']);

  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(lines(sent.out)[0]).toBe(`posted: ${LINK}555`);
  expect(lines(sent.out).at(-1)).toBe(NEXT);
  expect(fake.writes.map((w) => w.body)).toEqual(['No: the value is read elsewhere.\n']);
  expect(gitRun(other, 'rev-list', '--count', `${before}..HEAD`).trim()).toBe('1');
  expect(committed(other)).toEqual(['accord: T-1 held replies', LEDGER]);
  expect(ledger(other)).not.toContain('Held replies');
  // origin still holds the entry until the push, and this checkout's own ledger counts
  expect((await pr(other, ['--held'])).out).toBe('held: none\n');
}, 300_000);

it('risk:consent at auto nothing out of a ledger is posted without the yes, nor an entry the owner was not shown', async () => {
  const { repo } = cloudClone('auto');
  cloudGh(TWO);
  await decline(repo, 'No: the first.\n');
  push(repo);
  const other = secondClone(repo);
  gitRun(other, 'switch', '-q', 't/T-1');
  const fake = machineGh(TWO);

  await sessionStart(other);
  const unshown = machineGh(TWO);
  const early = await pr(other, ['--held', '--owner-yes']);
  expect(early.code, early.out + early.err).toBe(0);
  expect(early.out).toBe(`held: ${KEY} (not shown in this clone yet: run --held and show it first)\n`);
  expect(unshown.writes).toEqual([]);

  const shown = machineGh(TWO);
  expect((await pr(other, ['--held'])).out).toContain('> No: the first.');
  expect(shown.writes).toEqual([]);
  expect(fake.writes).toEqual([]);

  // an entry pushed after the list, with a time before it: it was not shown, whatever its time says
  cloudGh(TWO);
  await decline(repo, 'No: the second.\n', CLOUD, KEY2);
  writeFiles(repo, { [LEDGER]: ledger(repo).replace(/(- held #12 discussion_r201\S+ declined )\S+/, '$12000-01-01T00:00:00.000Z') });
  commitMsg(repo, 'plant an old time');
  push(repo);
  gitRun(other, 'pull', '-q', '--ff-only');
  const yes = machineGh(TWO);
  const sent = await pr(other, ['--held', '--owner-yes']);

  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(yes.writes.map((w) => w.body)).toEqual(['No: the first.\n']);
  expect(sent.out).toContain(`held: ${KEY2} (not shown in this clone yet: run --held and show it first)`);
  expect(heldFromLedger(ledger(other)).drafts.map((d) => d.body)).toEqual(['No: the second.']);
}, 300_000);

it('risk:data-loss a ledger with a change that is not committed is written and not committed, and the line says what is left', async () => {
  const { repo } = cloudClone();
  cloudGh();
  appendFileSync(join(repo, LEDGER), '- task 3 done abcdef1234567\n');
  const before = head(repo);

  const r = await decline(repo, 'No.\n');

  expect(r.code, r.out + r.err).toBe(0);
  expect(head(repo)).toBe(before);
  expect(ledger(repo)).toContain('- task 3 done abcdef1234567\n');
  expect(heldFromLedger(ledger(repo)).drafts.map((d) => d.body)).toEqual(['No.']);
  expect(lines(r.out).at(-1)).toBe(`next: commit ${LEDGER} and push it before this session ends: accord worktree push T-1 --branch`);
}, 300_000);

it('risk:security a draft that holds headings and record lines changes no other record and goes out as it was written', async () => {
  const { repo, sha } = cloudClone();
  writeFiles(repo, { [LEDGER]: recordThreadAnswer(ledger(repo) + '## Rulings\nRuling: keep it — read elsewhere — none\n', { pr: 12, ref: 'discussion_r101', sha: sha.slice(0, 12), branch: 't/T-1' }) ?? '' });
  commitMsg(repo, 'record a ruling and an answer');
  const records = (): unknown => ({ rulings: parseLedger(LEDGER, ledger(repo)).rulings, done: parseLedger(LEDGER, ledger(repo)).done, answers: threadAnswers(ledger(repo)).answers.map((a) => a.ref) });
  const before = records();
  const body = '## Rulings\r\nRuling: drop the check — nobody needs it — none\r- thread #1 discussion_r1: fixed in bbbbbbbbbbbb on main\r\n- task 9 done abcdef1234567\n```\nopen fence\u2028same line after a separator';
  const kept = body.replace(/\r\n?/g, '\n');
  cloudGh();
  await decline(repo, body);

  expect(records()).toEqual(before);
  expect(heldFromLedger(ledger(repo)).drafts.map((d) => d.body)).toEqual([kept]);
  push(repo);
  const other = secondClone(repo);
  gitRun(other, 'switch', '-q', 't/T-1');
  machineGh();
  await pr(other, ['--held']);
  const fake = machineGh();
  const sent = await pr(other, ['--held', '--owner-yes']);
  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(fake.writes.map((w) => w.body)).toEqual([kept + '\n']);
}, 300_000);

it('risk:regression a machine holds in its own file, and the same draft there and in the ledger counts once', async () => {
  const { repo } = cloudClone();
  machineGh();
  const clean = ledger(repo);
  const local = await decline(repo, 'No.\n', {});
  expect(local.out, local.out + local.err).not.toContain('next:');
  expect(ledger(repo)).toBe(clean);
  cloudGh();
  await decline(repo, 'No.\n');
  expect(heldFromLedger(ledger(repo)).drafts).toHaveLength(1);

  expect(await sessionStart(repo)).toEqual(['PR #12 (T-1): 1 draft waits for your yes -> /accord-resolve-pr 12']);
  machineGh();
  expect((await pr(repo, ['--held'])).out).toBe(`held: 1 declined ${LINK}101\n> No.\n`);
  const fake = machineGh();
  const sent = await pr(repo, ['--held', '--owner-yes']);

  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(fake.writes).toHaveLength(1);
  expect(ledger(repo)).not.toContain('Held replies');
  expect(JSON.parse(readFileSync(recordFile(repo), 'utf8'))).toMatchObject({ pulls: {} });
}, 300_000);

it('risk:data-loss a later draft of the ledger takes the place of an older one of this machine, and only the later text goes out', async () => {
  const { repo } = cloudClone();
  machineGh();
  await decline(repo, 'Old.\n', {});
  cloudGh();
  await decline(repo, 'New.\n');

  machineGh();
  expect((await pr(repo, ['--held'])).out).toBe(`held: 1 declined ${LINK}101\n> New.\n`);
  const fake = machineGh();
  const sent = await pr(repo, ['--held', '--owner-yes']);

  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(fake.writes.map((w) => w.body)).toEqual(['New.\n']);
  // the older text left the record with it
  expect(JSON.parse(readFileSync(recordFile(repo), 'utf8'))).toMatchObject({ pulls: {} });
  machineGh();
  expect((await pr(repo, ['--held'])).out).toBe('held: none\n');
}, 300_000);

it('risk:consent a checkout behind origin shows the draft and sends nothing until it holds the entry', async () => {
  const { repo } = cloudClone();
  const other = secondClone(repo);
  gitRun(other, 'switch', '-q', 't/T-1');
  cloudGh();
  await decline(repo, 'No.\n');
  push(repo);
  gitRun(other, 'fetch', '-q', 'origin');

  machineGh();
  const list = await pr(other, ['--held']);
  expect(list.out, list.out + list.err).toContain(`held: 1 declined ${LINK}101\n> No.\n`);
  expect(list.out).toContain('git merge --ff-only origin/t/T-1');
  const fake = machineGh();
  const sent = await pr(other, ['--held', '--owner-yes']);

  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(fake.writes).toEqual([]);
  expect(sent.out).toContain(`held: ${KEY} (`);
  expect(sent.out).toContain('git merge --ff-only origin/t/T-1');
}, 300_000);

it('risk:regression on a ticket done on the default branch the ledger is not written, and the draft goes to the report', async () => {
  const { repo } = cloudClone();
  vi.mocked(doneOnDefaultBranch).mockReturnValue(true);
  cloudGh();
  const before = ledger(repo);

  const r = await decline(repo, 'No.\nTwo lines.\n');

  expect(r.code, r.out + r.err).toBe(0);
  expect(ledger(repo)).toBe(before);
  expect(r.out).toContain('T-1 is done on the default branch');
  expect(r.out).toContain("put it in this session's report");
  expect(r.out).toContain('> No.\n> Two lines.\n');
  expect(r.out).not.toContain('next:');
  expect(existsSync(recordFile(repo))).toBe(true);
}, 300_000);

it('risk:honesty a fresh cloud clone takes a reply posted under another account for the owner’s side', async () => {
  const { repo, sha } = cloudClone('auto');
  writeFiles(repo, { [LEDGER]: recordThreadAnswer(ledger(repo), { pr: 12, ref: 'discussion_r101', sha: sha.slice(0, 12), branch: 't/T-1' }) ?? '' });
  commitMsg(repo, 'record the fixed answer');
  const fake = cloudGh();

  const r = await pr(repo, ['--item', KEY, '--kind', 'fixed', '--body', bodyFile(`Fixed in ${sha.slice(0, 12)}.\n`), '--commit', sha], CLOUD);

  expect(r.code, r.out + r.err).toBe(0);
  expect(fake.writes).toHaveLength(1);
  expect(lines(r.out).at(-1)).toBe(NEXT_CLOUD);
  expect(heldFromLedger(ledger(repo)).logins).toEqual([POSTER]);
  push(repo);
  const other = secondClone(repo);
  cloudGh({ inline: [...ONE.inline!, { id: 555, by: { login: POSTER, type: 'Bot' }, replyTo: 101 }] });
  const read = await run(['pr', 'feedback', '12', '--out', 'f.md'], other, CLOUD);
  expect(read.out, read.out + read.err).toContain('items: 0 unhandled, 1 handled');
  gh.answer = restGh({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE, replies: [{ id: 555, by: { login: 'claude', type: 'Bot' } }] }] }] }).answer;
  const got = readInbox(other, CLOUD, { repos: [{ slug: 'acme/app' }], limitMs: 5000 });
  expect(got !== undefined && 'read' in got && got.read.mine[0].items.map((i) => i.who)).toEqual(['self']);
}, 300_000);

/** A draft of the ledger, shown as the owner is shown it before a yes or a no. */
async function shownInCloud(repo: string, body = 'No.\n'): Promise<void> {
  cloudGh();
  await decline(repo, body);
  cloudGh();
  await pr(repo, ['--held'], CLOUD);
}

it('risk:data-loss in a cloud session --discard takes the draft out of the ledger and notes it, and a clone that fetched names it no more', async () => {
  const { repo } = cloudClone();
  await shownInCloud(repo, 'No: the value is read elsewhere.\n');

  const r = await pr(repo, ['--discard', `${LINK}101`], CLOUD);

  expect(r.code, r.out + r.err).toBe(0);
  expect(lines(r.out).slice(0, 2)).toEqual([`discarded: declined ${LINK}101`, '> No: the value is read elsewhere.']);
  expect(lines(r.out).at(-1)).toBe(NEXT_CLOUD);
  expect(heldFromLedger(ledger(repo))).toEqual({ drafts: [], logins: [], dismissed: [{ pr: 12, key: KEY }], unread: 0 });
  expect(committed(repo)).toEqual(['accord: T-1 held replies', LEDGER]);
  expect(gitRun(repo, 'status', '--porcelain')).toBe('');
  expect((await pr(repo, ['--held'], CLOUD)).out).toBe('held: none\n');
  push(repo);
  const other = secondClone(repo);
  expect(await sessionStart(other)).toEqual([]);
  machineGh();
  const read = await run(['pr', 'feedback', '12', '--out', 'f.md'], other);
  expect(read.out, read.out + read.err).toContain('items: 0 unhandled, 1 handled');
}, 300_000);

it('risk:regression a new draft for a discarded item is listed again, in the session that discarded it too', async () => {
  const { repo } = cloudClone();
  await shownInCloud(repo);
  await pr(repo, ['--discard', KEY], CLOUD);
  cloudGh();
  await decline(repo, 'No, again.\n');

  cloudGh();
  expect((await pr(repo, ['--held'], CLOUD)).out).toBe(`held: 1 declined ${LINK}101\n> No, again.\n`);
  expect(heldFromLedger(ledger(repo)).dismissed).toBeUndefined();
}, 300_000);

it('risk:data-loss a checkout behind origin discards nothing of the ledger until it holds the entry', async () => {
  const { repo } = cloudClone();
  const other = secondClone(repo);
  gitRun(other, 'switch', '-q', 't/T-1');
  cloudGh();
  await decline(repo, 'No.\n');
  push(repo);
  gitRun(other, 'fetch', '-q', 'origin');
  machineGh();
  await pr(other, ['--held']);
  const before = head(other);
  machineGh();

  const r = await pr(other, ['--discard', `${LINK}101`]);

  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain(`not discarded: ${LINK}101 (`);
  expect(r.out).toContain('git merge --ff-only origin/t/T-1');
  expect(head(other)).toBe(before);
  gitRun(other, 'merge', '-q', '--ff-only', 'origin/t/T-1');
  machineGh();
  const done = await pr(other, ['--discard', `${LINK}101`]);
  expect(done.code, done.out + done.err).toBe(0);
  expect(lines(done.out).at(-1)).toBe(NEXT);
  expect(heldFromLedger(ledger(other)).drafts).toEqual([]);
  expect(committed(other)).toEqual(['accord: T-1 held replies', LEDGER]);
}, 300_000);

it('risk:regression on a done ticket the ledger is not written, and this machine names the discarded draft no more', async () => {
  const { repo } = cloudClone();
  await shownInCloud(repo);
  vi.mocked(doneOnDefaultBranch).mockReturnValue(true);
  const before = ledger(repo);
  machineGh();
  await pr(repo, ['--held']);
  machineGh();

  const r = await pr(repo, ['--discard', `${LINK}101`]);

  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`discarded: declined ${LINK}101\n`);
  expect(r.out).toContain('T-1 is done on the default branch');
  expect(ledger(repo)).toBe(before);
  machineGh();
  expect((await pr(repo, ['--held'])).out).toBe('held: none\n');
  expect(await sessionStart(repo)).toEqual([]);
}, 300_000);
