// Generated histories of branches, merges, squash merges, reverts, repeated claims and tickets with no claim, seeds 101 to 200. They stand in a file of
// their own so that two workers run the two halves at once.
import { it } from 'vitest';
import { runHistories } from './helpers/research-histories.js';

it('risk:data-loss generated histories 101 to 200: the batch equals the per-ticket read, both follow the rule, and every difference from the old reader is of an accepted class', () => {
  runHistories(101, 200);
}, 900_000);
