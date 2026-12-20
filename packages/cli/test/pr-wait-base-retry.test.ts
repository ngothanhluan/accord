// When the slice before it merged, `accord pr wait` moves the base of the next slice's pull request onto the default branch. A move that `gh` refused (a network blip) is tried once more at the next poll,
// then said once and left; a move refused because the slice merged into another branch is said once and never retried; a base that already is the default branch is not edited again.
// `gh` is intercepted as in pr-wait-repos.test.ts (a recorded argv array and options, never a spawn); `git` stays real.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

interface Opts {
  cwd?: string;
  shell?: unknown;
  env?: Record<string, string | undefined>;
}
/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as { args: string[]; opts: Opts }[],
  answer: (() => '') as (args: string[], opts: Opts) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push({ args, opts: opts as Opts });
      const out = gh.answer(args, opts as Opts);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

useRepoSandboxes();
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
  delete process.env.GH_REPO;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const CLAIM = 't/ST-9';
const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const slice = (n: number): string => `## Slice ${n}: Part ${n}\ntasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 claimed at REPOS_FROM on t/ST-9 of the svc clone, planned as two slices of this repository, the plan committed. */
async function planned(r: Repos): Promise<void> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const text = ['---', `baseline: ${base}`, '---', '', '# Plan', '', task(1, 'src/svc.ts'), task(2, 'src/svc.ts'), slice(1), slice(2)].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
}

const HEAD = '2026-11-25T10:00:00Z';
const AFTER = '2026-11-25T11:00:00Z';
const MERGED = { state: 'MERGED', mergedAt: AFTER };

/** One fake pull request of this repository; `views` are the answers of successive `gh pr view` calls (the last one stays). */
interface Fake {
  number: number;
  head: string;
  base: string;
  list: string;
  views: Record<string, unknown>[];
}

/**
 * A fake `gh` for this repository's pull requests. `edit --base` moves the base of the fake unless `refuse` says the call fails: it is asked with the number of the call (1 for the first), and an Error answer
 * is a failed `gh`. Every `edit` call is recorded in `edits`.
 */
function world(prs: Fake[], refuse: (call: number) => Error | undefined = () => undefined): { edits: string[][] } {
  const edits: string[][] = [];
  gh.answer = (args) => {
    if (args[0] === 'api' && args[1] === 'user') return 'me\n';
    if (args[0] === 'api') return '';
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1];
      return JSON.stringify(prs.filter((p) => p.head === head).map((p) => ({ number: p.number, state: p.list, isDraft: false, url: `https://github.com/acme/svc/pull/${p.number}`, baseRefName: p.base, headRefName: p.head })));
    }
    const p = prs.find((x) => String(x.number) === args[2]);
    if (args[0] === 'pr' && args[1] === 'view') {
      if (p === undefined) return new Error(`no pull request ${args[2]}`);
      const v = p.views.length > 1 ? (p.views.shift() as Record<string, unknown>) : p.views[0];
      return JSON.stringify({ number: p.number, state: 'OPEN', isDraft: false, mergedAt: null, commits: [{ committedDate: HEAD }], baseRefName: p.base, headRefName: p.head, ...v });
    }
    if (args[0] === 'pr' && args[1] === 'edit' && p !== undefined) {
      edits.push(args);
      const failed = refuse(edits.length);
      if (failed !== undefined) return failed;
      p.base = args[args.indexOf('--base') + 1];
      return '';
    }
    return new Error('unexpected gh call: ' + args.join(' '));
  };
  return { edits };
}

/** The wait's sleeps cost no real time: each advances a fake clock; the sleeps are counted. */
function fakeClock(): number[] {
  vi.useFakeTimers({ toFake: ['Date'] });
  const slept: number[] = [];
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, ms) => {
    slept.push(Number(ms));
    vi.setSystemTime(Date.now() + Number(ms));
    return 'timed-out';
  });
  return slept;
}

const lastLine = (out: string): string => out.trimEnd().split('\n').at(-1) ?? '';
const count = (out: string, part: string): number => out.split('\n').filter((l) => l.includes(part)).length;
/** The next slice's pull request waits several polls before it merges, so a third attempt would have time to happen. */
const long = (): Record<string, unknown>[] => [{}, {}, {}, {}, {}, {}, MERGED];

it('risk:regression a base move gh refuses once is made at the next poll, and the move is said once', async () => {
  const r = reposCopy();
  await planned(r);
  const slept = fakeClock();
  const { edits } = world(
    [
      { number: 12, head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
      { number: 13, head: 'slice/ST-9/2', base: CLAIM, list: 'OPEN', views: long() },
    ],
    (call) => (call === 1 ? new Error('HTTP 502: bad gateway') : undefined),
  );
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(edits).toEqual([
    ['pr', 'edit', '13', '--base', 'main'],
    ['pr', 'edit', '13', '--base', 'main'],
  ]);
  expect(count(res.out, 'base of #13 moved to main')).toBe(1);
  expect(res.out).toContain('pr-wait: slice 1 merged #12, base of #13 moved to main\n');
  expect(res.out).not.toContain('not moved');
  expect(slept.length).toBeGreaterThan(2);
  expect(lastLine(res.out)).toBe('pr-wait: merged #13');
}, 120_000);

it('risk:regression a base move gh refuses twice is tried twice in all and the refusal is said once', async () => {
  const r = reposCopy();
  await planned(r);
  const slept = fakeClock();
  const { edits } = world(
    [
      { number: 12, head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
      { number: 13, head: 'slice/ST-9/2', base: CLAIM, list: 'OPEN', views: long() },
    ],
    () => new Error('HTTP 502: bad gateway'),
  );
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  // exactly two attempts in the recorded gh calls, though the wait polled seven times
  expect(gh.calls.filter((c) => c.args[0] === 'pr' && c.args[1] === 'edit')).toHaveLength(2);
  expect(edits).toHaveLength(2);
  expect(slept.length).toBeGreaterThanOrEqual(5);
  expect(count(res.out, 'base of #13 not moved: HTTP 502: bad gateway')).toBe(1);
  expect(res.out).not.toContain('moved to main');
}, 120_000);

it('risk:regression a base move refused because the slice merged into another branch is said once and never retried', async () => {
  const r = reposCopy();
  await planned(r);
  const slept = fakeClock();
  const { edits } = world([
    { number: 12, head: CLAIM, base: 'develop', list: 'MERGED', views: [MERGED] },
    { number: 13, head: 'slice/ST-9/2', base: CLAIM, list: 'OPEN', views: long() },
  ]);
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(edits).toEqual([]);
  expect(slept.length).toBeGreaterThanOrEqual(5);
  expect(count(res.out, 'base of #13 not moved')).toBe(1);
  expect(res.out).toContain('pr-wait: base of #13 not moved: #12 merged into develop, not main\n');
}, 120_000);

it('risk:concurrency a next pull request whose base already is the default branch is not edited, as when a second session moved it first', async () => {
  const r = reposCopy();
  await planned(r);
  fakeClock();
  const { edits } = world([
    { number: 12, head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
    { number: 13, head: 'slice/ST-9/2', base: 'main', list: 'OPEN', views: long() },
  ]);
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(edits).toEqual([]);
  expect(gh.calls.some((c) => c.args[1] === 'edit')).toBe(false);
  expect(res.out).not.toContain('not moved');
  expect(res.out).not.toContain('moved to main');
  expect(lastLine(res.out)).toBe('pr-wait: merged #13');
}, 120_000);

it('risk:regression a wait that ends after the first refusal and before the second attempt still says the refusal, once, before its last line', async () => {
  const r = reposCopy();
  await planned(r);
  fakeClock();
  const ZED = { author: { login: 'zed-collab' }, authorAssociation: 'COLLABORATOR', createdAt: AFTER };
  const { edits } = world(
    [
      { number: 12, head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
      { number: 13, head: 'slice/ST-9/2', base: CLAIM, list: 'OPEN', views: [{ comments: [ZED] }] },
    ],
    () => new Error('HTTP 502: bad gateway'),
  );
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(edits).toHaveLength(1);
  const lines = res.out.trimEnd().split('\n');
  expect(lines.filter((l) => l.includes('base of #13 not moved'))).toEqual(['pr-wait: base of #13 not moved: HTTP 502: bad gateway']);
  expect(lines.at(-2)).toBe('pr-wait: base of #13 not moved: HTTP 502: bad gateway');
  expect(lines.at(-1)).toBe('pr-wait: feedback #13: 1 comments, 0 reviews, 0 inline from zed-collab');
}, 120_000);
