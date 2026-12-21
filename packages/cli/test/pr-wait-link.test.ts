// `accord pr wait <id>` watches a slice's pull request from the ledger's link first (`- slice <n> pr #<N>`), and trusts a link, or a branch-name hit, only when its head does not fail to hold the slice's commits:
// a pull request from another head than the slice's branch is followed once it is linked, and a sibling ticket's same-named branch is never watched. The wait writes no ref and no file. `gh` is intercepted as in
// pr-wait-repos.test.ts (a recorded argv array and options, never a spawn); `git` stays real.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordSlicePr, REPOS_FROM, sliceRecordFile } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as { args: string[] }[],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push({ args });
      const out = gh.answer(args);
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
const LEDGER = 'accord/tickets/ST-9/ledger.md';
const RECORD_DIR = 'accord/tickets/ST-9/slices';
/** Slice 2's branch is the checkout, so its own record file is where `accord pr link` writes (since 22-26). */
const SLICE_2_RECORD = sliceRecordFile('ST-9', '2');

/** The ticket's records as written in `dir`: an older ledger.md (still read) and every record file, one text. */
function recordsText(dir: string): string {
  const files = [join(dir, LEDGER), ...(existsSync(join(dir, RECORD_DIR)) ? readdirSync(join(dir, RECORD_DIR)).sort().map((n) => join(dir, RECORD_DIR, n)) : [])];
  return files.filter((p) => existsSync(p)).map((p) => readFileSync(p, 'utf8')).join('\n--\n');
}
const task = (n: number): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: src/svc.ts\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const slice = (n: number): string => `## Slice ${n}: Part ${n}\ntasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 claimed on t/ST-9, planned with two slices of this repository, slice 2 opened with one commit of its own; returns that commit, slice 2's tip. */
async function twoSlices(r: Repos): Promise<string> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': ['---', `baseline: ${base}`, '---', '', '# Plan', '', task(1), task(2), slice(1), slice(2)].join('\n') });
  commitAll(r.svc);
  const opened = await run(['worktree', 'slice', 'ST-9', '2'], r.svc);
  expect(opened.code, opened.out + opened.err).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 2;\n' });
  return commitAll(r.svc, 'slice two');
}

/** Commit `- slice 2 pr #<n>` to slice 2's record file, as `accord pr link` does on that branch. */
function linked(r: Repos, n: number): void {
  const file = join(r.svc, SLICE_2_RECORD);
  writeFiles(r.svc, { [SLICE_2_RECORD]: recordSlicePr(existsSync(file) ? readFileSync(file, 'utf8') : undefined, 2, n) as string });
  commitAll(r.svc, `accord: ST-9 slice 2 pr #${n}`);
}

/** A commit that shares no history with the slice: what a sibling ticket's same-named branch holds. */
const unrelated = (r: Repos): string => r.git(r.svc, 'commit-tree', 'HEAD^{tree}', '-m', 'sibling ticket').trim();

const AFTER = '2026-11-25T11:00:00Z';
const HEAD = '2026-11-25T10:00:00Z';
const sliceTwo = 'slice/ST-9/2';

interface Fake {
  number: number;
  head: string;
  /** The commit `gh` says the pull request's head is at. */
  oid?: string;
  state: string;
}

/**
 * The fake `gh`: slice 1's pull request #57 (on the claim branch) is merged; `byHead` lists, by call, what `pr list --head <branch>` shows (the last list stays); `pr view <n>` answers for the pull requests in `views`.
 * Any other call fails, so a call the wait should not make shows.
 */
function world(views: Fake[], byHead: Record<string, Fake[][]>): void {
  const seen: Record<string, number> = {};
  gh.answer = (args) => {
    if (args[0] === 'api' && args[1] === 'user') return 'me\n';
    if (args[0] === 'api') return '';
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1];
      if (head === CLAIM) return JSON.stringify([{ number: 57, state: 'MERGED', isDraft: false, url: 'https://github.com/acme/svc/pull/57', baseRefName: 'main', headRefName: CLAIM }]);
      const rounds = byHead[head] ?? [[]];
      const at = Math.min(seen[head] ?? 0, rounds.length - 1);
      seen[head] = (seen[head] ?? 0) + 1;
      return JSON.stringify(rounds[at].map((p) => ({ number: p.number, state: p.state, isDraft: false, url: `https://github.com/acme/svc/pull/${p.number}`, baseRefName: 'main', headRefName: p.head, ...(p.oid === undefined ? {} : { headRefOid: p.oid }) })));
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      const p = views.find((x) => String(x.number) === args[2]);
      if (p === undefined) return new Error(`no pull request ${args[2]}`);
      const merged = p.state === 'MERGED';
      return JSON.stringify({ number: p.number, state: p.state, isDraft: false, mergedAt: merged ? AFTER : null, commits: [{ committedDate: HEAD }], baseRefName: 'main', headRefName: p.head, ...(p.oid === undefined ? {} : { headRefOid: p.oid }), url: `https://github.com/acme/svc/pull/${p.number}` });
    }
    return new Error('unexpected gh call: ' + args.join(' '));
  };
}

/** The wait's sleeps cost no real time: each advances a fake clock. */
function fakeClock(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, ms) => {
    vi.setSystemTime(Date.now() + Number(ms));
    return 'timed-out';
  });
}

const lastLine = (out: string): string => out.trimEnd().split('\n').at(-1) ?? '';
const viewed = (n: number): number => gh.calls.filter((c) => c.args[0] === 'pr' && c.args[1] === 'view' && c.args[2] === String(n)).length;
const listed = (head: string): number => gh.calls.filter((c) => c.args[0] === 'pr' && c.args[1] === 'list' && c.args[c.args.indexOf('--head') + 1] === head).length;
const state = (r: Repos): string => [r.git(r.svc, 'for-each-ref', '--format=%(refname) %(objectname)'), r.git(r.svc, 'status', '--porcelain', '--untracked-files=all'), recordsText(r.svc)].join('\n--\n');

it('risk:regression a slice whose ledger links #14 is watched through #14 though its branch has no pull request by name', async () => {
  const r = reposCopy();
  await twoSlices(r);
  linked(r, 14);
  fakeClock();
  world([{ number: 14, head: 'feature/renamed', state: 'MERGED' }], {});
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('watching #14 (slice 2 of 2)');
  expect(lastLine(res.out)).toBe('pr-wait: merged #14');
  expect(viewed(14)).toBeGreaterThan(0);
  expect(listed(sliceTwo), 'a link that is trusted is not looked up by branch name').toBe(0);
}, 120_000);

it('risk:regression with no link the branch-name lookup stays, and a hit whose head is a sibling ticket\'s unrelated history is not watched while the next round looks again', async () => {
  const r = reposCopy();
  const tip = await twoSlices(r);
  const sibling = unrelated(r);
  fakeClock();
  const wrong: Fake = { number: 20, head: sliceTwo, oid: sibling, state: 'OPEN' };
  const right: Fake = { number: 21, head: sliceTwo, oid: tip, state: 'MERGED' };
  world([wrong, right], { [sliceTwo]: [[wrong], [wrong, right]] });
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lastLine(res.out)).toBe('pr-wait: merged #21');
  expect(res.out).not.toContain('#20');
  expect(viewed(20), 'the sibling ticket\'s pull request is never read').toBe(0);
  expect(listed(sliceTwo)).toBeGreaterThanOrEqual(2);
}, 120_000);

it('risk:regression a link whose head is in the clone and does not hold the slice is not watched, and the branch-name lookup runs as for no link', async () => {
  const r = reposCopy();
  const tip = await twoSlices(r);
  const sibling = unrelated(r);
  linked(r, 14);
  fakeClock();
  const real: Fake = { number: 21, head: sliceTwo, oid: tip, state: 'MERGED' };
  world([{ number: 14, head: 'feature/other', oid: sibling, state: 'OPEN' }, real], { [sliceTwo]: [[real]] });
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lastLine(res.out)).toBe('pr-wait: merged #21');
  expect(res.out).not.toContain('#14');
  expect(viewed(14), 'read once to check the link, never to watch it').toBe(1);
  expect(listed(sliceTwo)).toBeGreaterThan(0);
}, 120_000);

it('risk:regression the wait writes no ref and no file: refs, the working tree and the ledger are as they were', async () => {
  const r = reposCopy();
  await twoSlices(r);
  linked(r, 14);
  fakeClock();
  world([{ number: 14, head: 'feature/renamed', state: 'MERGED' }], {});
  const before = state(r);
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(state(r)).toBe(before);
}, 120_000);
