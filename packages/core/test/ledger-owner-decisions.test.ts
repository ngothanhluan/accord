// Phase 17 plan 02 (17-ac-2, 17-ac-6; D-03, D-13, D-14): the owner's per-finding accepts live in the ledger's `## Owner decisions` section, read by one parser; an accept is never a builder Ruling.
import { describe, expect, it } from 'vitest';
import { ownerDecisionFor, ownerDecisionLine } from '../src/index.js';
import { parseLedger } from '../src/load/work.js';
import { scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

/** A snapshot of ticket T-1 whose ledger holds `ledger` after the `## Rulings` lines scopeSnapshot writes first (three lines, so the first line of `ledger` is file line 4). */
const withLedger = (ledger: string) => scopeSnapshot({ review: v2Review([[{ lines: ['No findings'] }]]), ledger });

describe('ownerDecisionFor', () => {
  it('risk:regression finds the line written for its finding through the loader, and nothing for another finding (17-ac-2)', () => {
    const snap = withLedger('## Owner decisions\n- accepts review 3.2: "ship it; the header is not reachable" — the oversize path stays unguarded\n');
    // scopeSnapshot's own three lines come first: the heading is line 4, the accept line is line 5
    expect(ownerDecisionFor(snap, 'T-1', { kind: 'review', round: 3, n: 2, cycle: 1 })).toEqual({
      kind: 'review',
      round: 3,
      n: 2,
      cycle: 1,
      words: 'ship it; the header is not reachable',
      open: 'the oversize path stays unguarded',
      line: 5,
    });
    expect(ownerDecisionFor(snap, 'T-1', { kind: 'review', round: 3, n: 3, cycle: 1 })).toBeUndefined();
    expect(ownerDecisionFor(snap, 'T-1', { kind: 'approach', round: 3, n: 2, cycle: 1 })).toBeUndefined();
    expect(ownerDecisionFor(snap, 'T-1', { kind: 'review', round: 3, n: 2, cycle: 2 })).toBeUndefined();
    expect(ownerDecisionFor(snap, 'T-2', { kind: 'review', round: 3, n: 2, cycle: 1 })).toBeUndefined();
  });
});

const ledger = (...lines: string[]): string => ['## Owner decisions', ...lines, ''].join('\n');
const read = (text: string) => parseLedger('accord/tickets/T-1/ledger.md', text);

describe('the Owner decisions grammar', () => {
  it('risk:parsing reads a cycle, a list marker and an absent open part; a line that fits no part of the grammar is kept as unread with its file line (17-ac-2)', () => {
    const l = read(
      ledger(
        '- accepts approach 1.1 cycle 2: "yes, the retry can double-send"',
        '* accepts review 4.1: "ok"',
        '- accepts review 0.1: "x"',
        '- accepts review 3.2: ok',
        '- accepts plan 1.1: "x"',
        '- Ruling: accepts review 3.2: "x"',
        '- accepts review 5.1: "  "',
        '- accepts review 5.2: "x" and then some',
        '',
        'free text under the heading',
      ),
    );
    expect(l.ownerDecisions).toEqual([
      { kind: 'approach', round: 1, n: 1, cycle: 2, words: 'yes, the retry can double-send', line: 2 },
      { kind: 'review', round: 4, n: 1, cycle: 1, words: 'ok', line: 3 },
    ]);
    expect(l.ownerDecisionsUnread).toEqual([
      { line: 4, text: '- accepts review 0.1: "x"' },
      { line: 5, text: '- accepts review 3.2: ok' },
      { line: 6, text: '- accepts plan 1.1: "x"' },
      { line: 7, text: '- Ruling: accepts review 3.2: "x"' },
      { line: 8, text: '- accepts review 5.1: "  "' },
      { line: 9, text: '- accepts review 5.2: "x" and then some' },
      { line: 11, text: 'free text under the heading' },
    ]);
  });

  it('risk:parsing a line in a fence or an HTML comment is not read at all, and a second section is not read (as ## Deferred)', () => {
    const text = [
      '## Owner decisions',
      '<!-- - accepts review 1.1: "in a comment" -->',
      '<!--',
      '- accepts review 1.2: "in a long comment"',
      '-->',
      '```',
      '- accepts review 1.3: "in a fence"',
      'not an accept either',
      '```',
      '- accepts review 1.4: "kept"',
      '',
      '## Other',
      '- accepts review 1.5: "not in the section"',
      '',
      '## Owner decisions',
      '- accepts review 1.6: "second section"',
      '- not an accept',
      '',
    ].join('\n');
    const l = read(text);
    expect(l.ownerDecisions?.map((d) => `${d.round}.${d.n}`)).toEqual(['1.4']);
    expect(l.ownerDecisionsUnread).toBeUndefined();
  });

  it('risk:parsing keeps the section out of the result when it holds nothing, and a quote in the open part', () => {
    expect('ownerDecisions' in read('## Rulings\n- Ruling: x\n')).toBe(false);
    expect('ownerDecisionsUnread' in read('## Owner decisions\n<!-- none yet -->\n\n')).toBe(false);
    expect(read(ledger('- accepts review 2.1: "ship it" — the "oversize" path stays open')).ownerDecisions).toEqual([
      { kind: 'review', round: 2, n: 1, cycle: 1, words: 'ship it', open: 'the "oversize" path stays open', line: 2 },
    ]);
  });

  it('risk:regression an accept is never a Ruling and a Ruling under the section is never an accept (D-03)', () => {
    const l = read(['## Rulings', '- Ruling: x — y — z', '', '## Owner decisions', '- accepts review 3.2: "ship it" — one thing stays open', ''].join('\n'));
    expect(l.rulings).toEqual(['Ruling: x — y — z']);
    expect(l.ownerDecisions).toEqual([{ kind: 'review', round: 3, n: 2, cycle: 1, words: 'ship it', open: 'one thing stays open', line: 5 }]);
    expect(l.ownerDecisionsUnread).toBeUndefined();
    // a Ruling line inside the section is still collected by the Ruling reader, as in any section, and is listed as unread here
    const m = read(ledger('- Ruling: accepts review 3.2: "x"'));
    expect(m.rulings).toEqual(['Ruling: accepts review 3.2: "x"']);
    expect(m.ownerDecisions).toBeUndefined();
    expect(m.ownerDecisionsUnread).toEqual([{ line: 2, text: '- Ruling: accepts review 3.2: "x"' }]);
  });

  it('risk:parsing T-17-04: a long line that does not match is read in linear time and cut at 160 characters', () => {
    const long = 'x'.repeat(200000);
    const started = Date.now();
    const l = read(ledger(`- accepts review 1.1: "${long}`, `- accepts review 1.2: "${long}" — ${' '.repeat(50000)}`, `- accepts review 1.3: "a"${' '.repeat(50000)}x`, `- accepts review 1.4: "ok"${' '.repeat(50000)}`));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(l.ownerDecisions?.map((d) => `${d.round}.${d.n}`)).toEqual(['1.4']);
    expect(l.ownerDecisionsUnread?.map((u) => u.line)).toEqual([2, 3, 4]);
    expect(l.ownerDecisionsUnread?.every((u) => u.text.length <= 160)).toBe(true);
  });
});

describe('ownerDecisionLine', () => {
  const SHAPE = /^- accepts (review|approach) 3\.2( cycle 2)?: "<the owner's words>" — <what stays open>$/;

  it('risk:regression prints the line a refusal asks the session to write: the cycle only for cycle 2 and later (17-ac-2)', () => {
    expect(ownerDecisionLine({ kind: 'review', round: 3, n: 2, cycle: 1 })).toBe('- accepts review 3.2: "<the owner\'s words>" — <what stays open>');
    expect(ownerDecisionLine({ kind: 'approach', round: 3, n: 2, cycle: 1 })).toBe('- accepts approach 3.2: "<the owner\'s words>" — <what stays open>');
    expect(ownerDecisionLine({ kind: 'review', round: 3, n: 2, cycle: 2 })).toBe('- accepts review 3.2 cycle 2: "<the owner\'s words>" — <what stays open>');
    expect(ownerDecisionLine({ kind: 'approach', round: 3, n: 2, cycle: 12 })).toContain('3.2 cycle 12:');
    for (const kind of ['review', 'approach'] as const) for (const cycle of [1, 2]) expect(ownerDecisionLine({ kind, round: 3, n: 2, cycle })).toMatch(SHAPE);
  });

  it('risk:parsing never carries a Ruling prefix, and parses back once the two placeholders are text (D-03, D-14)', () => {
    for (const kind of ['review', 'approach'] as const) {
      for (const cycle of [1, 2]) {
        const printed = ownerDecisionLine({ kind, round: 3, n: 2, cycle });
        expect(printed).not.toMatch(/ruling/i);
        const written = printed.replace("<the owner's words>", 'fine as it is').replace('<what stays open>', 'nothing');
        expect(read(ledger(written)).ownerDecisions).toEqual([{ kind, round: 3, n: 2, cycle, words: 'fine as it is', open: 'nothing', line: 2 }]);
        expect(ownerDecisionFor(withLedger(ledger(written)), 'T-1', { kind, round: 3, n: 2, cycle })?.words).toBe('fine as it is');
      }
    }
  });
});

describe('the printed accept line is not an accept', () => {
  it("risk:fail-open the line ownerDecisionLine prints, pasted unchanged or with one placeholder left, is unread and answers no finding, for review and approach alike", () => {
    const printed = (kind: 'review' | 'approach') => ownerDecisionLine({ kind, round: 1, n: 2, cycle: 1 });
    const l = read(
      ledger(
        printed('approach'),
        printed('review'),
        "- accepts approach 2.1: \"<the owner's words>\" — the retry stays open",
        '- accepts review 2.2: "yes, the header is unreachable" — <what stays open>',
        '- accepts review 2.3: "  <  >  "',
        '- accepts approach 3.1: "yes, de-duplicated by the receiver" — nothing',
      ),
    );
    expect(l.ownerDecisions).toEqual([{ kind: 'approach', round: 3, n: 1, cycle: 1, words: 'yes, de-duplicated by the receiver', open: 'nothing', line: 7 }]);
    expect((l.ownerDecisionsUnread ?? []).map((u) => u.line)).toEqual([2, 3, 4, 5, 6]);
  });
});
