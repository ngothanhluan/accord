// The two cut-off constants of the multi-repository tickets and slices work: each is exported from the core index, both hold one release, and a ticket claimed before that release keeps the reading it was claimed under.
// No reader of either lands with the constants, so adding them changes no behaviour by itself. The tests state behaviour only.
import { expect, it } from 'vitest';
import { claimPinBefore, REPO_SLICE_BASELINE_FROM, REPO_TIPS_FROM } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';

/** A snapshot whose only fact is the claim pin of ticket T-1. */
const claimedAt = (pin: string): RepoSnapshot => ({ tickets: {}, claimPins: { 'T-1': { pin } } }) as unknown as RepoSnapshot;

it('risk:regression REPO_TIPS_FROM and REPO_SLICE_BASELINE_FROM are exported and equal 0.37.0', () => {
  expect(REPO_TIPS_FROM).toBe('0.37.0');
  expect(REPO_SLICE_BASELINE_FROM).toBe('0.37.0');
});

it('risk:regression a ticket claimed at 0.36.1 is before both cut-offs and one claimed at 0.37.0 is not', () => {
  for (const from of [REPO_TIPS_FROM, REPO_SLICE_BASELINE_FROM]) {
    expect(claimPinBefore(claimedAt('0.36.1'), 'T-1', from), from).toBe(true);
    expect(claimPinBefore(claimedAt('0.37.0'), 'T-1', from), from).toBe(false);
  }
});
