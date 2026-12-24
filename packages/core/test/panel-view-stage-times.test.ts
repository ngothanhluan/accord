// The ticket tab says how long each finished stage took. The CLI wrote the figures (`currentDetail.stageTimes`, one `{ stage, text }` per finished stage); the pane keeps the well formed ones,
// joins them in the order of the lane's stages and draws them dim under the stage track. It parses and adds up no figure, and an older CLI, whose JSON has no such key, draws the tab as before.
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

async function load(file: 'view.js' | 'register.js'): Promise<any> {
  const dir = mkdtempSync(join(tmpdir(), 'accord-panel-times-'));
  dirs.push(dir);
  for (const f of pluginTargets({ runtimes: ['claude'] }, { name: '@accord-dev/accord', version: '9.9.9' })) {
    const p = join(dir, ...f.path.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.text);
  }
  return import(/* @vite-ignore */ pathToFileURL(join(dir, '.claude/accord-panel/plugin/hooks', file)).href);
}

const detailOf = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'ST-1',
  title: 'Login form',
  stage: 'review',
  lane: 'M',
  tasksDone: 3,
  tasksTotal: 3,
  branch: 't/ST-1',
  holder: 'me@x',
  blockedBy: [],
  intent: ['Owners log in.'],
  criteria: [],
  ...over,
});
// the CLI's own entries, out of order on purpose: the order drawn is the lane's
const TIMES = [
  { stage: 'build', text: '~2h22 (+5h33 no commits)' },
  { stage: 'intent', text: '~14m' },
  { stage: 'plan', text: '~41m' },
];
const LINE = 'intent ~14m · plan ~41m · build ~2h22 (+5h33 no commits)';

// the ticket tab's view of a detail, read through the same reader a `dashboard --json` answer goes through
async function viewOf(detail: Record<string, unknown>): Promise<any> {
  const { detailOutcome, ticketView } = await load('view.js');
  const state = detailOutcome({ exitCode: 0, stdout: JSON.stringify(detail), stderr: '' });
  expect(state.ticket).toBeDefined();
  return ticketView({ ticket: { id: 'ST-1', state }, now: 0 });
}

const flat = (children: unknown): string => (Array.isArray(children) ? children : [children]).map((c: any) => (c && typeof c === 'object' ? flat(c.props?.children) : String(c ?? ''))).join('');

// the pane opened on a claimed ticket with this detail, through the real register module; gives the children of the tab's column
async function drawn(detail: Record<string, unknown>, props: Record<string, unknown> = {}): Promise<any[]> {
  const hooks: { event: string; fn: (...a: any[]) => any }[] = [];
  (await load('register.js')).register((event: string, a: any, b?: any) => hooks.push({ event, fn: b ?? a }));
  let tree: any;
  const open = new Set<string>();
  const stdout = JSON.stringify({
    yours: { rows: [{ id: 'ST-1', title: 'Login form' }], more: 0 },
    team: { rows: [], more: 0 },
    ready: { rows: [], more: 0 },
    epics: { rows: [], more: 0 },
    summary: { inProgress: 1, ready: 0, blocked: 0, backlog: 0, done: 0, withoutLane: 0, withSchemaErrors: 0 },
    current: 'ST-1',
    currentDetail: detail,
  });
  const fire = (event: string, e: any): Promise<any> => Promise.resolve(hooks.find((h) => h.event === event)?.fn($, e, async () => e));
  const draw = async (): Promise<void> => {
    const r = await fire('ui.render', { component: 'Pane', requestId: 'accord-panel', surface: 'terminal', props });
    if (r?.type) tree = r;
  };
  const el = (type: string) => (p: any) => ({ type, props: p });
  const $: any = {
    agent: { list: vi.fn(async () => []) },
    clock: { after: vi.fn(() => ({ cancel: () => undefined })), every: vi.fn(() => ({ cancel: () => undefined })) },
    session: { surfaces: vi.fn(async () => []), root: vi.fn(async () => '/work/repo') },
    store: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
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
  return tree.props.children;
}

const textsOf = (children: any[]): string[] => children.map((c) => (c.type === 'Text' ? flat(c.props.children) : c.type));
// the rows of the `lately` block, without its heading
const logRowsOf = (children: any[]): number => {
  const block = children.find((c) => c.type === 'Box' && flat(c.props.children?.[0]?.props?.children) === 'lately');
  return block.props.children.length - 1;
};

it('risk:regression the finished stages give one line in the order of the lane, each figure as the CLI wrote it', async () => {
  expect((await viewOf(detailOf({ stageTimes: TIMES }))).times).toBe(LINE);
  // lane S has no plan stage: an entry for a stage the lane does not have is not drawn
  expect((await viewOf(detailOf({ lane: 'S', stageTimes: TIMES }))).times).toBe('intent ~14m · build ~2h22 (+5h33 no commits)');
});

it('risk:regression drawn through the real register module the line stands dim and wrapped right under the stage track (D-17)', async () => {
  const kids = await drawn(detailOf({ stageTimes: TIMES }), { bodyColumns: 90 });
  const texts = textsOf(kids);
  const at = texts.indexOf(LINE);
  expect(at, texts.join('\n')).toBeGreaterThan(0);
  expect(kids[at].props).toMatchObject({ dimColor: true, wrap: 'wrap' });
  // the track, one connected line
  expect(texts[at - 1]).toMatch(/^intent .+ verify$/);
  // without the key the tab is the same tab, one child shorter
  expect(textsOf(await drawn(detailOf(), { bodyColumns: 90 }))).toEqual(texts.filter((_, i) => i !== at));
});

it('risk:regression no key, an empty list, a value that is no list and a bad entry each draw no line and no empty row', async () => {
  const bare = await viewOf(detailOf());
  expect('times' in bare).toBe(false);
  const nothing: unknown[] = [
    [],
    'intent ~14m',
    { stage: 'intent', text: '~14m' },
    null,
    7,
    [null, 'intent', ['intent', '~14m']],
    [{ stage: 'intent' }, { stage: 'plan', text: 41 }, { stage: 'build', text: null }],
    [{ stage: 'approach', text: '~3m' }, { stage: 'constructor', text: '~3m' }, { text: '~3m' }],
    [{ stage: 'intent', text: '   ' }],
  ];
  for (const stageTimes of nothing) expect(await viewOf(detailOf({ stageTimes })), JSON.stringify(stageTimes)).toEqual(bare);
  // the bad entries leave the good ones alone, and a stage named twice is drawn once, as it was first named
  const mixed = [null, { stage: 'ship', text: '~9m' }, { stage: 'plan', text: '~41m' }, { stage: 'plan', text: '~99m' }];
  expect((await viewOf(detailOf({ stageTimes: mixed }))).times).toBe('plan ~41m');
  expect(textsOf(await drawn(detailOf({ stageTimes: [] })))).toEqual(textsOf(await drawn(detailOf())));
});

it('risk:injection a figure with control or direction characters is cleaned and one longer than 60 characters is left out', async () => {
  const dirty = [{ stage: 'intent', text: '~14m\u001b[31m\u202e\n(+1h00 no commits)' }];
  expect((await viewOf(detailOf({ stageTimes: dirty }))).times).toBe('intent ~14m [31m (+1h00 no commits)');
  const long = [
    { stage: 'intent', text: 'x'.repeat(60) },
    { stage: 'plan', text: 'y'.repeat(61) },
  ];
  expect((await viewOf(detailOf({ stageTimes: long }))).times).toBe(`intent ${'x'.repeat(60)}`);
});

it('risk:regression a ticket whose records git does not hold draws no line, as it draws no track', async () => {
  const warnings = [{ kind: 'not-committed', text: 'accord/ is ignored by git' }];
  const tv = await viewOf(detailOf({ stageTimes: TIMES, warnings }));
  expect(tv.notCommitted).toBe('accord/ is ignored by git');
  expect('times' in tv).toBe(false);
});

it('risk:regression the rows of the line are counted, so the log still ends inside the pane', async () => {
  const log = Array.from({ length: 40 }, (_, i) => ({ at: 100 - i, kind: 'commit', text: `build: step ${i}` }));
  const rows = async (over: Record<string, unknown>, columns: number): Promise<number> => logRowsOf(await drawn(detailOf({ log, ...over }), { bodyColumns: columns, scroll: { bodyRows: 30 } }));
  // one row in a pane wider than the line, two in one that is narrower
  expect((await rows({}, 90)) - (await rows({ stageTimes: TIMES }, 90))).toBe(1);
  expect((await rows({}, 40)) - (await rows({ stageTimes: TIMES }, 40))).toBe(2);
});
