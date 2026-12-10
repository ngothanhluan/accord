// GitHub #523 (item 3), the record half: round 1 of the slice in work records `Lens: slice-integration ran` when the host's sliceTouched fact says the slice changed a file an earlier slice delivered. `accord round`
// refuses it while the line is missing; a fact that cannot be read is one problem (fail closed); an untouched slice, an absent fact and a ticket claimed before SLICE_CHECKS_FROM are asked nothing. The tests state behaviour only.
import { expect, it } from 'vitest';
import { SLICE_CHECKS_FROM, loadSnapshot, nextRound, parseRounds } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { sliceIntegrationProblems, sliceIntegrationUnreviewed } from '../src/round/slice-checks.js';
import { sliceIntegrationProblems as fromIndex } from '../src/index.js';
import { PLAN, CONFIG, done } from '../../../test/helpers/lane.js';
import { claimedUnder, v2Review } from '../../../test/helpers/review-v2.js';

const FILE = 'accord/tickets/T-1/review.md';
const YES = 'Safe alone: yes — slice 2 adds the escaping behind the writer slice 1 shipped';
const RAN = 'Lens: slice-integration ran';
const slice = (n: number, tasks: string): string => `\n## Slice ${n}: Part ${n}\ntasks: ${tasks}\ncovers: @ac-1\nPart ${n} of the work.\n`;
const SLICED = PLAN + slice(1, '1') + slice(2, '2');

type Touched = NonNullable<RepoSnapshot['sliceTouched']>[string];
const TOUCHED: Touched = { n: 2, touched: [{ slice: 1, files: ['src/a.ts'], merged: false }] };

interface Opts {
  plan?: string;
  pin?: string;
  touched?: Touched | null; // the host's sliceTouched fact: null leaves it out
  rounds?: { before: number } | { error: string }; // the host's sliceRounds fact
  slice2?: string[]; // the lines of round 3 (round 1 of slice 2)
}
/** A lane M ticket with a version 2 review record: rounds 1 and 2 are slice 1's, round 3 is round 1 of slice 2 (the host's fact `before: 2`). */
function build(o: Opts = {}): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  done(files, 'T-1');
  files['accord/tickets/T-1/plan.md'] = o.plan ?? SLICED;
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n';
  files[FILE] = v2Review([[{ lines: [] }, { lines: [] }, { lines: o.slice2 ?? ['No findings', YES] }]]);
  const snap = loadSnapshot({ files, tree: Object.keys(files) });
  const touched = o.touched === undefined ? TOUCHED : o.touched;
  return { ...claimedUnder(snap, o.pin ?? SLICE_CHECKS_FROM), sliceRounds: { 'T-1': o.rounds ?? { before: 2 } }, ...(touched === null ? {} : { sliceTouched: { 'T-1': touched } }) };
}
const refused = (snap: RepoSnapshot): string => {
  const a = nextRound(snap, 'T-1', 'review');
  return a.kind === 'refused' ? a.reasons.join('\n') : '';
};

it('risk:regression round 1 of slice 2 that changed slice 1\'s file, with no Lens: slice-integration ran line, is refused by accord round with the command that writes the package', () => {
  expect(SLICE_CHECKS_FROM).toBe('0.34.0');
  const snap = build();
  const found = sliceIntegrationProblems(snap, 'T-1');
  expect(found).toHaveLength(1);
  expect(found[0].reason).toContain('round 3 of cycle 1');
  expect(found[0].reason).toContain('slice 1');
  expect(found[0].reason).toContain('accord review-package T-1 --lens slice-integration --round 3 --out lens-slice-integration-3.md');
  expect(refused(snap)).toContain('Lens: slice-integration ran');
  expect(fromIndex(snap, 'T-1')).toEqual(found);
});

it('risk:regression the Lens: slice-integration ran line in that round is not refused for it, and a line in another round does not count', () => {
  const snap = build({ slice2: ['No findings', YES, RAN] });
  expect(sliceIntegrationProblems(snap, 'T-1')).toEqual([]);
  expect(refused(snap)).not.toContain('slice-integration');
  // the line sits on round 1 of the record, which belongs to slice 1: round 3 still lacks it
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  done(files, 'T-1');
  files['accord/tickets/T-1/plan.md'] = SLICED;
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n';
  files[FILE] = v2Review([[{ lines: ['No findings', RAN] }, { lines: [] }, { lines: ['No findings', YES] }]]);
  const elsewhere = { ...claimedUnder(loadSnapshot({ files, tree: Object.keys(files) }), SLICE_CHECKS_FROM), sliceRounds: { 'T-1': { before: 2 } }, sliceTouched: { 'T-1': TOUCHED } };
  expect(sliceIntegrationProblems(elsewhere, 'T-1')).toHaveLength(1);
});

it('risk:data-loss a sliceTouched fact with an error, and a sliceRounds fact with one, are each one problem naming the git error, never a silent pass', () => {
  const touched = sliceIntegrationProblems(build({ touched: { error: 'git has no branch for slice 1 (t/T-1)' } }), 'T-1');
  expect(touched).toHaveLength(1);
  expect(touched[0].reason).toContain('git has no branch for slice 1 (t/T-1)');
  expect(touched[0].reason).toContain('slice-integration');
  const rounds = sliceIntegrationProblems(build({ rounds: { error: 'git cannot say where slice 2 starts' } }), 'T-1');
  expect(rounds).toHaveLength(1);
  expect(rounds[0].reason).toContain('git cannot say where slice 2 starts');
});

it('risk:compat a slice that changed no earlier slice file, an absent fact, a one-slice plan and a ticket claimed before SLICE_CHECKS_FROM are asked for nothing', () => {
  expect(sliceIntegrationProblems(build({ touched: { n: 2, touched: [] } }), 'T-1')).toEqual([]);
  expect(sliceIntegrationProblems(build({ touched: null }), 'T-1')).toEqual([]);
  expect(sliceIntegrationProblems(build({ plan: PLAN + slice(1, '1, 2') }), 'T-1')).toEqual([]);
  expect(sliceIntegrationProblems(build({ pin: '0.33.1' }), 'T-1')).toEqual([]);
  expect(refused(build({ pin: '0.33.1' }))).not.toContain('slice-integration');
});

it('risk:regression the round that is round 1 of the slice is the one the host fact places: with before 0 round 1 of the record is it', () => {
  const first = sliceIntegrationProblems(build({ rounds: { before: 0 }, slice2: ['No findings', YES, RAN] }), 'T-1');
  expect(first).toHaveLength(1);
  expect(first[0].reason).toContain('round 1 of cycle 1');
});

it('risk:regression the gate check maps each problem to review.md at its line', () => {
  const snap = build();
  const findings = sliceIntegrationUnreviewed(snap, 'T-1');
  expect(findings).toHaveLength(1);
  expect(findings[0].file).toBe(FILE);
  expect(findings[0].line).toBe(sliceIntegrationProblems(snap, 'T-1')[0].line);
});

it('risk:regression the reader puts a Lens: slice-integration ran line in the round lenses', () => {
  const text = ['Round record: 2', '', `## Round 1 head ${'a'.repeat(40)}`, '', 'No findings', RAN, ''].join('\n');
  expect(parseRounds(FILE, text, 'review').cycles[0].rounds[0].lenses).toEqual(['slice-integration']);
});
