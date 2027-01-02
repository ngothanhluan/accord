// `accord pr reply` and `accord pr thread-fix` on a pull request of a repository `repos:` declares: named by its link, with every guard of a reply on this repository's own pull requests, and nothing written to a
// repository the default branch does not declare. `gh` is intercepted (a recorded argument array, never a spawn); git stays real in two sibling clones (helpers/repos.ts).
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { itemMark } from '@accord-dev/accord-core';
import { afterEach, expect, it, vi } from 'vitest';
import { RUNNING } from '../../../test/helpers/lane.js';
import { fakeFeedbackGh, feedbackAnswers } from './helpers/gh-feedback.js';
import type { FeedbackSpec, InlineSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, inboxAnswer, VIEWER } from './helpers/gh-inbox.js';
import { claimedUnder, cleanup, commitAll, run, writeFiles } from './helpers/repo.js';
import { REPOS_CONFIG, reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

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

useRepoSandboxes();
const dirs: string[] = [];
afterEach(() => {
  gh.answer = () => '';
  gh.calls.length = 0;
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LEDGER = 'accord/tickets/ST-9/ledger.md';
const HEAD_BRANCH = 'slice/ST-9/1';
const TOOLS_PR = 'https://github.com/acme/tools/pull/12';
const LINK = `${TOOLS_PR}#discussion_r`;
const REPLIES = 'repos/acme/tools/pulls/12/comments/101/replies';
const ONE: FeedbackSpec = { inline: [{ id: 101, by: COLLEAGUE, body: 'off by one' }] };
const key = (id: number, body: string): string => `discussion_r${id}:${id}:${itemMark([{ id, body }])}`;
const KEY = key(101, 'off by one');

const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const PLAN = ['# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'src/svc.ts'), '## Slice 1: Tools', 'repo: tools', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Here', 'tasks: 2', 'covers: @ac-2', ''].join('\n');

interface Sandbox extends Repos {
  /** The tip of the tools slice branch, which holds one fix, and the commit it was cut from. */
  sha: string;
  base: string;
}

/** ST-9 claimed at the running release on t/ST-9 of svc, slice 1 built in tools, whose branch slice/ST-9/1 holds one fix; the default branch of svc sets `review`. */
async function sandbox(review: string[] = []): Promise<Sandbox> {
  const r = reposCopy();
  if (review.length > 0) {
    writeFiles(r.svc, { 'accord/config.yml': REPOS_CONFIG.replace('repos:\n', review.map((l) => `  ${l}\n`).join('') + 'repos:\n') });
    commitAll(r.svc);
    r.git(r.svc, 'push', '-q', 'origin', 'main');
  }
  r.git(r.svc, 'switch', '-q', '-c', 't/ST-9');
  claimedUnder(r.svc, RUNNING, 'ST-9');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': PLAN });
  commitAll(r.svc);
  const base = r.git(r.tools, 'rev-parse', 'HEAD').trim();
  r.git(r.tools, 'switch', '-q', '-c', HEAD_BRANCH);
  writeFiles(r.tools, { 'src/Tools.cs': 'class Tools { int x; }\n' });
  const sha = commitAll(r.tools);
  r.git(r.tools, 'push', '-q', '-u', 'origin', HEAD_BRANCH);
  r.git(r.tools, 'switch', '-q', 'main');
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
  return { ...r, sha, base };
}

interface Pull {
  branch?: string;
  from?: string;
}

/** GitHub holding pull request 12 of acme/tools with `spec`; a reply posted into a thread is read back as its comment, and `thread-fix` is told the refs of `s`. */
function github(s: Sandbox, spec: FeedbackSpec = ONE, pull: Pull = {}): ReturnType<typeof fakeFeedbackGh> {
  const about = { author: 'me', branch: pull.branch ?? HEAD_BRANCH, from: pull.from ?? 'acme/tools' };
  const fake = fakeFeedbackGh(feedbackAnswers({ ...spec, pull: about }));
  gh.answer = (args) => {
    if (args.some((a) => a.includes('baseRefOid'))) return JSON.stringify({ headRefName: about.branch, headRefOid: s.sha, baseRefName: 'main', baseRefOid: s.base, from: about.from }) + '\n';
    if (args[1] === 'repos/acme/tools/pulls/comments/101') return JSON.stringify({ original_commit_id: s.base });
    if (args.includes('--method') || args.some((a) => a.startsWith('query=mutation'))) {
      return args.includes('--method') ? fake.answer(args) : 'true\n';
    }
    const posted: InlineSpec[] = fake.writes.map((w, i) => ({ id: 555 + i, by: VIEWER, body: w.body.trimEnd(), replyTo: 101 }));
    return fakeFeedbackGh(feedbackAnswers({ ...spec, inline: [...(spec.inline ?? []), ...posted], pull: about })).answer(args);
  };
  return fake;
}

function bodyFile(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-repos-reply-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, text);
  return file;
}

const reply = (s: Sandbox, args: string[], pr = TOOLS_PR) => run(['pr', 'reply', 'ST-9', '--pr', pr, ...args], s.svc);
const decline = (s: Sandbox, more: string[] = [], pr = TOOLS_PR) => reply(s, ['--item', KEY, '--kind', 'declined', '--body', bodyFile('No.\n'), ...more], pr);
const threadFix = (s: Sandbox, commit: string) => run(['pr', 'thread-fix', 'ST-9', '--pr', '12', '--thread', `${LINK}101`, '--commit', commit], s.svc);
const record = (s: Sandbox): Record<string, { held: { body: string }[] }> => {
  const file = join(s.svc, '.git', 'accord', 'pr-work.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { pulls: Record<string, { held: { body: string }[] }> }).pulls : {};
};
const writes = (): string[][] => gh.calls.filter((args) => args.includes('--method') || args.some((a) => a.startsWith('query=mutation')));
const lines = (out: string): string[] => out.trimEnd().split('\n');

it('risk:regression a reply on a declared repository’s pull request is held at draft, listed by its link and posted there on the yes', async () => {
  const s = await sandbox();
  github(s);

  const held = await decline(s);

  expect(held.code, held.out + held.err).toBe(0);
  expect(lines(held.out)[0]).toContain(`held: ${KEY} (`);
  expect(Object.keys(record(s))).toEqual(['acme/tools#12']);
  expect(writes()).toEqual([]);

  const list = await reply(s, ['--held']);
  expect(list.out, list.out + list.err).toBe(`held: 1 declined ${LINK}101\n> No.\n`);
  const fake = github(s);
  const sent = await reply(s, ['--held', '--owner-yes']);

  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(lines(sent.out)[0]).toBe(`posted: ${LINK}555`);
  expect(fake.writes.map((w) => [w.path, w.body])).toEqual([[REPLIES, 'No.\n']]);
  expect(record(s)).toEqual({});
}, 300_000);

it('risk:security a link of a repository the default branch does not declare is refused before anything is read or written', async () => {
  const s = await sandbox();
  github(s);
  // declared on this branch alone
  writeFiles(s.svc, { 'accord/config.yml': REPOS_CONFIG + '  evil:\n    remote: https://github.com/acme/evil.git\n' });
  commitAll(s.svc);

  for (const pr of ['https://github.com/acme/evil/pull/12', 'https://github.com/other/tools/pull/12']) {
    for (const args of [['--held'], ['--held', '--owner-yes']]) {
      const r = await reply(s, args, pr);
      expect(r.code, r.out + r.err).toBe(1);
      expect(r.out).toMatch(/^refused: .* is not declared under repos: on the default branch/);
    }
    const r = await decline(s, ['--owner-yes'], pr);
    expect(r.code, r.out + r.err).toBe(1);
  }
  expect(gh.calls).toEqual([]);
  expect(record(s)).toEqual({});
}, 300_000);

it('risk:data-loss drafts of two repositories with the same number never mix: each link lists and sends its own', async () => {
  const s = await sandbox();
  github(s);
  await decline(s);
  const own = fakeFeedbackGh(feedbackAnswers({ ...ONE, pull: { from: 'acme/svc', branch: 't/ST-9', author: 'me' } }));
  gh.answer = own.answer;
  const here = await reply(s, ['--item', KEY, '--kind', 'answer', '--body', bodyFile('Here.\n')], '12');
  expect(here.code, here.out + here.err).toBe(0);

  expect(Object.keys(record(s)).sort()).toEqual(['acme/svc#12', 'acme/tools#12']);
  expect((await reply(s, ['--held'], '12')).out).toBe('held: 1 answer https://github.com/acme/svc/pull/12#discussion_r101\n> Here.\n');
  github(s);
  expect((await reply(s, ['--held'])).out).toBe(`held: 1 declined ${LINK}101\n> No.\n`);

  const fake = github(s);
  const sent = await reply(s, ['--held', '--owner-yes']);
  expect(sent.code, sent.out + sent.err).toBe(0);
  expect(fake.writes.map((w) => w.path)).toEqual([REPLIES]);
  expect(Object.keys(record(s))).toEqual(['acme/svc#12']);
}, 300_000);

it('risk:security a pull request of a declared repository that is no slice of the ticket built there is a usage error', async () => {
  const s = await sandbox();
  for (const pull of [{ branch: 'slice/ST-9/2' }, { branch: 't/ST-9' }, { branch: 'feature' }, { from: 'someone/tools' }]) {
    github(s, ONE, pull);
    const r = await decline(s, ['--owner-yes']);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.err).toContain('ST-9');
  }
  expect(writes()).toEqual([]);
}, 300_000);

it('risk:regression thread-fix records a fix of a declared repository from its clone, and refuses a commit that is not on that pull request', async () => {
  const s = await sandbox();
  github(s);

  const bad = await threadFix(s, s.base);
  expect(bad.code, bad.out + bad.err).toBe(1);
  expect(bad.out).toContain('thread-fix: refused:');
  expect(existsSync(join(s.svc, LEDGER))).toBe(false);

  const r = await threadFix(s, s.sha.slice(0, 12));

  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain(`thread-fix: recorded #12 discussion_r101: fixed in ${s.sha.slice(0, 12)} on ${HEAD_BRANCH}`);
  expect(readFileSync(join(s.svc, LEDGER), 'utf8')).toContain(`- thread #12 discussion_r101: fixed in ${s.sha.slice(0, 12)} on ${HEAD_BRANCH}\n`);
  expect(gh.calls.filter((a) => a[0] === 'pr')).toEqual([]);
}, 300_000);

it('risk:regression at auto, a fixed reply with its record is posted there with the attribution line, and the thread is resolved where resolving is on', async () => {
  const s = await sandbox(['post: auto', 'resolve: on']);
  github(s);
  await threadFix(s, s.sha);
  commitAll(s.svc);
  const fake = github(s);

  const r = await reply(s, ['--item', KEY, '--kind', 'fixed', '--body', bodyFile(`Fixed in ${s.sha.slice(0, 12)}.\n`), '--commit', s.sha]);

  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe(`posted: ${LINK}555\nresolved: ${LINK}101\n`);
  expect(fake.writes.map((w) => [w.path, w.body])).toEqual([[REPLIES, `Fixed in ${s.sha.slice(0, 12)}.\n\nDrafted by accord\n`]]);

  // the same call again finds its text and sends nothing twice
  const again = await reply(s, ['--item', KEY, '--kind', 'fixed', '--body', bodyFile(`Fixed in ${s.sha.slice(0, 12)}.\n`), '--commit', s.sha]);
  expect(again.out, again.out + again.err).toContain(`already posted: ${LINK}555`);
  expect(fake.writes).toHaveLength(1);
}, 300_000);

it('risk:consent a record of this repository’s slice does not back a fixed reply on a declared repository’s pull request', async () => {
  const s = await sandbox(['post: auto']);
  writeFiles(s.svc, { [LEDGER]: `# Ledger\n\n## Thread answers\n- thread #12 discussion_r101: fixed in ${s.sha.slice(0, 12)} on t/ST-9\n` });
  commitAll(s.svc);
  github(s);

  const r = await reply(s, ['--item', KEY, '--kind', 'fixed', '--body', bodyFile(`Fixed in ${s.sha.slice(0, 12)}.\n`), '--commit', s.sha, '--owner-yes']);

  expect(r.code, r.out + r.err).toBe(1);
  expect(r.out).toContain('refused: a fixed reply needs the record of its fix');
  expect(writes()).toEqual([]);
}, 300_000);

it('risk:regression an edited item of a declared repository is not answered, and a session start counts the draft that waits there', async () => {
  const s = await sandbox();
  github(s, { inline: [{ id: 101, by: COLLEAGUE, body: 'off by two' }] });
  const edited = await decline(s, ['--owner-yes']);
  expect(edited.out, edited.out + edited.err).toContain(`refused: ${LINK}101 was changed since it was read`);
  expect(writes()).toEqual([]);

  github(s);
  await decline(s);
  const answer = inboxAnswer({ mine: [{ number: 12, repo: 'acme/tools', head: HEAD_BRANCH, threads: [{ id: 101, by: COLLEAGUE }] }] });
  gh.answer = () => answer;
  const start = await run(['hook', 'session-start'], s.svc, {}, JSON.stringify({ cwd: s.svc, session_id: 's-1', source: 'startup' }));
  expect(lines(start.out).filter((l) => l.startsWith('PR '))).toEqual([`PR tools#12 (ST-9): 1 draft waits for your yes -> /accord-resolve-pr ${TOOLS_PR}`]);
}, 300_000);

it('risk:data-loss in a cloud session a draft of a declared repository stands in the claim branch’s ledger under that repository, is listed by its link alone, and is discarded there', async () => {
  const s = await sandbox();
  github(s);
  const cloud = (pull: string, args: string[]) => run(['pr', 'reply', 'ST-9', '--pr', pull, ...args], s.svc, { CLAUDE_CODE_REMOTE: 'true' });
  const inbox = async (): Promise<string[]> => {
    const answer = inboxAnswer({ mine: [{ number: 12, repo: 'acme/tools', head: HEAD_BRANCH, threads: [{ id: 101, by: COLLEAGUE }] }] });
    gh.answer = () => answer;
    const start = await run(['hook', 'session-start'], s.svc, {}, JSON.stringify({ cwd: s.svc, session_id: 's-1', source: 'startup' }));
    return lines(start.out).filter((l) => l.startsWith('PR '));
  };

  const held = await cloud(TOOLS_PR, ['--item', KEY, '--kind', 'declined', '--body', bodyFile('No.\n')]);

  expect(held.code, held.out + held.err).toBe(0);
  expect(readFileSync(join(s.svc, LEDGER), 'utf8')).toContain(`- held acme/tools#12 ${KEY} declined `);
  expect(record(s)).toEqual({});
  expect(await inbox()).toEqual([`PR tools#12 (ST-9): 1 draft waits for your yes -> /accord-resolve-pr ${TOOLS_PR}`]);
  github(s);
  expect((await cloud(TOOLS_PR, ['--held'])).out).toBe(`held: 1 declined ${LINK}101\n> No.\n`);
  // origin's pull request of the same number holds nothing
  expect((await cloud('12', ['--held'])).out).toBe('held: none\n');

  github(s);
  const gone = await cloud(TOOLS_PR, ['--discard', `${LINK}101`]);
  expect(gone.code, gone.out + gone.err).toBe(0);
  expect(gone.out).toContain(`discarded: declined ${LINK}101\n> No.\n`);
  expect(readFileSync(join(s.svc, LEDGER), 'utf8')).toContain(`- discarded acme/tools#12 ${KEY}\n`);
  expect(await inbox()).toEqual([]);
}, 300_000);
