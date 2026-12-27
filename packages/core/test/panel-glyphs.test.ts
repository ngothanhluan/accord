// A person's own mark stands before each accord agent's name in the ticket tab. It is typed into the pane's settings, checked, kept in the pane's own store on that machine and drawn by the next
// session; a person who set none sees the pane as before, and the colours and motion they saved stay as they were. A row also says how its agent ended or that it waits, with a sign of its own
// for each of the four states, read from the words the host gives.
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
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const TYPES = ['critic', 'debugger', 'discusser', 'executor', 'final-reviewer', 'foreign-reviewer', 'judge', 'planner', 'researcher', 'reviewer', 'scout', 'verifier'];
const WRENCH = '\u{1F527}';
// motion off, so a running agent's sign is the same at every draw
const STILL = { v: 1, motion: 'off', effects: {} };

const flat = (children: unknown): string => (Array.isArray(children) ? children : [children]).map((c: any) => (c && typeof c === 'object' ? flat(c.props?.children) : String(c ?? ''))).join('');
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

// one session of the pane on a claimed ticket; `store` is the mod's own store on this machine and outlives the session
async function session(store: Map<string, unknown>, { unreadable = false, detail = {}, props = {} }: { unreadable?: boolean; detail?: Record<string, unknown>; props?: Record<string, unknown> } = {}) {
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
    currentDetail: { id: 'ST-1', title: 'Login form', stage: 'build', lane: 'M', tasksDone: 1, tasksTotal: 3, branch: 't/ST-1', holder: 'me@x', blockedBy: [], intent: [], criteria: [], ...detail },
  });
  // set by a case to make the next refresh of the drawn picture fail with this text
  let broken: string | undefined;
  const fire = (event: string, e: any): Promise<any> => Promise.resolve(hooks.find((h) => h.event === event)?.fn($, e, async () => e));
  const draw = async (): Promise<void> => {
    const r = await fire('ui.render', { component: 'Pane', requestId: 'accord-panel', surface: 'terminal', props });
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
    process: { run: vi.fn(async (argv: string[]) => (broken !== undefined && argv.includes('--no-fetch') ? { exitCode: 3, stdout: '', stderr: broken } : { exitCode: 0, stdout, stderr: '' })) },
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
  // a field's key gets a `#n` after its n-th Enter
  const input = (key: string): any => nodes('Input').find((n) => String(n.props.key).replace(/#\d+$/, '') === key)?.props;
  return {
    nodes,
    texts,
    // a turn of the main loop ends, so the pane runs its refresh, which fails with `stderr`
    failRefresh: async (stderr: string): Promise<void> => {
      broken = stderr;
      await fire('turn.complete', {});
      await flush();
    },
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
    // an accord agent starts: it is on the host's list, `ago` milliseconds old, and its first turn starts
    start: async (id: string, type: string, ago = 0): Promise<void> => {
      agents.push({ id, type, startTime: Date.now() - ago, status: 'running' });
      await fire('turn.start', { agentId: id });
      await flush();
    },
    // another turn of an agent that already started, and one tool call of it
    turn: async (id: string): Promise<void> => {
      await fire('turn.start', { agentId: id });
      await flush();
    },
    tool: async (id: string): Promise<void> => {
      await fire('tool.call', { tool: 'Read', file_path: 'src/view.js', agentId: id });
      await flush();
    },
    finish: async (id: string): Promise<void> => {
      await fire('turn.complete', { agentId: id, durationMs: 1000 });
      await flush();
    },
    // the word the host's list now has for an agent; `gone` takes it off the list
    says: (id: string, status: string): void => {
      const i = agents.findIndex((a) => a.id === id);
      if (status === 'gone') agents.splice(i, 1);
      else agents[i]!.status = status;
    },
    // the agent's own turn ends, with the host's reason or with none
    end: async (id: string, reason?: string): Promise<void> => {
      await fire('turn.complete', { agentId: id, durationMs: 125000, ...(reason === undefined ? {} : { reason }) });
      await flush();
    },
    // a turn of the main loop ends, so the pane reads the host's list again
    turnEnd: async (): Promise<void> => {
      await fire('turn.complete', {});
      await flush();
    },
    redraw: draw,
    // one agent's row: the sign and name, their colour, and the texts after them (the time first)
    row: (name: string): { text: string; color: unknown; dim: unknown; rest: string[] } => {
      const box = nodes('Box').find((b) => b.props.paddingLeft === 2 && flat(b.props.children?.[0]?.props?.children).endsWith(` ${name}`));
      const [head, ...rest] = box.props.children;
      return { text: flat(head.props.children), color: head.props.color, dim: head.props.dimColor, rest: rest.map((c: any) => flat(c.props.children)) };
    },
    tabsLine: (): string => String(nodes('Button').find((n) => n.props.key === 'tab:ticket')?.props.label),
    // the agent rows, sorted: a row opens with the sign of its state
    rows: (): string[] => texts().filter((t) => /^[◐✓✗◇] /u.test(t)).sort(),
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

it('risk:regression a mark saved for the planner stays the planner\'s, and the discusser takes one of its own', async () => {
  const store = new Map<string, unknown>([['settings', { ...STILL, marks: { planner: WRENCH } }]]);
  const h = await session(store);
  await h.start('a1', 'accord-planner');
  await h.start('a2', 'accord-discusser');
  expect(h.rows()).toEqual(['◐ discusser', `◐ ${WRENCH} planner`].sort());
  await h.openSettings();
  expect(h.input('mark:discusser').value).toBe('auto');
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

  const blind = await session(new Map<string, unknown>([['settings', { ...STILL, marks: { executor: WRENCH } }]]), { unreadable: true });
  await blind.start('a1', 'accord-executor');
  // the defaults move the running sign, so only what follows it is compared
  expect(blind.texts().filter((t) => t.endsWith('executor')).map((t) => t.slice(2))).toEqual(['executor']);
});

it('risk:parsing a mark that is not accepted keeps the old one, says why in red and is never drawn', async () => {
  const store = new Map<string, unknown>([['settings', { ...STILL, marks: { executor: WRENCH } }]]);
  const h = await session(store);
  await h.openSettings();
  const red = (): string[] => h.nodes('Text').filter((n) => n.props.color === 'red').map((n) => flat(n.props.children));
  for (const bad of ['abc', '\u001b[31m', 'x'.repeat(10_000)]) {
    await h.submit('mark:executor', bad);
    expect(red(), bad.slice(0, 20)).toEqual(['a mark is one or two characters or emoji, at most 4 columns wide']);
    expect(h.input('mark:executor').value).toBe(WRENCH);
  }
  expect(h.texts().some((t) => t.includes('xxxx'))).toBe(false);
  await h.press('save');
  expect(store.get('settings')).toMatchObject({ marks: { executor: WRENCH } });
  // the next good value takes the line away
  await h.submit('mark:executor', 'ex');
  expect(red()).toEqual([]);
});

const CJK = '\u4E2D';
const criterion = (id: string): Record<string, unknown> => ({ id, title: 'Logs in', label: 'passing', steps: [], test: null, testResult: null, ticked: false, verification: null });

it('risk:regression the criteria id column is as wide as its widest id in cells', async () => {
  const widthOf = async (ids: string[]): Promise<unknown> => {
    const h = await session(new Map<string, unknown>([['settings', STILL]]), { detail: { criteria: ids.map(criterion) } });
    // the fixed-width box that holds an id of the list under the chips
    return h.nodes('Box').find((b) => b.props.flexShrink === 0 && flat(b.props.children) === ids[0])?.props.width;
  };
  expect(await widthOf(['ac-1', 'ac-10'])).toBe(5);
  // three CJK characters and `-2` are eight columns, not five
  expect(await widthOf(['ac-1', CJK.repeat(3) + '-2'])).toBe(8);
});

it('risk:regression the failed refresh line is cut to the pane in cells', async () => {
  const h = await session(new Map<string, unknown>([['settings', STILL]]), { props: { bodyColumns: 30 } });
  await h.failRefresh(CJK.repeat(20));
  // 16 columns of lead-in and six wide characters are 28; a seventh would leave no column for the ellipsis
  expect(h.texts()).toContain('refresh failed: ' + CJK.repeat(6) + '\u2026');
});

it('risk:regression the rows of a wrapped line are counted in cells, so the log still ends inside the pane', async () => {
  const log = Array.from({ length: 40 }, (_, i) => ({ at: 100 - i, kind: 'commit', text: `build: step ${i}` }));
  const rows = async (text: string): Promise<number> => {
    const h = await session(new Map<string, unknown>([['settings', STILL]]), { detail: { log, stageTimes: [{ stage: 'intent', text }] }, props: { bodyColumns: 40, scroll: { bodyRows: 30 } } });
    const block = h.nodes('Box').find((b) => flat(b.props.children?.[0]?.props?.children) === 'lately');
    return block.props.children.length - 1;
  };
  // 37 columns take one row of 40; 30 wide characters make 67 columns and take two
  expect((await rows('x'.repeat(30))) - (await rows(CJK.repeat(30)))).toBe(1);
});

// the fixed colours of the default preset
const TICK = '#6fd39a';
const WAIT = '#e07a4f';
const FAIL = '#ff6b6b';
// an agent's age when it starts, so its clock reads 1:05
const AGE = 65_500;
const still = (): Promise<Awaited<ReturnType<typeof session>>> => session(new Map<string, unknown>([['settings', STILL]]));

it('risk:regression an agent the host lists as failed or killed, or whose turn ends aborted, refused or in error, is drawn as failed and keeps its own time', async () => {
  const h = await still();
  await h.start('a1', 'accord-executor', AGE);
  await h.start('a2', 'accord-scout', AGE);
  await h.start('a3', 'accord-planner', AGE);
  await h.start('a4', 'accord-critic', AGE);
  await h.start('a5', 'accord-judge', AGE);
  await h.end('a3', 'aborted');
  await h.end('a4', 'refusal');
  await h.end('a5', 'error');
  h.says('a1', 'failed');
  h.says('a2', 'killed');
  await h.turnEnd();
  expect(h.rows()).toEqual(['✗ critic', '✗ executor', '✗ judge', '✗ planner', '✗ scout']);
  for (const name of ['executor', 'scout', 'planner', 'critic', 'judge']) expect(h.row(name), name).toMatchObject({ color: FAIL, dim: undefined });
  expect(['executor', 'scout'].map((n) => h.row(n).rest[0])).toEqual(['1:05', '1:05']);
  expect(['planner', 'critic', 'judge'].map((n) => h.row(n).rest[0])).toEqual(['2:05', '2:05', '2:05']);
});

it('risk:regression an agent the host lists as completed or no longer lists, or whose turn ends with an answer or with no reason, is drawn as done', async () => {
  const h = await still();
  await h.start('a1', 'accord-executor');
  await h.start('a2', 'accord-scout');
  await h.start('a3', 'accord-planner');
  await h.start('a4', 'accord-critic');
  await h.end('a2', 'answer');
  await h.end('a3');
  h.says('a1', 'completed');
  h.says('a4', 'gone');
  await h.turnEnd();
  expect(h.rows()).toEqual(['✓ critic', '✓ executor', '✓ planner', '✓ scout']);
  for (const name of ['executor', 'scout', 'planner', 'critic']) expect(h.row(name), name).toMatchObject({ color: TICK, dim: true });
});

it('risk:regression an agent the host lists as waiting is drawn as waiting, counts as running and keeps its clock until it runs again', async () => {
  const h = await still();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  await h.start('a1', 'accord-executor', AGE);
  h.says('a1', 'waiting');
  await h.turnEnd();
  expect(h.row('executor')).toMatchObject({ text: '◇ executor', color: WAIT, dim: undefined, rest: ['1:05'] });
  expect(h.tabsLine()).toContain('◐1');
  clock.mockReturnValue(now + 60_000);
  await h.redraw();
  expect(h.row('executor').rest).toEqual(['2:05']);
  h.says('a1', 'running');
  await h.turnEnd();
  expect(h.rows()).toEqual(['◐ executor']);
  // its turn ends while it waits on its own work: the list says so, and it is not finished
  h.says('a1', 'waiting');
  await h.end('a1', 'answer');
  expect(h.rows()).toEqual(['◇ executor']);
  expect(h.tabsLine()).toContain('◐1');
  h.says('a1', 'completed');
  await h.turnEnd();
  expect(h.rows()).toEqual(['✓ executor']);
  expect(h.tabsLine()).not.toContain('◐');
  // a list that is behind the turn's end still brings the waiting sign at its next reading
  await h.start('a2', 'accord-scout');
  await h.end('a2', 'answer');
  h.says('a2', 'waiting');
  await h.turnEnd();
  expect(h.row('scout')).toMatchObject({ text: '◇ scout', color: WAIT });
});

it('risk:regression a tool call of an agent drawn as waiting draws it as working, though the list still says it waits', async () => {
  const h = await still();
  await h.start('a1', 'accord-executor');
  h.says('a1', 'waiting');
  // the list lags: its turn starts and it still reads as waiting
  await h.turn('a1');
  expect(h.rows()).toEqual(['◇ executor']);
  await h.tool('a1');
  expect(h.rows()).toEqual(['◐ executor']);
});

it('risk:concurrency a turn that ends with no reason and a list that says failed give a failed row in either order', async () => {
  const h = await still();
  // the list first, read before the turn ends
  await h.start('a1', 'accord-executor');
  h.says('a1', 'failed');
  await h.turnEnd();
  await h.end('a1');
  // the turn's end first, while the list still says running
  await h.start('a2', 'accord-scout');
  await h.end('a2');
  expect(h.row('scout').text).toBe('✓ scout');
  h.says('a2', 'failed');
  await h.turnEnd();
  // both at once: the list already says failed when the turn ends
  await h.start('a3', 'accord-planner');
  h.says('a3', 'killed');
  await h.end('a3', 'answer');
  expect(h.rows()).toEqual(['✗ executor', '✗ planner', '✗ scout']);
  expect(h.row('scout').rest[0]).toBe('2:05');
});

it('risk:parsing a status word or a reason the pane does not know changes nothing', async () => {
  const h = await still();
  await h.start('a1', 'accord-executor');
  await h.start('a2', 'accord-scout');
  await h.start('a3', 'accord-planner');
  h.says('a1', 'paused');
  h.says('a2', 'toString');
  await h.turnEnd();
  expect(h.rows()).toEqual(['◐ executor', '◐ planner', '◐ scout']);
  await h.end('a3', 'max_tokens');
  expect(h.row('planner').text).toBe('✓ planner');
});

const BADGES = { 'state:running': WRENCH, 'state:done': 'ok', 'state:failed': '!!', 'state:waiting': CJK };
const FIELDS = ['state:running', 'state:done', 'state:failed', 'state:waiting'];

// one agent in each state: executor running, scout done, planner failed, critic waiting
const four = async (h: Awaited<ReturnType<typeof session>>): Promise<void> => {
  await h.start('a1', 'accord-executor');
  await h.start('a2', 'accord-scout');
  await h.start('a3', 'accord-planner');
  await h.start('a4', 'accord-critic');
  await h.end('a2', 'answer');
  await h.end('a3', 'error');
  h.says('a4', 'waiting');
  await h.turnEnd();
};

it('risk:regression a badge typed for each state is drawn in the rows of that state and in a new session, and a reset brings the default back', async () => {
  const store = new Map<string, unknown>([['settings', STILL]]);
  const first = await session(store);
  await first.openSettings();
  expect(FIELDS.map((k) => [first.input(k).label, first.input(k).value])).toEqual(['running', 'done', 'failed', 'waiting'].map((l) => [l, 'auto']));
  // the fields wrap inside a narrow pane, and one dim line says what fits
  const box = first.nodes('Box').find((b) => b.props.flexWrap === 'wrap' && b.props.children.some((c: any) => c.props?.children?.[0]?.props?.key === 'state:running'));
  expect(box.props.children).toHaveLength(4);
  expect(first.texts()).toContain('marks and badges: one or two characters or emoji \u00B7 auto for the default \u00B7 kept for you only');
  for (const [k, v] of Object.entries(BADGES)) await first.submit(k, v);
  await first.press('save');
  expect(store.get('settings')).toMatchObject({ v: 1, marks: BADGES });

  const next = await session(store);
  await four(next);
  expect(next.rows()).toEqual([]);
  expect(['executor', 'scout', 'planner', 'critic'].map((n) => next.row(n).text)).toEqual([`${WRENCH} executor`, 'ok scout', '!! planner', `${CJK} critic`]);
  expect(['planner', 'critic'].map((n) => next.row(n).color)).toEqual([FAIL, WAIT]);

  await next.openSettings();
  for (const k of FIELDS) await next.submit(k, 'auto');
  await next.press('settings:back');
  expect(next.rows()).toEqual(['\u25C7 critic', '\u25D0 executor', '\u2713 scout', '\u2717 planner'].sort());
});

it('risk:regression a badge that is not accepted keeps the old one and says why under its row', async () => {
  const store = new Map<string, unknown>([['settings', { ...STILL, marks: { 'state:failed': '!!' } }]]);
  const h = await session(store);
  await h.openSettings();
  await h.submit('state:failed', 'abc');
  const red = h.nodes('Box').filter((b) => b.props.children.some((c: any) => c.type === 'Text' && c.props.color === 'red'));
  expect(red).toHaveLength(1);
  expect(red[0].props.children[0].props.key).toBe('state:failed#1');
  expect(h.input('state:failed').value).toBe('!!');
  await h.press('save');
  expect(store.get('settings')).toMatchObject({ marks: { 'state:failed': '!!' } });
});

it('risk:regression with motion on, a set running badge stands still where the spinner turned', async () => {
  const signs = async (marks: Record<string, string>): Promise<string[]> => {
    const h = await session(new Map<string, unknown>([['settings', { v: 1, motion: 'mine', effects: { shimmer: true }, marks }]]));
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - (now % 1000));
    await h.start('a1', 'accord-executor');
    const out = [h.row('executor').text];
    clock.mockReturnValue(now - (now % 1000) + 125);
    await h.redraw();
    out.push(h.row('executor').text);
    clock.mockRestore();
    return out;
  };
  expect(await signs({})).toEqual(['\u25D0 executor', '\u25D3 executor']);
  expect(await signs({ 'state:running': 'ok' })).toEqual(['ok executor', 'ok executor']);
});

it('risk:regression a failure or waiting colour too faint is refused, and the badge takes the colour of the preset', async () => {
  const h = await session(new Map<string, unknown>([['settings', { ...STILL, marks: { 'state:failed': '!!', 'state:waiting': '??' }, places: { fail: '#3ec6e0', wait: '#3ec6e0' } }]]));
  await h.start('a1', 'accord-planner');
  await h.start('a2', 'accord-critic');
  await h.end('a1', 'error');
  h.says('a2', 'waiting');
  await h.turnEnd();
  expect([h.row('planner').color, h.row('critic').color]).toEqual(['#3ec6e0', '#3ec6e0']);
  await h.openSettings();
  await h.submit('place:fail', '#101010');
  expect(h.texts()).toContain("too faint on this background (#0b0c10); using the preset's #ff6b6b");
  await h.submit('place:wait', '#101010');
  await h.press('settings:back');
  expect([h.row('planner').color, h.row('critic').color]).toEqual([FAIL, WAIT]);
});

it('risk:regression a row with a type mark and a badge reads badge, mark, name', async () => {
  const h = await session(new Map<string, unknown>([['settings', { ...STILL, marks: { executor: WRENCH, 'state:failed': '!!' } }]]));
  await h.start('a1', 'accord-executor-ui');
  await h.end('a1', 'aborted');
  expect(h.row('executor-ui').text).toBe(`!! ${WRENCH} executor-ui`);
});

// The host's text field, as seen live in Claude Code 2.1.358: typing shows at once, Enter empties the field, and a drawn value replaces what the field holds only when it differs from the value drawn
// before it under the same key. The pane draws each typed letter back, so after Enter the kept text is the value drawn last and the field stayed blank until the next session.
it('risk:data-loss a settings field shows its kept text after Enter, and the old one after a refusal', async () => {
  const h = await session(new Map());
  await h.openSettings();
  const held = new Map<string, { drawn: string; text: string }>();
  const shown = (key: string): string => {
    const p = h.input(key);
    const f = held.get(p.key);
    if (f === undefined || f.drawn !== p.value) held.set(p.key, { drawn: p.value, text: p.value });
    return held.get(p.key)!.text;
  };
  const enter = async (key: string, text: string): Promise<string> => {
    shown(key);
    const p = h.input(key);
    held.get(p.key)!.text = text;
    p.onInput(text);
    await flush();
    shown(key);
    held.get(p.key)!.text = '';
    h.input(key).onSubmit(text);
    await flush();
    return shown(key);
  };
  expect(await enter('mark:executor', WRENCH)).toBe(WRENCH);
  // the same text once more, and a refused one
  expect(await enter('mark:executor', WRENCH)).toBe(WRENCH);
  expect(await enter('mark:executor', 'abc')).toBe(WRENCH);
  expect(await enter('state:failed', 'x!')).toBe('x!');
  expect(await enter('place:title', '#4f8ef7')).toBe('#4f8ef7');
  expect(await enter('custom:0', '#112233')).toBe('#112233');
  await h.press('settings:back');
  await h.press('tab:dashboard');
  expect(await enter('search', 'login')).toBe('login');
});
