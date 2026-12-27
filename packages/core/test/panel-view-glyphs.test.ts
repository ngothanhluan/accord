// What a person may set as an agent's mark, and how wide the pane counts a text: in terminal cells, so an emoji or a CJK character takes two and a column does not shift.
// view.js is loaded from the generated plugin files, as the real pane loads it.
/* eslint-disable @typescript-eslint/no-explicit-any -- the pane is untyped JavaScript */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { pluginTargets } from '../src/index.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// a fresh folder for each load, so each load runs the module anew
async function load(): Promise<any> {
  const dir = mkdtempSync(join(tmpdir(), 'accord-panel-marks-'));
  dirs.push(dir);
  for (const f of pluginTargets({ runtimes: ['claude'] }, { name: '@accord-dev/accord', version: '9.9.9' })) {
    const p = join(dir, ...f.path.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.text);
  }
  return import(/* @vite-ignore */ pathToFileURL(join(dir, '.claude/accord-panel/plugin/hooks/view.js')).href);
}

const WRENCH = '\u{1F527}';
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
const GEAR = '\u2699\uFE0F';
const CJK = '\u4E2D';
const REFUSED = { refused: 'a mark is one or two characters or emoji, at most 4 columns wide' };

it('risk:parsing one or two characters or emoji are accepted as typed', async () => {
  const { setMark, settingsOf, markOf } = await load();
  const base = settingsOf(undefined);
  for (const mark of ['x', 'ab', WRENCH, FAMILY, GEAR, WRENCH + GEAR, CJK, CJK + FAMILY, '*', '7']) {
    const got = setMark(base, 'executor', mark);
    expect(got, JSON.stringify(mark)).toEqual({ settings: { ...base, marks: { executor: mark } } });
    expect(markOf(got.settings, 'executor')).toBe(mark);
    // a stored mark passes the same check
    expect(settingsOf(got.settings).marks, JSON.stringify(mark)).toEqual({ executor: mark });
  }
  // spaces around a mark are cut off
  expect(setMark(base, 'scout', `  ${WRENCH}  `).settings.marks).toEqual({ scout: WRENCH });
  // a type that is not listed changes nothing
  expect(setMark(base, 'nobody', 'x')).toEqual({ settings: base });
});

it('risk:parsing anything else is refused and leaves the old mark', async () => {
  const { setMark, settingsOf } = await load();
  const held = { ...settingsOf(undefined), marks: { executor: WRENCH } };
  const refused = [
    'abc',
    // three wide signs are six columns
    WRENCH + WRENCH + WRENCH,
    '\u200D',
    '\uFE0F',
    // a letter that draws nothing
    '\u3164',
    'a b',
    'a\tb',
    '\u001b[31m',
    'x\u001b',
    '\u202E',
    'x\u202E',
    // one character under a pile of accents is one mark to count and far too long to draw
    'a' + '\u0301'.repeat(100),
    'x'.repeat(10_000),
    WRENCH.repeat(5_000),
  ];
  for (const text of refused) expect(setMark(held, 'executor', text), JSON.stringify(text.slice(0, 20))).toEqual(REFUSED);
});

it('risk:regression an empty field and auto return a mark to its default, in any letter case and with spaces around', async () => {
  const { setMark, settingsOf } = await load();
  const held = { ...settingsOf(undefined), marks: { executor: WRENCH, scout: 'x' } };
  for (const text of ['', '   ', 'auto', 'AUTO', '  Auto  ', '\tauto\n']) expect(setMark(held, 'executor', text).settings.marks, JSON.stringify(text)).toEqual({ scout: 'x' });
});

it('risk:regression a stored mark that no longer passes reads as the default for that type alone', async () => {
  const { settingsOf } = await load();
  const stored = { v: 1, palette: 'ember', marks: { executor: 'abc', scout: WRENCH, judge: 5, planner: '', critic: 'auto', verifier: '\u001b', nobody: 'x' } };
  expect(settingsOf(stored)).toMatchObject({ palette: 'ember', marks: { scout: WRENCH } });
  expect(Object.keys(settingsOf(stored).marks)).toEqual(['scout']);
  for (const marks of [undefined, {}, [], 'x', 7, null]) expect(settingsOf({ v: 1, palette: 'ember', marks }), JSON.stringify(marks)).toMatchObject({ palette: 'ember', marks: {} });
});

it('risk:regression cells count one for a letter or a sign of the pane and two for an emoji or a wide character', async () => {
  const { cells, cutCells } = await load();
  for (const one of ['a', '7', '\u00E9', '\u25D0', '\u2713', '\u2726', '\u25C6', '\u25C7', '\u2717', '\u00B7', '\u2026', '\u2699']) expect(cells(one), JSON.stringify(one)).toBe(1);
  for (const two of [WRENCH, FAMILY, GEAR, CJK, '\uAC00', '\uFF21', '\u{20000}', '\u{1F1FB}\u{1F1F3}', '\u2705']) expect(cells(two), JSON.stringify(two)).toBe(2);
  expect(cells('')).toBe(0);
  expect(cells(`ab ${WRENCH}${CJK}`)).toBe(7);
  // a cut never splits a sign and never passes the width
  expect(cutCells(`a${FAMILY}b`, 2)).toBe('a');
  expect(cutCells(`a${FAMILY}b`, 3)).toBe(`a${FAMILY}`);
  expect(cutCells('abc', 9)).toBe('abc');
});

it('risk:regression a runtime without the grapheme splitter still loads the pane and counts code points', async () => {
  const own = Object.getOwnPropertyDescriptor(Intl, 'Segmenter') as PropertyDescriptor;
  Object.defineProperty(Intl, 'Segmenter', { value: undefined, configurable: true, writable: true });
  let view: any;
  try {
    view = await load();
  } finally {
    Object.defineProperty(Intl, 'Segmenter', own);
  }
  expect(view.cells(FAMILY)).toBe([...FAMILY].length);
  expect(view.cells(CJK)).toBe(1);
  const base = view.settingsOf(undefined);
  expect(view.setMark(base, 'executor', 'ab').settings.marks).toEqual({ executor: 'ab' });
  expect(view.setMark(base, 'executor', 'abc')).toEqual(REFUSED);
  expect(view.cutCells('abc', 2)).toBe('ab');
});

const row = (over: Record<string, unknown>): Record<string, unknown> => ({ id: 'ST-1', title: 'Login form', lane: 'M', stage: 'plan', ...over });
const empty = { rows: [], more: 0 };
const widthsOf = async (over: Record<string, unknown>): Promise<Record<string, number>> => {
  const { view, outcome } = await load();
  const board = { yours: { rows: [row(over)], more: 0 }, team: empty, ready: empty, epics: empty, summary: { inProgress: 1, ready: 0, blocked: 0, backlog: 0, done: 0, withoutLane: 0, withSchemaErrors: 0 } };
  return view(outcome({ exitCode: 0, stdout: JSON.stringify(board), stderr: '' }), '').widths;
};

it('risk:regression the dashboard columns keep their widths for plain text and count a wide id in cells', async () => {
  const plain = await widthsOf({ id: 'ST-LN-12', lane: 'M', stage: 'plan' });
  expect(plain).toMatchObject({ id: 8, lane: 4, stage: 5 });
  // two CJK characters and `-1` are six columns, not four
  expect((await widthsOf({ id: CJK + CJK + '-1' })).id).toBe(6);
  expect((await widthsOf({ lane: CJK.repeat(3) })).lane).toBe(6);
  expect((await widthsOf({ stage: WRENCH.repeat(4) })).stage).toBe(8);
  // a title has no column width of its own: the others stay as they are
  expect(await widthsOf({ id: 'ST-LN-12', title: CJK.repeat(40) })).toEqual(plain);
});

it('risk:regression the tabs line drops the dashboard counts by the cells a wide id takes', async () => {
  const { tabParts, tabRows } = await load();
  const labels = (id: string): any => ({ ticket: { id, stageText: '' }, dashboard: { short: '1 yours' } });
  const counted = (id: string, columns: number): boolean => tabParts({ labels: labels(id), columns }).dashboard.length > 1;
  // `1: ` and four columns of id, `2: dashboard 1 yours`, `s: settings`, and two gaps of two: 42 columns
  for (const id of ['ST-1', CJK + CJK]) {
    expect(counted(id, 42), id).toBe(true);
    expect(counted(id, 41), id).toBe(false);
    expect(tabRows({ parts: tabParts({ labels: labels(id), columns: 42 }), columns: 42 }), id).toBe(1);
    expect(tabRows({ parts: tabParts({ labels: labels(id), columns: 42 }), columns: 41 }), id).toBe(2);
  }
});

const STATES = ['running', 'done', 'failed', 'waiting'];

it('risk:regression each of the four states takes a badge through the same check as a mark, and auto gives its default back', async () => {
  const { setMark, settingsOf, settingsView, AGENT_MARKS, STATE_BADGES } = await load();
  expect(STATE_BADGES).toEqual({ 'state:running': '\u25D0', 'state:done': '\u2713', 'state:failed': '\u2717', 'state:waiting': '\u25C7' });
  const base = settingsOf(undefined);
  expect(settingsView(base).badges).toEqual(STATES.map((label) => ({ key: `state:${label}`, label, value: 'auto' })));
  // the agent marks keep their own list
  expect(settingsView(base).marks).toHaveLength(AGENT_MARKS.length);
  for (const state of STATES) {
    const got = setMark(base, `state:${state}`, WRENCH);
    expect(got, state).toEqual({ settings: { ...base, marks: { [`state:${state}`]: WRENCH } } });
    expect(settingsOf(got.settings).marks, state).toEqual({ [`state:${state}`]: WRENCH });
    expect(setMark(got.settings, `state:${state}`, 'abc'), state).toEqual(REFUSED);
    expect(setMark(got.settings, `state:${state}`, 'auto').settings.marks, state).toEqual({});
  }
  expect(setMark(base, 'state:sleeping', 'x')).toEqual({ settings: base });
  expect(settingsOf({ v: 1, marks: { 'state:failed': '\u001b', 'state:done': 'ok', 'state:sleeping': 'x' } }).marks).toEqual({ 'state:done': 'ok' });
});

const agent = (key: string, state: string): Record<string, unknown> => ({ key, type: 'accord-executor', state, running: state === 'running' || state === 'waiting', startTime: 0, endTime: 1, durationMs: 1 });

it('risk:regression a row carries the badge of its state, and a set running badge stands still where the spinner turned', async () => {
  const { agentRows, agentMotion, setMark, settingsOf } = await load();
  const base = settingsOf(undefined);
  const fx = new Set(['eq', 'typing']);
  const roster = STATES.map((s) => agent(s, s));
  const rows = (settings: unknown): any[] => agentRows(roster, 5000, settings);
  const byKey = (list: any[], key: string): any => list.find((r) => r.key === key);
  expect(STATES.map((s) => [byKey(rows(base), s).badge, byKey(rows(base), s).badgePlace])).toEqual([
    ['\u25D0', 'agents'],
    ['\u2713', 'tick'],
    ['\u2717', 'fail'],
    ['\u25C7', 'wait'],
  ]);
  const plainRow = byKey(rows(base), 'running');
  expect(agentMotion(plainRow, roster[0], new Set(), 125)).toEqual({ mark: '\u25D0' });
  expect(agentMotion(plainRow, roster[0], fx, 125)).toMatchObject({ mark: '\u25D3' });
  expect(agentMotion(plainRow, roster[0], new Set(['orbit']), 125, 0).mark).not.toBe(agentMotion(plainRow, roster[0], new Set(['orbit']), 250, 0).mark);

  const own = setMark(base, 'state:running', WRENCH).settings;
  const ownRow = byKey(rows(own), 'running');
  expect(ownRow.badge).toBe(WRENCH);
  for (const set of [new Set<string>(), fx, new Set(['orbit'])]) expect(agentMotion(ownRow, roster[0], set, 125).mark).toBeUndefined();
  // the equalizer and the typed line are as they were
  const moving = agentMotion(plainRow, roster[0], fx, 125);
  expect(agentMotion(ownRow, roster[0], fx, 125)).toEqual({ eq: moving.eq, typed: moving.typed });
  // a waiting agent has nothing that moves
  expect(agentMotion(byKey(rows(base), 'waiting'), roster[3], fx, 125)).toEqual({});
});
