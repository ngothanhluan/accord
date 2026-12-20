// A slice check never refuses with a remedy that cannot run. A fact git could not give (which earlier slices a slice changed the files of, or which round is round 1 of the slice in work) makes the check ask for the
// newest round: the slice-integration lens with every earlier slice counted as touched, and the Safe alone line. The command a reason prints is the one `accord review-package` runs. The tests state behaviour only.
import { expect, it } from 'vitest';
import { SLICE_CHECKS_FROM, loadSnapshot, nextRound } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { safeAloneProblems, sliceIntegrationProblems } from '../src/round/slice-checks.js';
import { PLAN, CONFIG, done } from '../../../test/helpers/lane.js';
import { claimedUnder, v2Review } from '../../../test/helpers/review-v2.js';

const FILE = 'accord/tickets/T-1/review.md';
const YES = 'Safe alone: yes — slice 2 adds the escaping behind the writer slice 1 shipped';
const RAN = 'Lens: slice-integration ran';
const WEDGE = 'fix that and ask again';
const slice = (n: number, tasks: string): string => `\n## Slice ${n}: Part ${n}\ntasks: ${tasks}\ncovers: @ac-1\nPart ${n} of the work.\n`;
const SLICED = PLAN + slice(1, '1') + slice(2, '2');

type Touched = NonNullable<RepoSnapshot['sliceTouched']>[string];
type Rounds = NonNullable<RepoSnapshot['sliceRounds']>[string];

/** A lane M ticket with a version 2 review record of three rounds (rounds 1 and 2 are slice 1's, round 3 is the newest); the facts are the host's. */
function build(o: { touched?: Touched; rounds?: Rounds; newest?: string[] }): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  done(files, 'T-1');
  files['accord/tickets/T-1/plan.md'] = SLICED;
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n';
  files[FILE] = v2Review([[{ lines: [] }, { lines: [] }, { lines: o.newest ?? ['No findings'] }]]);
  const snap = loadSnapshot({ files, tree: Object.keys(files) });
  return { ...claimedUnder(snap, SLICE_CHECKS_FROM), sliceRounds: { 'T-1': o.rounds ?? { before: 2 } }, ...(o.touched === undefined ? {} : { sliceTouched: { 'T-1': o.touched } }) };
}
const refused = (snap: RepoSnapshot): string => {
  const a = nextRound(snap, 'T-1', 'review');
  return a.kind === 'refused' ? a.reasons.join('\n') : '';
};

it('risk:regression a touched fact that is an error asks for the slice-integration lens on the newest round with the command that runs, and never says to fix it and ask again (M14)', () => {
  const snap = build({ touched: { error: 'git cannot say where slice 2 starts' }, newest: ['No findings', YES] });
  const found = sliceIntegrationProblems(snap, 'T-1');
  expect(found).toHaveLength(1);
  expect(found[0].reason).toContain('accord review-package T-1 --lens slice-integration --round 3');
  expect(found[0].reason).toContain('every earlier slice counts');
  expect(found[0].reason).not.toContain(WEDGE);
  expect(refused(snap)).toContain('--lens slice-integration --round 3');
  expect(refused(snap)).not.toContain(WEDGE);
  // the line in the newest round is the answer
  expect(sliceIntegrationProblems(build({ touched: { error: 'x' }, newest: ['No findings', YES, RAN] }), 'T-1')).toEqual([]);
});

it('risk:regression a sliceRounds fact that is an error takes the newest round as round 1 of the slice in work: both checks ask there, with no wedge text', () => {
  const touched: Touched = { n: 2, touched: [{ slice: 1, files: ['src/a.ts'], merged: false }] };
  const snap = build({ rounds: { error: 'git cannot say where slice 2 starts' }, touched, newest: ['No findings'] });
  const lens = sliceIntegrationProblems(snap, 'T-1');
  expect(lens).toHaveLength(1);
  expect(lens[0].reason).toContain('round 3 of cycle 1');
  expect(lens[0].reason).toContain('accord review-package T-1 --lens slice-integration --round 3');
  expect(lens[0].reason).not.toContain(WEDGE);
  const safe = safeAloneProblems(snap, 'T-1');
  expect(safe).toHaveLength(1);
  expect(safe[0].reason).toContain('round 3 of cycle 1');
  expect(safe[0].reason).toContain('Safe alone: yes — <reason>');
  expect(safe[0].reason).not.toContain(WEDGE);
  // answered: nothing is left to refuse
  const answered = build({ rounds: { error: 'x' }, touched, newest: ['No findings', YES, RAN] });
  expect(sliceIntegrationProblems(answered, 'T-1')).toEqual([]);
  expect(safeAloneProblems(answered, 'T-1')).toEqual([]);
});

it('risk:regression an error fact asks nothing of a slice whose first round is not recorded yet: the package of that round prints the lens', () => {
  expect(sliceIntegrationProblems(build({ touched: { error: 'x' }, rounds: { before: 3 } }), 'T-1')).toEqual([]);
});
