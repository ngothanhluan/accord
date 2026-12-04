// Phase 9 D-08 and Ruling R7: the scout run record, version 1. Its name and its one canonical line are fixed, and the reader accepts only the fixed fields within bounds, so a hand-edited or hostile record
// committed by a teammate is skipped and never printed.
import { describe, expect, it } from 'vitest';
import { parseScoutRun, SCOUT_RUN_VERSION, scoutRunName, scoutRunText, SCOUT_FAILURE_KINDS } from '../src/index.js';
import type { ScoutRunRecord } from '../src/index.js';

const RECORD: ScoutRunRecord = {
  v: 1,
  ticket: 'ST-LN-20',
  attempt: 2,
  kind: 'repair',
  asked: { model: 'haiku', effort: 'high' },
  pass: false,
  kinds: ['files-untracked', 'citation'],
  candidates: { listed: 3, confirmed: 1, rejected: 2 },
};

/** The record with `patch` applied at the top level, as text. */
const text = (patch: Record<string, unknown>): string => JSON.stringify({ ...RECORD, ...patch }) + '\n';

describe('the name and the canonical line (R7)', () => {
  it('risk:parsing a record is named by its attempt in three digits and the first 8 hex of the reply hash (9-ac-5, D-08)', () => {
    expect(scoutRunName(2, 'ab12cd34ef567890ab12cd34ef567890ab12cd34ef567890ab12cd34ef567890')).toBe('002-ab12cd34.json');
    expect(scoutRunName(12, '0123456789abcdef')).toBe('012-01234567.json');
    expect(SCOUT_RUN_VERSION).toBe(1);
  });

  it('risk:parsing the canonical text is one line with the keys in the fixed order, ending in a newline, and reads back equal (9-ac-5, D-08)', () => {
    const out = scoutRunText(RECORD);
    expect(out.endsWith('\n')).toBe(true);
    expect(out.trimEnd().includes('\n')).toBe(false);
    expect(Object.keys(JSON.parse(out) as object)).toEqual(['v', 'ticket', 'attempt', 'kind', 'asked', 'pass', 'kinds', 'candidates']);
    expect(Object.keys((JSON.parse(out) as { asked: object }).asked)).toEqual(['model', 'effort']);
    expect(parseScoutRun(out)).toEqual(RECORD);
  });

  it('risk:parsing a record of 500 failures writes each kind once, in the order first seen, and stays within the 2 KiB the reader accepts (9-ac-5, D-08, WR-03)', () => {
    const kinds = Array.from({ length: 500 }, (_, i) => (i % 2 === 0 ? 'files-untracked' : 'citation'));
    const out = scoutRunText({ ...RECORD, kinds });
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(2048);
    expect(parseScoutRun(out)?.kinds).toEqual(['files-untracked', 'citation']);
    const every = scoutRunText({ ...RECORD, kinds: [...SCOUT_FAILURE_KINDS, ...SCOUT_FAILURE_KINDS, ...SCOUT_FAILURE_KINDS] });
    expect(new TextEncoder().encode(every).length).toBeLessThanOrEqual(2048);
    expect(parseScoutRun(every)?.kinds).toEqual([...SCOUT_FAILURE_KINDS]);
  });

  it('risk:parsing a version 1 record that lists a kind more than once, written before this rule, still reads as it was written (9-ac-5, D-08, WR-03)', () => {
    expect(parseScoutRun(text({ kinds: ['citation', 'citation', 'files-untracked'] }))?.kinds).toEqual(['citation', 'citation', 'files-untracked']);
  });

  it('risk:parsing a record written with CRLF or no final newline still reads (9-ac-5, D-08)', () => {
    expect(parseScoutRun(JSON.stringify(RECORD) + '\r\n')).toEqual(RECORD);
    expect(parseScoutRun(JSON.stringify(RECORD))).toEqual(RECORD);
  });
});

describe('the bounded reader (T-09-08)', () => {
  it('risk:security text over 2048 bytes, an empty text, and more than one non-empty line are skipped (9-ac-5, D-08)', () => {
    expect(parseScoutRun(text({ extra: 'x'.repeat(2100) }))).toBeUndefined();
    // the bound is in bytes: 700 three-byte characters are 2100 bytes
    expect(parseScoutRun(text({ extra: '€'.repeat(700) }))).toBeUndefined();
    expect(parseScoutRun('')).toBeUndefined();
    expect(parseScoutRun('\n\n')).toBeUndefined();
    expect(parseScoutRun(text({}) + text({}))).toBeUndefined();
    expect(parseScoutRun(JSON.stringify(RECORD).replace(',', ',\n'))).toBeUndefined();
  });

  it('risk:security JSON that does not parse, is not an object, or has another version is skipped (9-ac-5, D-08)', () => {
    for (const bad of ['{', 'null', '[]', '1', '"v"', '{"v":1', text({ v: 2 }), text({ v: 0 }), text({ v: '1' }), text({ v: undefined })]) expect(parseScoutRun(bad), bad).toBeUndefined();
  });

  it('risk:security a missing or mistyped field is skipped, one case per field (9-ac-5, D-08)', () => {
    for (const k of ['ticket', 'attempt', 'kind', 'asked', 'pass', 'kinds', 'candidates']) {
      const without = { ...RECORD } as Record<string, unknown>;
      delete without[k];
      expect(parseScoutRun(JSON.stringify(without)), 'missing ' + k).toBeUndefined();
    }
    const bad: Record<string, unknown>[] = [
      { ticket: 5 },
      { attempt: '2' },
      { kind: 3 },
      { asked: 'haiku' },
      { asked: null },
      { asked: { model: 'haiku' } },
      { asked: { effort: 'low' } },
      { asked: { model: 1, effort: 'low' } },
      { pass: 'true' },
      { pass: 1 },
      { kinds: 'citation' },
      { kinds: [1] },
      { candidates: 3 },
      { candidates: { listed: 1, confirmed: 1 } },
      { candidates: { listed: '1', confirmed: 1, rejected: 0 } },
    ];
    for (const patch of bad) expect(parseScoutRun(text(patch)), JSON.stringify(patch)).toBeUndefined();
  });

  it('risk:security a ticket that is not a safe id, an attempt below 1 or not whole, and a kind outside the enum are skipped (9-ac-5, D-08)', () => {
    for (const ticket of ['', '../x', 'a/b', 'a\\b', '.hidden', '-x', 'a b', 'T-1\n', 'T\u001b[31m-1']) expect(parseScoutRun(text({ ticket })), ticket).toBeUndefined();
    for (const attempt of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(parseScoutRun(text({ attempt })), String(attempt)).toBeUndefined();
    for (const kind of ['', 'retry', 'First', 'ask', 'pass']) expect(parseScoutRun(text({ kind })), kind).toBeUndefined();
    for (const kind of ['first', 'repair', 'candidates']) expect(parseScoutRun(text({ kind }))?.kind).toBe(kind);
  });

  it('risk:security a failure kind outside SCOUT_FAILURE_KINDS is skipped and every listed kind reads (9-ac-5, D-08)', () => {
    expect(parseScoutRun(text({ kinds: ['files-untracked', 'made-up'] }))).toBeUndefined();
    expect(parseScoutRun(text({ kinds: ['\u001b[2J'] }))).toBeUndefined();
    expect(parseScoutRun(text({ kinds: [...SCOUT_FAILURE_KINDS] }))?.kinds).toEqual([...SCOUT_FAILURE_KINDS]);
    expect(parseScoutRun(text({ kinds: [] }))?.kinds).toEqual([]);
  });

  it('risk:security a model that fails the config schema pattern and an effort outside its enum are skipped (9-ac-5, D-08)', () => {
    for (const model of ['', 'gpt-4', 'Haiku', 'claude-', 'claude-Opus', 'haiku ', 'haiku\n', 'claude-x\u001b']) expect(parseScoutRun(text({ asked: { model, effort: 'low' } })), model).toBeUndefined();
    for (const effort of ['', 'LOW', 'ultra', 'low ', 'med']) expect(parseScoutRun(text({ asked: { model: 'haiku', effort } })), effort).toBeUndefined();
    for (const model of ['haiku', 'sonnet', 'opus', 'inherit', 'claude-opus-4-1']) expect(parseScoutRun(text({ asked: { model, effort: 'xhigh' } }))?.asked.model).toBe(model);
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) expect(parseScoutRun(text({ asked: { model: 'haiku', effort } }))?.asked.effort).toBe(effort);
  });

  it('risk:security a negative or fractional candidate count is skipped (9-ac-5, D-08)', () => {
    for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const k of ['listed', 'confirmed', 'rejected']) {
        expect(parseScoutRun(text({ candidates: { ...RECORD.candidates, [k]: bad } })), k + String(bad)).toBeUndefined();
      }
    }
  });

  it('risk:security any string holding a control character or ESC is skipped, an unknown key included (9-ac-5, D-08)', () => {
    expect(parseScoutRun(text({ extra: 'a\u001b[31mred' }))).toBeUndefined();
    expect(parseScoutRun(text({ extra: { nested: 'a\u0007b' } }))).toBeUndefined();
    expect(parseScoutRun(text({ extra: 'tab\there' }))).toBeUndefined();
    expect(parseScoutRun(text({ extra: 'del\u007fhere' }))).toBeUndefined();
  });

  it('risk:parsing an unknown key still parses and the extra key is dropped, so no string the CLI did not write is carried (9-ac-5, D-08)', () => {
    const read = parseScoutRun(text({ note: 'a later version field', asked: { model: 'haiku', effort: 'high', extra: 'x' } }));
    expect(read).toEqual({ ...RECORD, asked: { model: 'haiku', effort: 'high' } });
    expect(Object.keys(read as object)).toEqual(['v', 'ticket', 'attempt', 'kind', 'asked', 'pass', 'kinds', 'candidates']);
  });

  it('risk:security the result is a fresh object: changing it never reaches the parsed input twice (9-ac-5, D-08)', () => {
    const t = scoutRunText(RECORD);
    const a = parseScoutRun(t) as ScoutRunRecord;
    a.kinds.push('citation');
    a.asked.model = 'opus';
    expect(parseScoutRun(t)).toEqual(RECORD);
  });
});
