// Phase 10 D-12 (as amended 2026-11-28), 10-ac-18, 10-ac-19, 10-ac-11: a gray area of discuss.md that took its default ends ` — Ruling: <default> — <cost if wrong>` in place of a `D-nn`, and a
// discuss.md that lists no area is no longer refused, for a ticket claimed at or after DISCUSS_RULINGS_FROM; a ticket claimed under 0.23.1 answers as it did at b4477211, byte for byte.
import { describe, expect, it } from 'vitest';
import { DISCUSS_RULINGS_FROM, gateReady, loadSnapshot, parseDiscuss } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, REPORT } from '../../../test/helpers/lane.js';

const DISCUSS = 'accord/tickets/T-1/discuss.md';
const FORM = ' — Ruling: <default> — <cost if wrong>';

const build = (discuss: string | undefined, pin: string): RepoSnapshot => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1'),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
    },
    'T-1',
  );
  if (discuss !== undefined) files[DISCUSS] = discuss;
  return { ...loadSnapshot({ files, tree: Object.keys(files).sort() }), claimPins: { 'T-1': { pin } } };
};
const discussFindings = (r: GateResult) => r.findings.filter((f) => f.rule.startsWith('gate.discuss-'));
const readOf = (text: string) => parseDiscuss(DISCUSS, text);

describe('Ruling areas of discuss.md', () => {
  it('risk:parsing a Ruling area reads its default and its cost and names no Decision whatever its text says (10-ac-18, D-12)', () => {
    const [area] = readOf('## Gray areas\n- scope — x — Ruling: keep the flag of D-07 — D-07\n').areas;
    expect(area.ruling).toEqual({ default: 'keep the flag of D-07', cost: 'D-07' });
    expect(area.decisions).toEqual([]);
    expect(area.group).toBe('scope');
    expect(area.text).toBe('x');
  });

  it('risk:parsing the cost keeps a separator inside it, and an empty default or a missing cost reads empty (10-ac-18, D-12)', () => {
    const areas = readOf(
      ['## Gray areas', '- scope — a — b — Ruling: refuse — a caller breaks — and a second one', '- scope — x — Ruling:  — the cost', '- scope — y — Ruling: refuse', ''].join('\n'),
    ).areas;
    expect(areas.map((a) => [a.text, a.ruling])).toEqual([
      ['a — b', { default: 'refuse', cost: 'a caller breaks — and a second one' }],
      ['x', { default: '', cost: 'the cost' }],
      ['y', { default: 'refuse', cost: '' }],
    ]);
  });

  it('risk:parsing an area with a D-nn and an area with neither read as before (10-ac-11)', () => {
    const areas = readOf('## Gray areas\n- behaviour — what export prints — D-01, D-02\n- scope — whether totals are exported\n- one line, no separator\n').areas;
    expect(areas.map((a) => [a.group, a.text, a.decisions, a.ruling])).toEqual([
      ['behaviour', 'what export prints', ['D-01', 'D-02'], undefined],
      ['scope', 'whether totals are exported', [], undefined],
      ['', 'one line, no separator', [], undefined],
    ]);
  });

  it('risk:parsing a long hostile line is read in linear time (T-10-16)', () => {
    const line = '- scope — x — ' + 'Ruling: '.repeat(20000) + ' — ' + ' — '.repeat(20000);
    const started = Date.now();
    readOf('## Gray areas\n' + line + '\n');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('risk:regression DISCUSS_RULINGS_FROM is 0.24.0 (10-ac-18, D-12)', () => {
    expect(DISCUSS_RULINGS_FROM).toBe('0.24.0');
  });
});

describe('gate ready on discuss.md from the cut-off (10-ac-18, 10-ac-19)', () => {
  const MAPPED = '## Gray areas\n- interface — the flag name — D-01\n- scope — empty input — Ruling: refuse with exit 2 — a caller expecting exit 0 breaks\n';

  it('risk:regression an area naming a Decision the ticket holds and an area with its Ruling both pass (10-ac-18, D-12)', () => {
    expect(discussFindings(gateReady(build(MAPPED, '0.24.0'), 'T-1'))).toEqual([]);
  });

  it('risk:regression a discuss.md that lists no area passes, and a missing discuss.md is still refused (10-ac-19, D-12)', () => {
    for (const text of ['## Gray areas\n', '# Discuss\n\nNothing to ask.\n']) expect(discussFindings(gateReady(build(text, '0.24.0'), 'T-1')), text).toEqual([]);
    const missing = discussFindings(gateReady(build(undefined, '0.24.0'), 'T-1'));
    expect(missing).toHaveLength(1);
    expect(missing[0].rule).toBe('gate.discuss-missing');
    expect(missing[0].reason).toContain('discuss.md is missing');
  });

  it('risk:regression a Ruling with an empty default or no cost is refused on its line, naming the form (10-ac-18, D-12, T-10-14)', () => {
    const text = ['## Gray areas', '- interface — the flag name — D-01', '- scope — x — Ruling:  — the cost', '- scope — y — Ruling: refuse', '- scope — z — Ruling: refuse — ', ''].join('\n');
    const found = discussFindings(gateReady(build(text, '0.24.0'), 'T-1'));
    expect(found.map((f) => [f.rule, f.line])).toEqual([
      ['gate.discuss-unmapped', 3],
      ['gate.discuss-unmapped', 4],
      ['gate.discuss-unmapped', 5],
    ]);
    for (const f of found) {
      expect(f.level).toBe('error');
      expect(f.reason).toContain(FORM);
    }
  });

  it('risk:regression a D-nn inside a Ruling is text and an area with no Decision and no Ruling is still refused (10-ac-18, D-12)', () => {
    const text = '## Gray areas\n- scope — x — Ruling: keep the flag of D-99 — D-98\n- scope — whether totals are exported\n';
    const found = discussFindings(gateReady(build(text, '0.24.0'), 'T-1'));
    expect(found.map((f) => [f.rule, f.line])).toEqual([['gate.discuss-unmapped', 3]]);
    expect(found[0].reason).toContain('maps to no Decision');
    expect(found[0].reason).toContain(FORM);
  });

  it('risk:regression a failed claim read fails closed to the new rules (10-ac-11)', () => {
    const snapshot = { ...build(MAPPED, '0.24.0'), claimPins: { 'T-1': { error: 'git could not read the claim' } } };
    expect(discussFindings(gateReady(snapshot, 'T-1'))).toEqual([]);
  });
});

describe('gate ready on discuss.md for a ticket claimed under 0.23.1 (10-ac-11)', () => {
  // The two literals below are the reasons of ready.ts:191 and ready.ts:162 at b4477211 (0.23.1), taken from the CLI built there.
  const UNMAPPED = (text: string) => `gray area "${text}" maps to no Decision; write the answer the owner gave as a D-nn line under ## Decisions and name it at the end of this line`;
  const EMPTY = (file: string) => `${file} lists no gray area under ## Gray areas; the discuss stage writes one line per gray area the owner answered`;

  it('risk:regression a Ruling area gives gate.discuss-unmapped with the old reason and its whole old text (10-ac-11)', () => {
    const text = '## Gray areas\n- scope — empty input — Ruling: refuse with exit 2 — a caller expecting exit 0 breaks\n';
    const found = discussFindings(gateReady(build(text, '0.23.1'), 'T-1'));
    expect(found.map((f) => [f.rule, f.line, f.level, f.reason])).toEqual([
      ['gate.discuss-unmapped', 2, 'error', UNMAPPED('empty input — Ruling: refuse with exit 2 — a caller expecting exit 0 breaks')],
    ]);
  });

  it('risk:regression an empty area list gives gate.discuss-missing with the old reason (10-ac-11)', () => {
    const found = discussFindings(gateReady(build('## Gray areas\n', '0.23.1'), 'T-1'));
    expect(found.map((f) => [f.rule, f.level, f.file, f.reason])).toEqual([['gate.discuss-missing', 'error', DISCUSS, EMPTY(DISCUSS)]]);
  });

  it('risk:regression a Ruling area with a group and nothing else keeps its old reading (10-ac-11)', () => {
    const found = discussFindings(gateReady(build('## Gray areas\n- scope — Ruling: refuse — it breaks\n', '0.23.1'), 'T-1'));
    expect(found.map((f) => f.reason)).toEqual([UNMAPPED('Ruling: refuse — it breaks')]);
  });
});
