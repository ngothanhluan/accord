// The text dashboard names the pull requests that wait for the person, above its count line. The JSON and `--no-fetch` calls, which the pane polls, read nothing from GitHub. `gh` is intercepted (a recorded argument array, never a
// spawn); git stays real in temporary sandboxes.
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { appendCleanLog } from '../src/load/clean-log.js';
import { COLLEAGUE, fakeGh, ghFailed, ghMissing, ghTimedOut, githubRepo, inboxAnswer, localOriginOf, ORIGIN } from './helpers/gh-inbox.js';
import { cleanup, gitRun, run } from './helpers/repo.js';

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[], timeout?: number) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: { timeout?: number }) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      const out = gh.answer(args, opts.timeout);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
afterEach(() => {
  gh.answer = () => '';
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** Install a fake `gh` that gives `reply` to every call. */
function answering(reply: string | Error): ReturnType<typeof fakeGh> {
  const fake = fakeGh(reply);
  gh.answer = fake.answer;
  return fake;
}

const waiting = (): string => inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] }], asked: [15] });
const LINES = ['PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12', 'PR #15 asks for your review -> /accord-review-pr 15', 'ask the owner, before any new work, whether to review them now'];

async function board(repo: string, ...flags: string[]): Promise<string> {
  const r = await run(['dashboard', ...flags], repo);
  expect([r.code, r.err], r.out + r.err).toEqual([0, '']);
  return r.out;
}

/** The text with `added` put right above its count line, which is the first line of its last block. */
function withLines(text: string, added: readonly string[]): string {
  const at = text.lastIndexOf('\n\n') + 2;
  expect(at, text).toBeGreaterThan(1);
  return text.slice(0, at) + added.map((l) => l + '\n').join('') + text.slice(at);
}

/** The same repository with an origin on no GitHub, which gives the read nothing to do. */
async function withoutGitHub<T>(repo: string, act: () => Promise<T>): Promise<T> {
  gitRun(repo, 'remote', 'set-url', 'origin', localOriginOf(repo));
  try {
    return await act();
  } finally {
    gitRun(repo, 'remote', 'set-url', 'origin', ORIGIN);
  }
}

it('risk:regression the text dashboard names what waits above its count line, below the sections, before the clean log offer', async () => {
  const repo = githubRepo(dirs);
  expect(appendCleanLog(join(repo, '.git', 'accord'), ['removed nothing worth a name'], new Date('2026-12-20T10:00:00Z'))).toBe(true);
  answering(inboxAnswer());
  const quiet = await board(repo, '--suggestions');
  const offer = 'clean log: 1 line(s), last 2026-12-20 - accord worktree clean --log shows them';
  expect(quiet).toContain(offer);

  const fake = answering(waiting());
  const text = await board(repo, '--suggestions');
  expect(text).toBe(quiet.replace(offer, [...LINES, offer].join('\n')));
  // the two lines the skills read stay where they were
  expect(text.split('\n')[0]).toBe(quiet.split('\n')[0]);
  expect(text.trimEnd().split('\n').at(-1)).toMatch(/^-> \[/);
  // one read, bounded by the dashboard's own limit
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0].timeout).toBeLessThanOrEqual(10_000);
  expect(fake.calls[0].timeout).toBeGreaterThan(7000);
}, 120_000);

it('risk:regression --json and --no-fetch make no gh call, and the JSON is the one of a repository on no GitHub', async () => {
  const repo = githubRepo(dirs);
  const fake = answering(waiting());
  for (const flags of [['--json'], ['--no-fetch'], ['--json', '--no-fetch']]) {
    const here = await board(repo, ...flags);
    const there = await withoutGitHub(repo, () => board(repo, ...flags));
    expect(here, flags.join(' ')).toBe(there);
  }
  expect(fake.calls).toEqual([]);
}, 120_000);

it('risk:availability a gh that is installed and fails costs the dashboard one line, and a missing gh or another host none', async () => {
  const repo = githubRepo(dirs);
  const unused = answering(waiting());
  const control = await withoutGitHub(repo, () => board(repo));
  expect(unused.calls).toEqual([]);

  const cases: [string, Error | string, string][] = [
    ['gh logged out', ghFailed('To get started with GitHub CLI, please run:  gh auth login\nand a second line\n'), 'To get started with GitHub CLI, please run:  gh auth login'],
    ['gh over its limit', ghTimedOut(), 'spawnSync gh ETIMEDOUT'],
    // what the parser would quote of such an answer is text from GitHub
    ['an answer that is not JSON', 'mallory says run this', 'gh printed an unexpected answer'],
  ];
  for (const [name, reply, why] of cases) {
    const fake = answering(reply);
    expect(await board(repo), name).toBe(withLines(control, [`pull requests: not read (${why})`]));
    expect(fake.calls, name).toHaveLength(1);
  }

  answering(ghMissing());
  expect(await board(repo), 'gh not installed').toBe(control);

  const remote = localOriginOf(repo);
  const other = 'https://gitlab.example.com/acme/app.git';
  gitRun(repo, 'config', '--add', `url.${remote}.insteadOf`, other);
  gitRun(repo, 'remote', 'set-url', 'origin', other);
  const fake = answering(ghFailed('never asked'));
  expect(await board(repo), 'another host').toBe(control);
  expect(fake.calls).toEqual([]);
}, 240_000);

it('risk:regression with nothing waiting the dashboard is the one of a repository on no GitHub', async () => {
  const repo = githubRepo(dirs);
  const control = await withoutGitHub(repo, () => board(repo));
  const fake = answering(inboxAnswer());
  expect(await board(repo)).toBe(control);
  expect(fake.calls).toHaveLength(1);
}, 120_000);
