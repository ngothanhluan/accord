// Phase 17 plan 02 (17-ac-2, 17-ac-6; D-03, D-13, D-14): the owner's per-finding accepts live in the ledger's `## Owner decisions` section, read by one parser; an accept is never a builder Ruling.
import { describe, expect, it } from 'vitest';
import { ownerDecisionFor } from '../src/index.js';
import { scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

/** A snapshot of ticket T-1 whose ledger holds `ledger` after the `## Rulings` lines scopeSnapshot writes first (three lines, so the first line of `ledger` is file line 4). */
const withLedger = (ledger: string) => scopeSnapshot({ review: v2Review([[{ lines: ['No findings'] }]]), ledger });

describe('ownerDecisionFor', () => {
  it('finds the line written for its finding through the loader, and nothing for another finding (17-ac-2)', () => {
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
