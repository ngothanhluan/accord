// Phase 10 999.60, 10-ac-15 (pane half), T-10-27: the review summary counts each round's findings per lens as well as per severity and counts a finding the judge dropped as `dropped`, never open; the flightdeck pane draws one
// lens line per lens under each round. Only names of lenses and counts leave the summary: no finding text reaches the JSON. The tests state behaviour only.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { pluginTargets, reviewSummary } from '../src/index.js';
import { claimedUnder, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Row {
  head: string;
  parts: string[];
  security: string | undefined;
  lenses?: string[];
}
async function loadView(): Promise<{ reviewRows: (review: unknown) => { heading: string; rounds: Row[] }; detailOutcome: (r: { exitCode: number; stdout: string; stderr: string }) => { ticket?: { review?: { rounds?: unknown[] } }; message?: string } }> {
  const dir = mkdtempSync(join(tmpdir(), 'accord-panel-lens-'));
  dirs.push(dir);
  for (const f of pluginTargets({ runtimes: ['claude'] }, { name: '@accord-dev/accord', version: '9.9.9' })) {
    const p = join(dir, ...f.path.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.text);
  }
  return import(/* @vite-ignore */ pathToFileURL(join(dir, '.claude/accord-panel/plugin/hooks/view.js')).href);
}

const OPEN_Q = 'Should 1 [patch]: a comma is not quoted — src/a.ts:1 — open — lens: quality';
const FIXED_Q = 'Should 2 [patch]: the cell is not quoted — src/b.ts:2 — fixed in abc1234 — checked: src/b.ts:2 — addressed: src/b.ts:3 — lens: quality';
const DROPPED_S = 'Should 3 [patch]: the header is dropped by the writer — src/c.ts:3 — dropped by judge: src/c.ts:3 "the line keeps the header" — lens: security';
const NO_LENS = 'Should 4 [patch]: a name could be shorter — src/d.ts:4 — open';
const tally = (open: number, fixed: number, deferred: number, dropped: number) => ({ open, fixed, deferred, dropped });

/** A ticket claimed at 0.24.0 whose first review round holds the four findings above. */
const summaryOf = () => reviewSummary(claimedUnder(scopeSnapshot({ review: v2Review([[{ lines: [OPEN_Q, FIXED_Q, DROPPED_S, NO_LENS] }]]) }), '0.24.0'), 'T-1');

it('risk:regression the review summary counts each round per lens, a finding with no lens under (none), and a judge-dropped finding as dropped and never open (999.60, 10-ac-15)', () => {
  const round = summaryOf()?.rounds[0];
  expect(round?.lenses).toEqual({
    quality: tally(1, 1, 0, 0),
    security: tally(0, 0, 0, 1),
    '(none)': tally(1, 0, 0, 0),
  });
  // the round's own tally counts the dropped finding under dropped, never open
  expect(round?.findings.Should).toEqual(tally(2, 1, 0, 1));
  expect(round?.findings.Must).toEqual(tally(0, 0, 0, 0));
});

it('risk:regression the lens names are listed in code point order with (none) last, and a round with no finding holds no lens (999.60)', () => {
  const lines = ['Should 1 [patch]: one — src/a.ts:1 — open — lens: zeta', 'Should 2 [patch]: two — src/a.ts:2 — open', 'Should 3 [patch]: three — src/a.ts:3 — open — lens: alpha'];
  const s = reviewSummary(claimedUnder(scopeSnapshot({ review: v2Review([[{ lines }, { lines: [] }]]) }), '0.24.0'), 'T-1');
  expect(Object.keys(s?.rounds[0].lenses ?? {})).toEqual(['alpha', 'zeta', '(none)']);
  expect(s?.rounds[1].lenses).toEqual({});
});

it('risk:regression a lens named like an inherited property is counted as a lens of its own and reaches no prototype (999.60, T-10-27)', () => {
  const lines = ['Should 1 [patch]: one — src/a.ts:1 — open — lens: constructor', 'Should 2 [patch]: two — src/a.ts:2 — open — lens: constructor'];
  const s = reviewSummary(claimedUnder(scopeSnapshot({ review: v2Review([[{ lines }]]) }), '0.24.0'), 'T-1');
  expect(s?.rounds[0].lenses).toEqual({ constructor: tally(2, 0, 0, 0) });
  expect(Object.getPrototypeOf(JSON.parse(JSON.stringify(s?.rounds[0].lenses)))).toBe(Object.prototype);
});

it('risk:security the summary JSON holds lens names and counts only, never finding text (999.60, T-10-27)', () => {
  const json = JSON.stringify(summaryOf());
  for (const text of ['comma is not quoted', 'cell is not quoted', 'header is dropped', 'keeps the header', 'could be shorter', 'src/a.ts', 'abc1234']) expect(json).not.toContain(text);
});

it('risk:regression the pane rows give one lens line per lens, open fixed dropped, and the dropped count beside open and fixed (999.60, 10-ac-15)', async () => {
  const { reviewRows } = await loadView();
  const rows = reviewRows({ cycle: 1, round: 1, cap: 5, rounds: [{ n: 1, findings: { Must: tally(0, 0, 0, 0), Should: tally(2, 1, 0, 1), Nice: tally(0, 0, 0, 0) }, lenses: { quality: tally(1, 1, 0, 0), security: tally(0, 0, 0, 1), '(none)': tally(1, 0, 0, 0) } }] });
  expect(rows.rounds[0].parts).toEqual(['Should 2 open 1 fixed 1 dropped']);
  expect(rows.rounds[0].lenses).toEqual(['quality 1/1/0', 'security 0/0/1', '(none) 1/0/0']);
});

it('risk:regression a summary of an older CLI, with no lenses key and no dropped count, is drawn as before (999.60)', async () => {
  const { reviewRows } = await loadView();
  const old = { n: 1, findings: { Must: { open: 1, fixed: 2, deferred: 0 }, Should: { open: 0, fixed: 0, deferred: 1 }, Nice: { open: 0, fixed: 0, deferred: 0 } } };
  const rows = reviewRows({ cycle: 1, round: 1, cap: 5, rounds: [old] });
  expect(rows.rounds[0]).toEqual({ head: 'r1/5', parts: ['Must 1 open 2 fixed', 'Should 1 deferred'], security: undefined });
  expect(Object.hasOwn(rows.rounds[0], 'lenses')).toBe(false);
});

it('risk:parsing a malformed lenses or dropped value is dropped as the pane drops other malformed keys, and the review still shows (999.60, 10-ac-15)', async () => {
  const { detailOutcome } = await loadView();
  const base = { id: 'T-1', title: 'Login form', stage: 'review', lane: 'M', tasksDone: 1, tasksTotal: 1, branch: 't/T-1', holder: null, blockedBy: [], intent: [], criteria: [] };
  const read = (round: Record<string, unknown>) => detailOutcome({ exitCode: 0, stderr: '', stdout: JSON.stringify({ ...base, review: { cycle: 1, round: 1, cap: 5, rounds: [round] } }) }).ticket?.review?.rounds?.[0];
  const findings = { Must: tally(0, 0, 0, 0), Should: tally(1, 0, 0, 1), Nice: tally(0, 0, 0, 0) };
  expect(read({ n: 1, findings, lenses: { quality: tally(1, 0, 0, 0) } })).toEqual({ n: 1, findings, lenses: { quality: tally(1, 0, 0, 0) } });
  // each malformed shape of lenses is dropped and the round, with its severity counts, is still drawn
  for (const bad of ['quality', ['quality'], null, { quality: 1 }, { quality: { open: 1, fixed: 0 } }, { quality: { open: '1', fixed: 0, deferred: 0, dropped: 0 } }, { quality: tally(1, 0, 0, 0), other: 'x' }]) {
    const round = read({ n: 1, findings, lenses: bad });
    expect(round, JSON.stringify(bad)).toEqual({ n: 1, findings });
  }
  // a dropped count that is no number is dropped from its tally, and the older counts stay
  const noDropped = read({ n: 1, findings: { ...findings, Should: { open: 1, fixed: 0, deferred: 0, dropped: 'many' } } });
  expect(noDropped).toEqual({ n: 1, findings: { ...findings, Should: { open: 1, fixed: 0, deferred: 0 } } });
  // an older CLI's summary has neither key and is kept as it is
  const older = { n: 1, findings: { Must: { open: 1, fixed: 0, deferred: 0 }, Should: { open: 0, fixed: 0, deferred: 0 }, Nice: { open: 0, fixed: 0, deferred: 0 } } };
  expect(read(older)).toEqual(older);
});
