// The final line of `accord pr wait` says which repository the pull request that ended the wait belongs to, as its feedback and failed-check lines already do: the number alone cannot tell this repository's
// #12 from a sibling's. `gh` is intercepted as in pr-wait-repos.test.ts (a recorded argv array and options, never a spawn); `git` stays real, in two sibling clones (helpers/repos.ts).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';
import { finalLine } from '../src/commands/pr-wait.js';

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
const TOOLS = 'acme/tools';
const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

/** One slice of the plan: its number and the repository it is built in (absent: this repository). */
interface Part {
  n: number;
  repo?: string;
}

/** ST-9 claimed at REPOS_FROM on t/ST-9 of the svc clone, planned with `parts` (task n is slice n's), the plan committed. */
async function planned(r: Repos, parts: Part[]): Promise<void> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const where = (p: Part): string => (p.repo === undefined ? 'src/svc.ts' : 'tools:src/Tools.cs');
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', ...parts.map((p) => task(p.n, where(p))), ...parts.map((p) => slice(p.n, p.repo))].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
}

const HEAD = '2026-11-25T10:00:00Z';
const AFTER = '2026-11-25T11:00:00Z';
const MERGED = { state: 'MERGED', mergedAt: AFTER };

/** One fake pull request: `repo` is the GH_REPO it lives in ('' for this repository), `list` the state `gh pr list` shows, `views` the answers of successive `gh pr view` calls (the last one stays). */
interface Fake {
  number: number;
  repo: string;
  head: string;
  base: string;
  list: string;
  draft?: boolean;
  views: Record<string, unknown>[];
}

/** A fake `gh` for pull requests of two repositories, told apart by the `GH_REPO` of each call. `commitDate` answers the read of one commit by the api (absent: the read fails). */
function world(prs: Fake[], commitDate?: string): void {
  gh.answer = (args, opts) => {
    const repo = opts.env?.GH_REPO ?? '';
    if (args[0] === 'api' && args[1] === 'user') return 'me\n';
    if (args[0] === 'api' && /^repos\/\{owner\}\/\{repo\}\/commits\/[0-9a-f]{40}$/.test(args[1])) return commitDate === undefined ? new Error('HTTP 502: bad gateway') : commitDate + '\n';
    if (args[0] === 'api') return '';
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1];
      return JSON.stringify(
        prs
          .filter((p) => p.repo === repo && p.head === head)
          .map((p) => ({ number: p.number, state: p.list, isDraft: p.draft === true, url: `https://github.com/${p.repo || 'acme/svc'}/pull/${p.number}`, baseRefName: p.base, headRefName: p.head })),
      );
    }
    const p = prs.find((x) => x.repo === repo && String(x.number) === args[2]);
    if (args[0] === 'pr' && args[1] === 'view') {
      if (p === undefined) return new Error(`no pull request ${args[2]} in ${repo}`);
      const v = p.views.length > 1 ? (p.views.shift() as Record<string, unknown>) : p.views[0];
      return JSON.stringify({ number: p.number, state: 'OPEN', isDraft: p.draft === true, mergedAt: null, commits: [{ committedDate: HEAD }], baseRefName: p.base, headRefName: p.head, ...v });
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

it('risk:regression a sliced wait whose last pull request is the tools one that merged ends with the repository named', async () => {
  const r = reposCopy();
  await planned(r, [{ n: 1 }, { n: 2, repo: 'tools' }]);
  fakeClock();
  world([
    { number: 57, repo: '', head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
    { number: 41, repo: TOOLS, head: 'slice/ST-9/2', base: 'main', list: 'OPEN', views: [{}, MERGED] },
  ]);
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lastLine(res.out)).toBe('pr-wait: merged #41 (repository tools)');
}, 120_000);

it('risk:regression a closed pull request of the tools repository ends the wait with the repository named, and one of this repository keeps its line', async () => {
  const r = reposCopy();
  await planned(r, [{ n: 1 }, { n: 2, repo: 'tools' }]);
  fakeClock();
  world([
    { number: 57, repo: '', head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
    { number: 41, repo: TOOLS, head: 'slice/ST-9/2', base: 'main', list: 'OPEN', views: [{ state: 'CLOSED' }] },
  ]);
  const tools = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(tools.code, tools.out + tools.err).toBe(0);
  expect(lastLine(tools.out)).toBe('pr-wait: closed #41 (repository tools)');

  const own = reposCopy();
  await planned(own, [{ n: 1 }, { n: 2 }]);
  world([
    { number: 57, repo: '', head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
    { number: 58, repo: '', head: 'slice/ST-9/2', base: 'main', list: 'OPEN', views: [{ state: 'CLOSED' }] },
  ]);
  const here = await run(['pr', 'wait', 'ST-9'], own.svc);
  expect(lastLine(here.out)).toBe('pr-wait: closed #58');
}, 120_000);

it('risk:regression a wait that reaches its limit while watching a tools pull request names the repository', async () => {
  const r = reposCopy();
  await planned(r, [{ n: 1 }, { n: 2, repo: 'tools' }]);
  fakeClock();
  world([
    { number: 57, repo: '', head: CLAIM, base: 'main', list: 'MERGED', views: [MERGED] },
    { number: 41, repo: TOOLS, head: 'slice/ST-9/2', base: 'main', list: 'OPEN', views: [{}] },
  ]);
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lastLine(res.out)).toBe('pr-wait: limit #41 after 118 minutes (0 polls failed) (repository tools)');
}, 120_000);

it('risk:regression finalLine of a pull request of this repository is the line it always was, and another repository is named on merged, closed and limit', () => {
  const merged = { kind: 'verdict', verdict: { kind: 'merged', number: 12 }, failed: 0 } as const;
  const closed = { kind: 'verdict', verdict: { kind: 'closed', number: 12 }, failed: 0 } as const;
  const limit = { kind: 'limit', failed: 3, waitedMs: 118 * 60_000 } as const;
  expect(finalLine(merged, 12)).toBe('pr-wait: merged #12');
  expect(finalLine(closed, 12)).toBe('pr-wait: closed #12');
  expect(finalLine(limit, 12)).toBe('pr-wait: limit #12 after 118 minutes (3 polls failed)');
  expect(finalLine(merged, 12, 'web')).toBe('pr-wait: merged #12 (repository web)');
  expect(finalLine(closed, 12, 'web')).toBe('pr-wait: closed #12 (repository web)');
  expect(finalLine(limit, 12, 'web')).toBe('pr-wait: limit #12 after 118 minutes (3 polls failed) (repository web)');
  // a run of failed polls names no pull request, so it names no repository either
  const down = { kind: 'unreadable', failed: 5, streak: 5, last: 'HTTP 401' } as const;
  expect(finalLine(down, 12, 'web')).toBe(finalLine(down, 12));
});

const OID = 'a'.repeat(40);
const TRUE_HEAD = '2026-11-25T12:00:00Z';
const LATE = { author: { login: 'zed-collab' }, authorAssociation: 'COLLABORATOR', createdAt: AFTER };
/** A view of a pull request with `n` listed commits, all dated HEAD, and a head commit the list may not hold. */
const listed = (n: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ commits: Array.from({ length: n }, () => ({ committedDate: HEAD })), headRefOid: OID, ...extra });
const commitReads = (): { args: string[]; repo: string | undefined }[] => gh.calls.filter((c) => c.args[0] === 'api' && /\/commits\//.test(c.args[1])).map((c) => ({ args: c.args, repo: c.opts.env?.GH_REPO }));

it('risk:regression a pull request whose commit list is cut at 100 takes since from the head commit read once, so an older comment is not feedback', async () => {
  const r = reposCopy();
  await planned(r, [{ n: 1, repo: 'tools' }, { n: 2 }]);
  fakeClock();
  world(
    [
      { number: 41, repo: TOOLS, head: 'slice/ST-9/1', base: 'main', list: 'OPEN', views: [listed(100, { comments: [LATE] }), listed(100, { comments: [LATE] }), listed(100, { comments: [LATE] }), MERGED] },
      { number: 57, repo: '', head: CLAIM, base: 'main', list: 'OPEN', draft: true, views: [{}] },
    ],
    TRUE_HEAD,
  );
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).not.toContain('feedback');
  expect(lastLine(res.out)).toBe('pr-wait: released slice 2: slice 1 (tools) merged #41');
  // one read for the head, aimed at the tools repository, though the wait polled it three times
  expect(commitReads()).toEqual([{ args: ['api', 'repos/{owner}/{repo}/commits/' + OID, '--jq', '.commit.committer.date'], repo: TOOLS }]);
}, 120_000);

it('risk:regression a failed read of the head commit keeps the newest listed date, so the comment counts as new and is asked for again at the next poll', async () => {
  const r = reposCopy();
  await planned(r, [{ n: 1, repo: 'tools' }, { n: 2 }]);
  fakeClock();
  world([
    { number: 41, repo: TOOLS, head: 'slice/ST-9/1', base: 'main', list: 'OPEN', views: [listed(100, { comments: [LATE] })] },
    { number: 57, repo: '', head: CLAIM, base: 'main', list: 'OPEN', draft: true, views: [{}] },
  ]);
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(lastLine(res.out)).toBe('pr-wait: feedback #41: 1 comments, 0 reviews, 0 inline (repository tools, logins not printed)');
  expect(commitReads()).toHaveLength(1);

  // an answer that is not a date is no better than a failure
  gh.calls.length = 0;
  world(
    [
      { number: 41, repo: TOOLS, head: 'slice/ST-9/1', base: 'main', list: 'OPEN', views: [listed(100, { comments: [LATE] })] },
      { number: 57, repo: '', head: CLAIM, base: 'main', list: 'OPEN', draft: true, views: [{}] },
    ],
    'tomorrow',
  );
  const odd = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(lastLine(odd.out)).toBe('pr-wait: feedback #41: 1 comments, 0 reviews, 0 inline (repository tools, logins not printed)');
}, 120_000);

it('risk:regression a list of 99 commits is the whole pull request: the newest listed date is since and no commit is read', async () => {
  const r = reposCopy();
  await planned(r, [{ n: 1, repo: 'tools' }, { n: 2 }]);
  fakeClock();
  world(
    [
      { number: 41, repo: TOOLS, head: 'slice/ST-9/1', base: 'main', list: 'OPEN', views: [listed(99, { comments: [LATE] })] },
      { number: 57, repo: '', head: CLAIM, base: 'main', list: 'OPEN', draft: true, views: [{}] },
    ],
    TRUE_HEAD,
  );
  const res = await run(['pr', 'wait', 'ST-9'], r.svc);
  expect(lastLine(res.out)).toBe('pr-wait: feedback #41: 1 comments, 0 reviews, 0 inline (repository tools, logins not printed)');
  expect(commitReads()).toEqual([]);
}, 120_000);
