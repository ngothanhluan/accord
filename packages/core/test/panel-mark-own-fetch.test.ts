// The pane's change mark and its own background fetch. The fetch rewrites packed-refs, which the mark lists, so a mark that is not read again after the fetch would make the next tick start one more refresh for a change the pane made itself.
// The real register.js driven through a small fake host, as panel-mark.test.ts does; the difference is that the background `dashboard --json` run is held and settled by the test, and settling it rewrites packed-refs.
/* eslint-disable @typescript-eslint/no-explicit-any -- the fake host mirrors an untyped mod API */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { pluginTargets } from '../src/index.js';

const PKG = { name: '@accord-dev/accord', version: '9.9.9' };
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type Handler = (...a: any[]) => any;
type Result = { exitCode: number; stdout: string; stderr: string };
type Timer = { ms: number; fn: () => unknown; cancelled: boolean; kind: string };

async function loadPanel(): Promise<{ register: (on: Handler) => void }> {
  const dir = mkdtempSync(join(tmpdir(), 'accord-panel-own-fetch-'));
  dirs.push(dir);
  for (const f of pluginTargets({ runtimes: ['claude'] }, PKG)) {
    const p = join(dir, ...f.path.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.text);
  }
  return import(/* @vite-ignore */ pathToFileURL(join(dir, '.claude/accord-panel/plugin/hooks/register.js')).href);
}

const GIT = '/work/repo/.git';
const PACKED = GIT + '/packed-refs';
const W2 = GIT + '/worktrees/w2/logs/HEAD';
const BOARD = JSON.stringify({
  yours: { rows: [], more: 0 },
  team: { rows: [], more: 0 },
  ready: { rows: [], more: 0 },
  epics: { rows: [], more: 0 },
  summary: { inProgress: 0, ready: 0, blocked: 0, backlog: 0, done: 0, withoutLane: 0, withSchemaErrors: 0 },
});

async function host() {
  const hooks: { event: string; matcher: Record<string, unknown>; fn: Handler }[] = [];
  (await loadPanel()).register((event: string, a: any, b?: any) => hooks.push(b ? { event, matcher: a, fn: b } : { event, matcher: {}, fn: a }));
  const open = new Set<string>();
  // the runs from local refs (`--no-fetch`) and the background runs that fetch, each held until the test settles it
  const local: ((r: Result) => void)[] = [];
  const fetches: ((r: Result) => void)[] = [];
  const h = {
    sizes: new Map<string, number>([
      [GIT + '/logs/HEAD', 100],
      [PACKED, 10],
      [W2, 50],
    ]),
    timers: [] as Timer[],
    // what the pane asked of the CLI so far
    localRuns: 0,
    fetchRuns: 0,
    async fire(event: string, e: any): Promise<any> {
      const chain = hooks.filter((x) => x.event === event && Object.entries(x.matcher).every(([k, v]) => e[k] === v));
      const run = (i: number): Promise<any> => (i >= chain.length ? Promise.resolve(e) : Promise.resolve(chain[i].fn($, e, () => run(i + 1))));
      const result = await run(0);
      for (let i = 0; i < 8; i++) await Promise.resolve();
      return result;
    },
    settleLocal: (stdout = BOARD) => (local.shift() as (r: Result) => void)({ exitCode: 0, stdout, stderr: '' }),
    // the fetch run finishes with packed-refs rewritten, as a real fetch that moves a remote ref does
    settleFetch: (rewrite = true) => {
      if (rewrite) h.sizes.set(PACKED, (h.sizes.get(PACKED) as number) + 7);
      (fetches.shift() as (r: Result) => void)({ exitCode: 0, stdout: BOARD, stderr: '' });
    },
    pendingFetches: () => fetches.length,
    live: (): Timer[] => h.timers.filter((t) => t.kind === 'every' && !t.cancelled),
  };
  const timer = (kind: string) => (ms: number, fn: () => unknown): { cancel: () => void } => {
    const t = { ms, fn, cancelled: false, kind };
    h.timers.push(t);
    return { cancel: () => void (t.cancelled = true) };
  };
  const statOf = (path: string): any => {
    if (h.sizes.has(path)) return { kind: 'file', size: h.sizes.get(path), mtimeMs: 1 };
    if (path === GIT) return { kind: 'dir' };
    return undefined;
  };
  const $: any = {
    agent: { list: vi.fn(async () => []) },
    clock: { after: vi.fn(timer('after')), every: vi.fn(timer('every')) },
    session: { surfaces: vi.fn(async () => []), root: vi.fn(async () => '/work/repo') },
    fs: {
      read: vi.fn(async () => Promise.reject(new Error('ENOENT'))),
      write: vi.fn(async () => undefined),
      exists: vi.fn(async (path: string) => statOf(path) !== undefined),
      stat: vi.fn(async (path: string) => statOf(path) ?? Promise.reject(new Error('ENOENT'))),
      list: vi.fn(async (path: string) => (path === GIT + '/worktrees' ? [{ name: 'w2', kind: 'dir' }] : Promise.reject(new Error('ENOENT')))),
    },
    store: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
    process: {
      run: vi.fn((argv: string[]) => {
        const isFetch = argv[3] === 'dashboard' && !argv.includes('--no-fetch');
        if (isFetch) h.fetchRuns += 1;
        else h.localRuns += 1;
        return new Promise<Result>((res) => (isFetch ? fetches : local).push(res));
      }),
    },
    command: { register: vi.fn(async () => ({})), run: vi.fn(async () => ({})) },
    ui: {
      open: vi.fn(async ({ id }: { id: string }) => {
        open.add(id);
        await draw();
      }),
      panes: vi.fn(async () => [...open].map((id) => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true }))),
      toast: vi.fn(() => undefined),
      invalidate: vi.fn(async (event: string) => {
        if (event === 'ui.render') await draw();
      }),
      resolve: () => ({
        Box: (p: any) => ({ type: 'Box', props: p }),
        Text: (p: any) => ({ type: 'Text', props: p }),
        Button: (p: any) => ({ type: 'Button', props: p }),
        Input: (p: any) => ({ type: 'Input', props: { ...p, value: p.value ?? '' } }),
        Progress: (p: any) => ({ type: 'Progress', props: p }),
      }),
    },
  };
  const draw = async (): Promise<void> => {
    await h.fire('ui.render', { component: 'Pane', requestId: 'accord-panel', surface: 'terminal', props: {} });
  };
  return Object.assign(h, { $ });
}

// every promise the fake host holds has run: it has no real timers, so one macrotask is enough
const quiet = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const tick = async (h: Awaited<ReturnType<typeof host>>): Promise<void> => {
  await h.live()[0].fn();
  await quiet();
};

// the pane open in an interactive terminal, its first run from local refs and the fetch that follows both finished
async function settledPane(): Promise<Awaited<ReturnType<typeof host>>> {
  const h = await host();
  await h.fire('session.start', { cwd: '.', surface: 'terminal', isInteractive: true });
  h.settleLocal();
  await quiet();
  expect(h.fetchRuns).toBe(1);
  h.settleFetch();
  await quiet();
  return h;
}

it('risk:regression one change in another worktree makes exactly one refresh, and the pane\'s own fetch that follows starts no second one', async () => {
  const h = await settledPane();
  const localBefore = h.localRuns;
  // the first fetch rewrote packed-refs; the three ticks after it find nothing to do
  for (let i = 0; i < 3; i++) await tick(h);
  expect(h.localRuns).toBe(localBefore);
  // another session's commit appends to its worktree's reflog
  h.sizes.set(W2, 120);
  await tick(h);
  expect(h.localRuns).toBe(localBefore + 1);
  h.settleLocal();
  await quiet();
  // the refresh starts the background fetch, which moves packed-refs once more
  expect(h.pendingFetches()).toBe(1);
  h.settleFetch();
  await quiet();
  for (let i = 0; i < 3; i++) await tick(h);
  expect(h.localRuns).toBe(localBefore + 1);
  expect(h.pendingFetches()).toBe(0);
});

it('risk:regression a commit in another worktree after the pane\'s own fetch still makes one more refresh within one tick', async () => {
  const h = await settledPane();
  h.sizes.set(W2, 120);
  await tick(h);
  h.settleLocal();
  await quiet();
  h.settleFetch();
  await quiet();
  const localBefore = h.localRuns;
  await tick(h);
  expect(h.localRuns).toBe(localBefore);
  h.sizes.set(W2, 150);
  await tick(h);
  expect(h.localRuns).toBe(localBefore + 1);
  expect(h.pendingFetches()).toBe(0);
  h.settleLocal();
  await quiet();
  expect(h.pendingFetches()).toBe(1);
});

it('risk:regression a commit that lands while the pane\'s own fetch runs is not swallowed by the re-read after it', async () => {
  const h = await settledPane();
  h.sizes.set(W2, 120);
  await tick(h);
  h.settleLocal();
  await quiet();
  expect(h.pendingFetches()).toBe(1);
  const localBefore = h.localRuns;
  // the commit and the end of the fetch fall between two ticks
  h.sizes.set(W2, 180);
  h.settleFetch();
  await quiet();
  await tick(h);
  expect(h.localRuns).toBe(localBefore + 1);
});

it('risk:regression the mark still lists packed-refs, the reflogs and the holds file of the clone', async () => {
  const h = await settledPane();
  h.$.fs.stat.mockClear();
  await tick(h);
  const statted = h.$.fs.stat.mock.calls.map((c: unknown[]) => String(c[0]));
  expect(statted).toEqual(expect.arrayContaining([GIT + '/logs/HEAD', PACKED, GIT + '/accord/holds', W2]));
});
