// GitHub #521 (last item), backstop: `accord approve` asks the owner's accept of each approach finding the critic left open, but a ticket approved under an older pin and claimed at or after APPROACH_ACCEPT_FROM never met that
// question, so the plan and done gates ask it too (gate.approach-accept-missing), from the same function `accord approve` reads. The tests state behaviour only.
import { expect, it } from 'vitest';
import { APPROACH_ACCEPT_FROM, STAGE_OF, approachUnaccepted, gateDone, gatePlan, loadSnapshot, ownerDecisionLine } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { DONE_RULES, DONE_S_RULES, PLAN_RULES } from '../src/gate/rules.js';
import { CONFIG, P, done, laneTicket } from '../../../test/helpers/lane.js';
import { claimedUnder, v2Review } from '../../../test/helpers/review-v2.js';

const RULE = 'gate.approach-accept-missing';
const APPROACH = 'Round record: 2\n\n## Round 1 (whole)\n\n2. Should — the retry can double-send — open\n\n';
const ACCEPT = '## Owner decisions\n- accepts approach 1.2: "yes, the receiver de-duplicates"\n';

/** A lane M ticket claimed under `pin` whose approach record leaves a Should 1.2 open, with `ledger` after its tasks. */
function build(o: { pin?: string; ledger?: string; lane?: 'M' | 'S' }): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  if (o.lane === 'S') files[P('T-1')] = laneTicket('T-1', { lane: 'S' });
  else done(files, 'T-1');
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n\n' + (o.ledger ?? '');
  files['accord/tickets/T-1/approach-review.md'] = APPROACH;
  files['accord/tickets/T-1/review.md'] = v2Review([[{ lines: ['No findings'] }]]);
  return claimedUnder(loadSnapshot({ files, tree: Object.keys(files) }), o.pin ?? APPROACH_ACCEPT_FROM);
}
const found = (snap: RepoSnapshot) => gateDone(snap, 'T-1').findings.filter((f) => f.rule === RULE);

it('risk:fail-open an approach finding the critic left open with no owner accept is refused at done for a ticket claimed at 0.34.0, though approve ran under an older pin and asked nothing', () => {
  const snap = build({});
  expect(approachUnaccepted(snap, 'T-1').map((u) => u.id)).toEqual(['1.2']);
  const refused = found(snap);
  expect(refused).toHaveLength(1);
  expect(refused[0]).toMatchObject({ level: 'error', file: 'accord/tickets/T-1/approach-review.md' });
  expect(refused[0].reason).toContain('approach finding 1.2');
  expect(refused[0].reason).toContain('the retry can double-send');
  expect(refused[0].reason).toContain(ownerDecisionLine({ kind: 'approach', round: 1, n: 2, cycle: 1 }));
  expect(refused[0].reason).toContain('accord/tickets/T-1/ledger.md');
  expect(gatePlan(snap, 'T-1').findings.filter((f) => f.rule === RULE)).toHaveLength(1);
});

it('risk:regression the owner accept in the ledger, a claim before APPROACH_ACCEPT_FROM and a lane S ticket are asked for nothing', () => {
  expect(found(build({ ledger: ACCEPT }))).toEqual([]);
  expect(found(build({ pin: '0.33.1' }))).toEqual([]);
  expect(found(build({ lane: 'S' }))).toEqual([]);
  expect(gatePlan(build({ ledger: ACCEPT }), 'T-1').findings.filter((f) => f.rule === RULE)).toEqual([]);
});

it('risk:regression the rule is the approach stage\'s, in the lane M, L and P plan and done tables only', () => {
  expect(STAGE_OF[RULE]).toBe('approach');
  expect(DONE_RULES.find((r) => r.id === RULE)).toMatchObject({ level: 'error', profiles: ['build', 'maintain'] });
  expect(PLAN_RULES.map((r) => r.id)).toContain(RULE);
  expect(DONE_S_RULES.map((r) => r.id)).not.toContain(RULE);
});

it('risk:fail-open a ticket whose accept is first asked at done, with the plan stage off and round 1 long past, can be walked to Done: writing the accept leaves no refusal that only round 1 could answer', () => {
  const off = CONFIG + 'strictness:\n  stages:\n    M:\n      plan: off\n';
  const files: Record<string, string> = { 'accord/config.yml': off };
  done(files, 'T-1');
  const ledger = (text: string): void => {
    files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n\n' + text;
  };
  files['accord/tickets/T-1/approach-review.md'] = APPROACH;
  files['accord/tickets/T-1/review.md'] = v2Review([[{ lines: ['No findings'] }]]);
  const walk = (text: string, roundOne: string[] | undefined): RepoSnapshot => {
    ledger(text);
    const snap = claimedUnder(loadSnapshot({ files, tree: Object.keys(files) }), APPROACH_ACCEPT_FROM);
    return roundOne === undefined ? snap : { ...snap, roundOneAccepts: { 'T-1': roundOne } };
  };
  const refusals = (snap: RepoSnapshot) => gateDone(snap, 'T-1').findings.filter((f) => f.rule === RULE || f.rule === 'gate.approach-risk-unanswered');
  // 1. done asks the accept the plan gate never did; the reply names the line to write
  const asked = refusals(walk('', []));
  expect(asked.map((f) => f.rule)).toEqual([RULE]);
  // 2. the owner's accept is written, after round 1: nothing is left to refuse
  expect(refusals(walk(ACCEPT, []))).toEqual([]);
});
