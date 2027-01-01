// Which one own pull request a session is told to handle in its first turn. `gh` and the process table are intercepted; git stays real in the sandboxes of the pull request lines, so no network is touched.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as proc from '../src/load/proc.js';
import { COLLEAGUE, fakeGh, githubRepo, inboxAnswer } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, run, writeFiles } from './helpers/repo.js';
import { A, DEAD, envOf, LIVE, setTable, tableOf } from './helpers/worktree.js';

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
vi.mock('../src/load/proc.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/load/proc.js')>()), processTable: vi.fn() }));

const dirs: string[] = [];
beforeEach(() => {
  setTable(tableOf(A));
});
afterEach(() => {
  gh.answer = () => '';
  vi.mocked(proc.processTable).mockReset();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const answering = (reply: string): void => {
  gh.answer = fakeGh(reply).answer;
};
const oneThread = inboxAnswer({ mine: [{ number: 12, head: 't/T-1', threads: [{ id: 101, by: COLLEAGUE }] }] });

const LINE = 'PR #12 (T-1): 1 unhandled item -> /accord-resolve-pr 12';
const startOf = (n: number, id: string): string =>
  `accord rule: this session handles PR #${n} with accord-resolve-pr ${n} in its first turn, whatever the first message asks, and tells the owner so in one sentence; that binds this session to ${id}, and other work needs a session of its own. To be told only: accord pr auto-start off`;

const start = (repo: string, env: NodeJS.ProcessEnv = envOf(A)) => run(['hook', 'session-start'], repo, env, JSON.stringify({ cwd: repo, session_id: A.marker, source: 'startup' }));
const lastLines = (out: string, n: number): string[] => out.trimEnd().split('\n').slice(-n);

it('risk:regression a session start in Claude Code says which pull request this session handles, and outside Claude Code it only names it', async () => {
  const repo = githubRepo(dirs);
  answering(oneThread);

  const r = await start(repo);

  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLines(r.out, 2)).toEqual([LINE, startOf(12, 'T-1')]);

  // control: the same answer in a terminal that is no Claude Code session
  const plain = await start(repo, {});
  expect(plain.code, plain.out + plain.err).toBe(0);
  expect(lastLines(plain.out, 1)).toEqual([LINE]);
  expect(plain.out).not.toContain('this session handles');
}, 120_000);

/** Take T-1 of the sandbox back to build: task 2 open, and the plan committed as ready. */
function backToBuild(repo: string): void {
  const plan = readFileSync(join(repo, 'accord', 'tickets', 'T-1', 'plan.md'), 'utf8');
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': `${plan}\n`, 'accord/tickets/T-1/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
  commitMsg(repo, 'plan: T-1 ready');
}

const holding = (repo: string, holds: object): void => {
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(join(repo, '.git', 'accord', 'holds'), JSON.stringify(holds));
};

it('risk:regression a session start with the ticket at build sends to the ticket and starts nothing', async () => {
  const repo = githubRepo(dirs);
  backToBuild(repo);
  answering(oneThread);

  const r = await start(repo);

  expect(r.code, r.out + r.err).toBe(0);
  expect(lastLines(r.out, 1)).toEqual(['PR #12 (T-1): 1 unhandled item -> /accord T-1']);
  expect(r.out).not.toContain('this session handles');
}, 120_000);

it('risk:complex-branching a hold of another live session starts nothing, and a dead one, this session’s own and this window’s do', async () => {
  const repo = githubRepo(dirs);
  answering(oneThread);
  setTable(tableOf(A, LIVE));
  const mine = { tool: 'Claude Code', ...A, taken: LIVE.taken };
  const cases: [string, object, boolean][] = [
    ['another live session', { 'T-1': LIVE }, false],
    ['a session that is gone', { 'T-1': DEAD }, true],
    ['this session', { 'T-1': mine }, true],
    // after a /clear the window has a new session id and the same claude process
    ['this window under its earlier session id', { 'T-1': { ...mine, marker: 'sess-before' } }, true],
  ];
  for (const [name, holds, starts] of cases) {
    holding(repo, holds);
    const r = await run(['dashboard'], repo, envOf(A));
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out, name).toContain(LINE);
    expect(r.out.includes(startOf(12, 'T-1')), name).toBe(starts);
  }
}, 240_000);

it('risk:regression the process table is read only when another session id holds the ticket', async () => {
  const repo = githubRepo(dirs);
  answering(oneThread);
  vi.mocked(proc.processTable).mockClear();

  const r = await run(['dashboard'], repo, envOf(A));

  expect(r.out, r.out + r.err).toContain(startOf(12, 'T-1'));
  expect(proc.processTable).not.toHaveBeenCalled();
}, 120_000);

it('risk:regression a session that works another ticket is told of the pull request and does not start it', async () => {
  const repo = githubRepo(dirs);
  answering(oneThread);
  holding(repo, { 'T-2': { tool: 'Claude Code', ...A, taken: LIVE.taken } });

  const r = await run(['dashboard'], repo, envOf(A));

  expect(r.out, r.out + r.err).toContain(LINE);
  expect(r.out).not.toContain('this session handles');
}, 120_000);

it('risk:regression a person who switched accord off and woke this session gets the lines and no start', async () => {
  const repo = githubRepo(dirs);
  answering(oneThread);
  expect((await run(['off'], repo)).code).toBe(0);
  const woke = await run(['hook', 'prompt-expansion'], repo, envOf(A), JSON.stringify({ cwd: repo, session_id: A.marker, command_name: 'accord', command_args: '' }));
  expect(woke.code, woke.out + woke.err).toBe(0);

  const r = await run(['dashboard'], repo, envOf(A));

  expect(r.out, r.out + r.err).toContain(LINE);
  expect(r.out).not.toContain('this session handles');
}, 120_000);
