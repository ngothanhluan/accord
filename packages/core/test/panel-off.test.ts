// What the pane says and keeps when it is not simply current: a refresh that fails keeps the picture with one line above it, a person who switched accord off is told so when they open the pane
// (and only then), and every process the pane starts runs in the session's root folder, whatever folder the session's shell stands in.
// The real register.js is driven through a fake host with an in-memory `$.fs` (a trimmed copy of the host of panel.test.ts, which this file does not import).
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
type Kind = 'fast' | 'full' | 'show' | 'other';

async function loadPanel(): Promise<{ register: (on: Handler) => void }> {
  const dir = mkdtempSync(join(tmpdir(), 'accord-panel-off-'));
  dirs.push(dir);
  for (const f of pluginTargets({ runtimes: ['claude'] }, PKG)) {
    const p = join(dir, ...f.path.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.text);
  }
  return import(/* @vite-ignore */ pathToFileURL(join(dir, '.claude/accord-panel/plugin/hooks/register.js')).href);
}

const flat = (children: unknown): string => (Array.isArray(children) ? children : [children]).map((c: any) => (c && typeof c === 'object' ? flat(c.props?.children) : String(c ?? ''))).join('');
// which kind of run an argv is: the draw path, the background fetch or a `show`
const kindOf = (argv: string[]): Kind => (argv[3] === 'show' ? 'show' : argv[3] === 'dashboard' ? (argv.includes('--no-fetch') ? 'fast' : 'full') : 'other');

const ROOT = '/work/repo with space';
const MARKER = ROOT + '/.git/accord-off';

async function host(files: Record<string, string> = {}) {
  const hooks: { event: string; matcher: Record<string, unknown>; fn: Handler }[] = [];
  (await loadPanel()).register((event: string, a: any, b?: any) => hooks.push(b ? { event, matcher: a, fn: b } : { event, matcher: {}, fn: a }));
  const open = new Set<string>();
  const pending: { argv: string[]; res: (r: Result) => void; rej: (e: unknown) => void }[] = [];
  const runs: { argv: string[]; init: unknown }[] = [];
  let tree: any;
  const take = (kind: Kind): (typeof pending)[number] => {
    const at = pending.findIndex((p) => kindOf(p.argv) === kind);
    if (at < 0) throw new Error('no pending ' + kind + ' run');
    return pending.splice(at, 1)[0];
  };
  const h = {
    files: new Map<string, string>(Object.entries(files)),
    columns: undefined as number | undefined,
    rows: undefined as number | undefined,
    placement: undefined as string | undefined,
    drawn: () => tree !== undefined,
    async fire(event: string, e: any): Promise<any> {
      const chain = hooks.filter((x) => x.event === event && Object.entries(x.matcher).every(([k, v]) => e[k] === v));
      const run = (i: number): Promise<any> => (i >= chain.length ? Promise.resolve(e) : Promise.resolve(chain[i].fn($, e, () => run(i + 1))));
      return run(0);
    },
    // settles the oldest pending run of a kind, then lets what follows from it run
    async settle(kind: Kind, r: Partial<Result>): Promise<void> {
      take(kind).res({ exitCode: 0, stdout: '', stderr: '', ...r });
      await quiet();
    },
    async fail(kind: Kind, err: unknown): Promise<void> {
      take(kind).rej(err);
      await quiet();
    },
    count: (kind: Kind) => runs.filter((r) => kindOf(r.argv) === kind).length,
    runs: () => runs,
    async draw(): Promise<void> {
      const props = {
        ...(h.columns === undefined ? {} : { bodyColumns: h.columns }),
        ...(h.placement === undefined ? {} : { placement: h.placement }),
        ...(h.rows === undefined ? {} : { scroll: { bodyRows: h.rows } }),
      };
      const r = await h.fire('ui.render', { component: 'Pane', requestId: 'accord-panel', surface: 'terminal', props });
      if (r && r.type) tree = r;
    },
    nodes: (type: string): any[] => {
      const out: any[] = [];
      const walk = (n: any): void => {
        if (!n || typeof n !== 'object') return;
        if (n.type === type) out.push(n);
        if (n.type === 'Text') return;
        for (const c of n.props?.children ?? []) walk(c);
      };
      walk(tree);
      return out;
    },
    texts: (): string[] => h.nodes('Text').map((n) => flat(n.props.children)),
    press: async (key: string): Promise<void> => {
      h.nodes('Button').find((b) => b.props.key === key)?.props.onPress();
      await quiet();
    },
    // the rows of the `lately` block, without its heading
    logRows: (): number => tree.props.children.find((c: any) => c.type === 'Box' && flat(c.props.children?.[0]?.props?.children) === 'lately').props.children.length - 1,
  };
  const el = (type: string) => (p: any) => ({ type, props: p });
  const $: any = {
    agent: { list: vi.fn(async () => []) },
    clock: { after: vi.fn(() => ({ cancel: () => undefined })), every: vi.fn(() => ({ cancel: () => undefined })) },
    session: { surfaces: vi.fn(async () => []), root: vi.fn(async () => ROOT) },
    fs: {
      read: vi.fn(async (p: string) => h.files.get(p) ?? Promise.reject(new Error('ENOENT'))),
      write: vi.fn(async (p: string, text: string) => void h.files.set(p, text)),
      exists: vi.fn(async (p: string) => h.files.has(p)),
      stat: vi.fn(async (p: string) => (h.files.has(p) ? { kind: 'file' } : p === ROOT + '/.git' ? { kind: 'dir' } : Promise.reject(new Error('ENOENT')))),
    },
    store: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
    process: {
      run: vi.fn((argv: string[], init: unknown) => {
        runs.push({ argv, init });
        return new Promise<Result>((res, rej) => pending.push({ argv, res, rej }));
      }),
    },
    command: { register: vi.fn(async () => ({})), run: vi.fn(async () => ({})) },
    ui: {
      open: vi.fn(async ({ id }: { id: string }) => {
        open.add(id);
        await h.draw();
      }),
      panes: vi.fn(async () => [...open].map((id) => ({ id, isPlaced: true }))),
      toast: vi.fn(() => undefined),
      invalidate: vi.fn(async () => h.draw()),
      resolve: () => ({ Box: el('Box'), Text: el('Text'), Button: el('Button'), Input: el('Input'), Progress: el('Progress') }),
    },
  };
  return Object.assign(h, { $ });
}

// the fake host has no real timers: a few macrotasks let every promise it holds run
const quiet = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

const board = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  yours: { rows: [], more: 0 },
  team: { rows: [], more: 0 },
  ready: { rows: [], more: 0 },
  epics: { rows: [], more: 0 },
  summary: { inProgress: 0, ready: 0, blocked: 0, backlog: 0, done: 0, withoutLane: 0, withSchemaErrors: 0 },
  ...over,
});
// a dashboard with a claimed ticket, so both tabs have something to draw
const claimed = (title = 'Login form', detail: Record<string, unknown> = {}): string =>
  JSON.stringify(
    board({
      current: 'ST-1',
      currentDetail: { id: 'ST-1', title, stage: 'build', lane: 'M', tasksDone: 1, tasksTotal: 3, branch: 't/ST-1', holder: 'me@x', blockedBy: [], intent: ['Owners log in.'], criteria: [], ...detail },
      yours: { rows: [{ id: 'ST-1', title }], more: 0 },
      ready: { rows: [{ id: 'ST-2', title: 'Export' }], more: 0 },
    }),
  );
const start = { cwd: '.', surface: 'terminal', isInteractive: true };
const turn = { reason: 'answer' };
const command = { command: 'accord-panel' };
const OFF = 'accord is off for you in this clone: run node .claude/accord.mjs on to switch it on';
const failures = (texts: string[]): string[] => texts.filter((t) => t.startsWith('refresh failed: '));

// the pane opened at a session start with its first draw-path run settled; the background fetch it started answers the same text, so nothing else is in flight
async function opened(stdout = claimed(), files: Record<string, string> = {}): Promise<Awaited<ReturnType<typeof host>>> {
  const h = await host(files);
  await h.fire('session.start', start);
  await quiet();
  await h.settle('fast', { stdout });
  await h.settle('full', { stdout });
  return h;
}

// one turn's end, its draw-path run still pending
async function nextRefresh(h: Awaited<ReturnType<typeof host>>): Promise<void> {
  await h.fire('turn.complete', turn);
  await quiet();
}

it('risk:regression a refresh that fails keeps the dashboard and the ticket, with one line above them until a good one (D-11.9)', async () => {
  const cases: [string, (h: Awaited<ReturnType<typeof host>>) => Promise<void>, string][] = [
    ['exit 3', (h) => h.settle('fast', { exitCode: 3, stderr: 'npm notice x\nfatal: \u001b[31mbad\u202e object\nsecond line\n' }), 'refresh failed: fatal: [31mbad object'],
    ['no dashboard', (h) => h.settle('fast', { stdout: 'not json' }), 'refresh failed: accord dashboard --json printed no dashboard'],
    ['thrown', (h) => h.fail('fast', new Error('timed out')), 'refresh failed: accord did not finish: timed out'],
  ];
  for (const [name, fail, line] of cases) {
    const h = await opened();
    await nextRefresh(h);
    await fail(h);
    // the ticket tab
    let texts = h.texts();
    expect(failures(texts), name).toEqual([line]);
    expect(texts, name).toContain('Login form');
    expect(texts.indexOf(line), name).toBeLessThan(texts.indexOf('Login form'));
    // a failed run starts no background fetch
    expect(h.count('full'), name).toBe(1);
    // the dashboard tab
    await h.press('tab:dashboard');
    texts = h.texts();
    expect(failures(texts), name).toEqual([line]);
    expect(texts.indexOf(line), name).toBeLessThan(texts.indexOf('YOURS'));
    expect(texts, name).toContain('Export');
    // the next good refresh takes the line away
    await nextRefresh(h);
    await h.settle('fast', { stdout: claimed() });
    expect(failures(h.texts()), name).toEqual([]);
    expect(h.texts(), name).toContain('Export');
  }
});

it('risk:regression the failure line is cut to the pane and shows in the widget form too (D-11.9)', async () => {
  const h = await opened();
  h.columns = 30;
  await nextRefresh(h);
  await h.settle('fast', { exitCode: 3, stderr: 'fatal: not a git repository (or any of the parent directories)\n' });
  const [line] = failures(h.texts());
  expect(line).toBe('refresh failed: fatal: not a …');
  expect([...line]).toHaveLength(30);
  h.placement = 'widget';
  await h.draw();
  expect(h.texts()[0]).toBe(line);
  expect(h.texts().length).toBeGreaterThan(1);
});

it('risk:regression a picture drawn from the cache stays when the first refresh fails (D-11.9)', async () => {
  const cache = JSON.stringify({ v: '9.9.9', savedAt: 1, text: claimed('Cached form') });
  const h = await host({ [ROOT + '/.git/accord-panel.json']: cache });
  await h.fire('session.start', start);
  await quiet();
  await h.settle('fast', { exitCode: 2, stderr: 'no network\n' });
  expect(h.texts()).toContain('Cached form');
  expect(failures(h.texts())).toEqual(['refresh failed: no network']);
});

it('risk:regression a first refresh that fails with nothing drawn shows the whole message, as before (D-11.9)', async () => {
  const h = await host();
  await h.fire('session.start', start);
  await quiet();
  await h.settle('fast', { exitCode: 2, stderr: 'first line\nsecond line\n' });
  expect(h.texts()).toEqual(['first line', 'second line']);
});

it('risk:concurrency a refresh that fails after a newer picture was drawn changes neither the picture nor the line, and two asked for during a run are one more run', async () => {
  const fails: [string, (h: Awaited<ReturnType<typeof host>>) => Promise<void>][] = [
    ['exit 3', (h) => h.settle('fast', { exitCode: 3, stderr: 'boom\n' })],
    ['thrown', (h) => h.fail('fast', new Error('timed out'))],
  ];
  for (const [name, fail] of fails) {
    const h = await host();
    await h.fire('session.start', start);
    await quiet();
    await h.settle('fast', { stdout: claimed() });
    // a refresh starts while the first one's background fetch still runs
    await nextRefresh(h);
    await h.settle('full', { stdout: claimed('Fetched form') });
    await fail(h);
    expect(failures(h.texts()), name).toEqual([]);
    // the dashboard tab holds the newer picture, not the message (the ticket tab keeps its own detail whatever happens)
    await h.press('tab:dashboard');
    expect(h.texts(), name).toContain('Fetched form');
    expect(h.texts(), name).toContain('YOURS');
    expect(failures(h.texts()), name).toEqual([]);
    // two asked for during a run: one run and one more
    await nextRefresh(h);
    const before = h.count('fast');
    await nextRefresh(h);
    await nextRefresh(h);
    expect(h.count('fast'), name).toBe(before);
    await h.settle('fast', { stdout: claimed() });
    expect(h.count('fast'), name).toBe(before + 1);
    await h.settle('fast', { stdout: claimed() });
    expect(h.count('fast'), name).toBe(before + 1);
  }
});

it('risk:regression a typed /accord-panel says accord is off above the dashboard until the marker is gone, and a session start stays silent (D-12)', async () => {
  const h = await host({ [MARKER]: '' });
  await h.fire('session.start', start);
  await h.fire('session.attach', { surface: 'desktop' });
  await quiet();
  expect(h.$.ui.open).not.toHaveBeenCalled();
  expect(h.$.process.run).not.toHaveBeenCalled();
  expect(h.drawn()).toBe(false);
  // in a pane narrower than the line it wraps, so the command is never cut
  h.columns = 40;
  await h.fire('command.run', command);
  await quiet();
  expect(h.texts()).toEqual([OFF, 'Loading…']);
  expect(h.nodes('Text')[0].props.wrap).toBe('wrap');
  await h.settle('fast', { stdout: claimed() });
  let texts = h.texts();
  expect(texts.indexOf(OFF)).toBeGreaterThanOrEqual(0);
  expect(texts.indexOf(OFF)).toBeLessThan(texts.indexOf('Login form'));
  await h.press('tab:dashboard');
  texts = h.texts();
  expect(texts.indexOf(OFF)).toBeLessThan(texts.indexOf('YOURS'));
  expect(texts).toContain('Export');
  // the widget form says it too
  h.placement = 'widget';
  await h.draw();
  expect(h.texts()[0]).toBe(OFF);
  h.placement = undefined;
  // switched on again: the next refresh drops the line
  h.files.delete(MARKER);
  await nextRefresh(h);
  await h.settle('fast', { stdout: claimed() });
  expect(h.texts()).not.toContain(OFF);
  expect(h.texts()).toContain('Export');
});

it('risk:regression without the marker the pane never says accord is off, at a session start or on a typed command (D-12)', async () => {
  const h = await opened();
  expect(h.texts()).not.toContain(OFF);
  await h.fire('command.run', command);
  await quiet();
  await h.settle('fast', { stdout: claimed() });
  expect(h.texts()).not.toContain(OFF);
});

it('risk:regression the lines above the tab are counted, so the log still ends inside the pane', async () => {
  const log = Array.from({ length: 40 }, (_, i) => ({ at: 100 - i, kind: 'commit', text: `build: step ${i}` }));
  const text = claimed('Login form', { log });
  const h = await opened(text);
  h.rows = 30;
  h.columns = 90;
  await h.draw();
  const plain = h.logRows();
  await nextRefresh(h);
  await h.settle('fast', { exitCode: 3, stderr: 'boom\n' });
  expect(plain - h.logRows()).toBe(1);
  // the off line takes one row in a wide pane and three in one of 40 columns
  h.files.set(MARKER, '');
  await h.fire('command.run', command);
  await quiet();
  await h.settle('fast', { stdout: text });
  expect(plain - h.logRows()).toBe(1);
  h.columns = 40;
  await h.draw();
  const narrow = h.logRows();
  h.files.delete(MARKER);
  await nextRefresh(h);
  await h.settle('fast', { stdout: text });
  expect(h.logRows() - narrow).toBe(3);
});

it('risk:regression every process the pane starts gets the session root as its working directory (D-20)', async () => {
  const h = await opened();
  await h.press('tab:dashboard');
  await h.press('show:ST-2');
  await nextRefresh(h);
  await h.settle('fast', { stdout: claimed() });
  expect([h.count('fast') > 0, h.count('full') > 0, h.count('show') > 0]).toEqual([true, true, true]);
  for (const r of h.runs()) expect(r.init, r.argv.slice(3).join(' ')).toEqual({ timeoutMs: 120000, cwd: ROOT });
});
