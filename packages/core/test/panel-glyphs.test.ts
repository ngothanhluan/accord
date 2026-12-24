// A person's own mark stands before each accord agent's name in the ticket tab. It is typed into the pane's settings, checked, kept in the pane's own store on that machine and drawn by the next
// session; a person who set none sees the pane as before, and the colours and motion they saved stay as they were.
// view.js and register.js are loaded from the generated plugin files, as the real pane loads them.
/* eslint-disable @typescript-eslint/no-explicit-any -- the pane is untyped JavaScript and the fake host mirrors an untyped mod API */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { pluginTargets } from '../src/index.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const TYPES = ['critic', 'debugger', 'executor', 'final-reviewer', 'foreign-reviewer', 'judge', 'planner', 'researcher', 'reviewer', 'scout', 'verifier'];
const WRENCH = '\u{1F527}';
// motion off, so a running agent's sign is the same at every draw
const STILL = { v: 1, motion: 'off', effects: {} };

const flat = (children: unknown): string => (Array.isArray(children) ? children : [children]).map((c: any) => (c && typeof c === 'object' ? flat(c.props?.children) : String(c ?? ''))).join('');
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

// one session of the pane on a claimed ticket; `store` is the mod's own store on this machine and outlives the session
async function session(store: Map<string, unknown>, unreadable = false) {
  const dir = mkdtempSync(join(tmpdir(), 'accord-panel-glyphs-'));
  dirs.push(dir);
  for (const f of pluginTargets({ runtimes: ['claude'] }, { name: '@accord-dev/accord', version: '9.9.9' })) {
    const p = join(dir, ...f.path.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.text);
  }
  const mod = await import(/* @vite-ignore */ pathToFileURL(join(dir, '.claude/accord-panel/plugin/hooks/register.js')).href);
  const hooks: { event: string; fn: (...a: any[]) => any }[] = [];
  mod.register((event: string, a: any, b?: any) => hooks.push({ event, fn: b ?? a }));
  let tree: any;
  const open = new Set<string>();
  const agents: Record<string, unknown>[] = [];
  const stdout = JSON.stringify({
    yours: { rows: [{ id: 'ST-1', title: 'Login form' }], more: 0 },
    team: { rows: [], more: 0 },
    ready: { rows: [], more: 0 },
    epics: { rows: [], more: 0 },
    summary: { inProgress: 1, ready: 0, blocked: 0, backlog: 0, done: 0, withoutLane: 0, withSchemaErrors: 0 },
    current: 'ST-1',
    currentDetail: { id: 'ST-1', title: 'Login form', stage: 'build', lane: 'M', tasksDone: 1, tasksTotal: 3, branch: 't/ST-1', holder: 'me@x', blockedBy: [], intent: [], criteria: [] },
  });
  const fire = (event: string, e: any): Promise<any> => Promise.resolve(hooks.find((h) => h.event === event)?.fn($, e, async () => e));
  const draw = async (): Promise<void> => {
    const r = await fire('ui.render', { component: 'Pane', requestId: 'accord-panel', surface: 'terminal', props: {} });
    if (r?.type) tree = r;
  };
  const el = (type: string) => (p: any) => ({ type, props: p });
  const $: any = {
    agent: { list: vi.fn(async () => agents) },
    clock: { after: vi.fn(() => ({ cancel: () => undefined })), every: vi.fn(() => ({ cancel: () => undefined })) },
    session: { surfaces: vi.fn(async () => []), root: vi.fn(async () => '/work/repo') },
    store: {
      get: vi.fn(async (k: string) => {
        if (unreadable) throw new Error('no store');
        return store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : undefined;
      }),
      set: vi.fn(async (k: string, v: unknown) => void store.set(k, JSON.parse(JSON.stringify(v)))),
    },
    process: { run: vi.fn(async () => ({ exitCode: 0, stdout, stderr: '' })) },
    command: { register: vi.fn(async () => ({})), run: vi.fn(async () => ({})) },
    ui: {
      open: vi.fn(async ({ id }: { id: string }) => {
        open.add(id);
        await draw();
      }),
      panes: vi.fn(async () => [...open].map((id) => ({ id, isPlaced: true }))),
      toast: vi.fn(() => undefined),
      invalidate: vi.fn(async () => draw()),
      resolve: () => ({ Box: el('Box'), Text: el('Text'), Button: el('Button'), Input: el('Input'), Progress: el('Progress') }),
    },
  };
  await fire('session.start', { cwd: '.', surface: 'terminal', isInteractive: true });
  await vi.waitFor(() => expect(flat(tree?.props.children)).toContain('Login form'));

  const nodes = (type: string): any[] => {
    const out: any[] = [];
    const walk = (n: any): void => {
      if (!n || typeof n !== 'object') return;
      if (n.type === type) out.push(n);
      if (n.type === 'Text') return;
      for (const c of n.props?.children ?? []) walk(c);
    };
    walk(tree);
    return out;
  };
  const texts = (): string[] => nodes('Text').map((n) => flat(n.props.children));
  const press = async (key: string): Promise<void> => {
    nodes('Button').find((n) => n.props.key === key)?.props.onPress();
    await flush();
  };
  const input = (key: string): any => nodes('Input').find((n) => n.props.key === key)?.props;
  return {
    texts,
    press,
    input,
    markFields: (): any[] => nodes('Input').map((n) => n.props).filter((p) => String(p.key).startsWith('mark:')),
    openSettings: async (): Promise<void> => {
      await press('settings');
    },
    submit: async (key: string, text: string): Promise<void> => {
      input(key).onSubmit(text);
      await flush();
    },
    // an accord agent starts: it is on the host's list and its first turn starts
    start: async (id: string, type: string): Promise<void> => {
      agents.push({ id, type, startTime: Date.now(), status: 'running' });
      await fire('turn.start', { agentId: id });
      await flush();
    },
    finish: async (id: string): Promise<void> => {
      await fire('turn.complete', { agentId: id, durationMs: 1000 });
      await flush();
    },
    // the agent rows, sorted: a row opens with the running or the done sign
    rows: (): string[] => texts().filter((t) => /^[◐✓] /u.test(t)).sort(),
  };
}

it('risk:regression a typed mark is saved and a new session draws it before the name of its agent and of its -ui agent', async () => {
  const store = new Map<string, unknown>([['settings', STILL]]);
  const first = await session(store);
  await first.openSettings();
  // one field per agent type, in alphabetical order, each unset
  expect(first.markFields().map((f) => f.key)).toEqual(TYPES.map((t) => `mark:${t}`));
  expect(first.markFields().map((f) => f.label)).toEqual(TYPES);
  expect(first.markFields().map((f) => f.value)).toEqual(TYPES.map(() => 'auto'));
  await first.submit('mark:executor', WRENCH);
  expect(first.input('mark:executor').value).toBe(WRENCH);
  await first.press('save');
  expect(store.get('settings')).toMatchObject({ v: 1, marks: { executor: WRENCH } });

  const next = await session(store);
  await next.start('a1', 'accord-executor');
  await next.start('a2', 'accord-executor-ui');
  await next.start('a3', 'accord-scout');
  await next.finish('a2');
  expect(next.rows()).toEqual([`◐ ${WRENCH} executor`, '◐ scout', `✓ ${WRENCH} executor-ui`].sort());
});

it('risk:regression a store saved before the marks keeps every colour and the motion and sets no mark', async () => {
  const old = { v: 1, palette: 'ember', custom: ['#010203', '#040506', '#070809'], style: 'solid', places: { title: '#3ec6e0' }, motion: 'mine', effects: { comet: true } };
  const store = new Map<string, unknown>([['settings', old]]);
  const h = await session(store);
  await h.openSettings();
  expect(h.markFields().map((f) => f.value)).toEqual(TYPES.map(() => 'auto'));
  await h.press('save');
  expect(store.get('settings')).toEqual({ ...old, marks: {} });
});

it('risk:regression an untouched pane draws every agent row with its sign and name alone', async () => {
  const h = await session(new Map<string, unknown>([['settings', STILL]]));
  await h.start('a1', 'accord-executor');
  await h.start('a2', 'accord-scout');
  await h.finish('a2');
  expect(h.rows()).toEqual(['◐ executor', '✓ scout']);
});

it('risk:regression Default clears the marks with the rest and a session whose store cannot be read draws none', async () => {
  const store = new Map<string, unknown>([['settings', { ...STILL, palette: 'ember', marks: { executor: WRENCH } }]]);
  const h = await session(store);
  await h.openSettings();
  expect(h.input('mark:executor').value).toBe(WRENCH);
  await h.press('default');
  expect(h.input('mark:executor').value).toBe('auto');
  await h.press('save');
  expect(store.get('settings')).toMatchObject({ palette: 'aurora', marks: {} });

  const blind = await session(new Map<string, unknown>([['settings', { ...STILL, marks: { executor: WRENCH } }]]), true);
  await blind.start('a1', 'accord-executor');
  // the defaults move the running sign, so only what follows it is compared
  expect(blind.texts().filter((t) => t.endsWith('executor')).map((t) => t.slice(2))).toEqual(['executor']);
});
