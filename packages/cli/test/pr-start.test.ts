// Which one own pull request a session is told to handle in its first turn. `gh` and the process table are intercepted; git stays real in the sandboxes of the pull request lines, so no network is touched.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as proc from '../src/load/proc.js';
import { COLLEAGUE, fakeGh, githubRepo, inboxAnswer } from './helpers/gh-inbox.js';
import { cleanup, run } from './helpers/repo.js';
import { A, envOf, setTable, tableOf } from './helpers/worktree.js';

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
