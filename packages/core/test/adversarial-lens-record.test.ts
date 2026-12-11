// GitHub #520: a Must or Should of the built-in `adversarial` lens, in a round whose package printed it, is the owner's to answer one by one. `accord round` stops with one `ask: <r>.<n> lens adversarial` line per
// unanswered finding, and `accord gate done` refuses it whatever the cycle's verdict, until it is fixed, dropped by the judge, or accepted with a line under `## Owner decisions` of the ledger. A deferral, `does not hold`
// and `verdict: accepted-by-owner` answer nothing; a risk finding is never an ask finding; a ticket claimed before the cut-off has no adversarial lens.
import { expect, it } from 'vitest';
import { ADVERSARIAL_LENS_FROM, adversarialAsks, gateDone, lensAsks, nextRound, roundText } from '../src/index.js';
import type { LensFacts, RepoSnapshot, RoundAnswer } from '../src/index.js';
import { claimedUnder, facts, H, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';
import type { RoundSpec } from '../../../test/helpers/review-v2.js';

const ran = 'Lens: adversarial ran';
/** The final review prints the lens (round 3 here), the two rounds before it print none. */
const PRINTED = [[], [], ['adversarial']];
const FIXED = 'fixed in abc1234 — checked: src/a.ts:3 — addressed: src/a.ts:3';

/** An adversarial finding line: a Must with a place, a judge verdict and the lens mark. `state` is the state segment, `marks` are added before the lens mark. */
const finding = (n: number, state = 'open', ...marks: string[]): string =>
  `Must ${n} [patch]: one bad item stops the whole batch — src/a.ts:3 — ${state} — rests on: ac-1 — judge: holds — kind: quality:poison-item${marks.map((m) => ' — ' + m).join('')} — lens: adversarial`;

const rounds = (...last: string[]): RoundSpec[][] => [[{ lines: ['No findings'] }, { lines: ['No findings'] }, { lines: [...last, ran], mark: 'final' }]];

function build(o: { last: string[]; tail?: string; ledger?: string; pin?: string; printed?: string[][] }): RepoSnapshot {
  const cycles = rounds(...o.last);
  const snap = scopeSnapshot({ review: v2Review(cycles, o.tail), facts: facts(Array.from({ length: 3 }, () => [])), ...(o.ledger === undefined ? {} : { ledger: o.ledger }) });
  const claimed = claimedUnder(snap, o.pin ?? ADVERSARIAL_LENS_FROM);
  const fact: LensFacts = { rounds: Array.from({ length: 3 }, (_, j) => ({ head: H(j + 1), lenses: (o.printed ?? PRINTED)[j] ?? [] })), modes: { adversarial: 'ask' } };
  return { ...claimed, lensFacts: { 'T-1': fact } } as RepoSnapshot;
}

const answerOf = (snap: RepoSnapshot): RoundAnswer => nextRound(snap, 'T-1', 'review');
const doneRounds = (snap: RepoSnapshot) => gateDone(snap, 'T-1').findings.filter((f) => f.rule === 'gate.review-rounds');
const adversarialDone = (snap: RepoSnapshot) => doneRounds(snap).filter((f) => f.reason.includes('lens adversarial asks the owner'));
const converged = '\nverdict: converged\n';
const accepted = '\nverdict: accepted-by-owner "ship it, the owner read the finding"\n';
const OWNER = (words = 'ship it, the owner read it'): string => `\n## Owner decisions\n- accepts review 3.1: "${words}" — the batch still stops at the first bad item\n`;

it('risk:security an open adversarial finding stops accord round for the owner and Done refuses it with the exact ledger line (17-ac-2, D-03)', () => {
  const snap = build({ last: [finding(1)] });
  expect(adversarialAsks(snap, 'T-1', 0)).toHaveLength(1);
  const answer = answerOf(snap);
  expect(answer.kind).toBe('stop');
  expect(answer.ask).toEqual(['3.1 lens adversarial']);
  const reasons = answer.reasons.join('\n');
  expect(reasons).toContain("lens adversarial's, which asks the owner");
  expect(reasons).toContain('fixed in <sha>');
  expect(reasons).toContain('- accepts review 3.1: "<the owner\'s words>"');
  expect(reasons).toContain('do not answer it');
  const text = roundText(answer);
  expect(text).toContain('ask: 3.1 lens adversarial: the owner decides: fix, or accept with a line under ## Owner decisions in the ledger');
  expect(text).not.toContain('defer with a ## Deferred line');

  const done = adversarialDone(build({ last: [finding(1)], tail: converged }));
  expect(done).toHaveLength(1);
  expect(done[0].reason).toContain('round 3 of cycle 1, finding 1');
  expect(done[0].reason).toContain('- accepts review 3.1: "<the owner\'s words>" — <what stays open>');
  expect(done[0].reason).toContain('accord/tickets/T-1/ledger.md');
  expect(done[0].reason).toContain('a deferral and verdict: accepted-by-owner do not answer it');
});

it('risk:security accepted-by-owner, a deferral with its Deferred line, an accepted risk and an ambiguous criterion answer nothing for this lens (17-ac-2, D-03)', () => {
  // the cycle's quoted verdict lifts a team ask finding, never an adversarial one
  expect(adversarialDone(build({ last: [finding(1)], tail: accepted }))).toHaveLength(1);
  // deferred with its ## Deferred line
  const deferred = build({ last: [finding(1, 'deferred')], ledger: '\n## Deferred\n- review 3.1: one bad item stops the batch — failing case: none yet\n', tail: converged });
  expect(adversarialAsks(deferred, 'T-1', 0)).toHaveLength(1);
  expect(adversarialDone(deferred)).toHaveLength(1);
  // the other answers a review record reads (an accepted risk, an ambiguous criterion) are no fix, no judge and no owner decision
  for (const state of ['accepted risk: the caller trims the batch first', 'ambiguous ac-1: built "one item"']) {
    const snap = build({ last: [finding(1, state)], tail: converged });
    expect(adversarialAsks(snap, 'T-1', 0), state).toHaveLength(1);
  }
  // the owner's accept for another finding, another round or another kind answers nothing here
  for (const line of ['- accepts review 3.2: "x"', '- accepts review 2.1: "x"', '- accepts approach 3.1: "x"', '- accepts review 3.1 cycle 2: "x"']) {
    expect(adversarialAsks(build({ last: [finding(1)], ledger: `\n## Owner decisions\n${line}\n`, tail: converged }), 'T-1', 0), line).toHaveLength(1);
  }
  // a Ruling is no accept
  expect(adversarialAsks(build({ last: [finding(1)], ledger: '\n## Rulings\nRuling: accepts review 3.1 — "ship it" — none\n', tail: converged }), 'T-1', 0)).toHaveLength(1);
});

it('risk:security the owner accept line under ## Owner decisions answers exactly its finding, and Done passes after verdict: converged (17-ac-2, D-03)', () => {
  const snap = build({ last: [finding(1)], ledger: OWNER(), tail: converged });
  expect(adversarialAsks(snap, 'T-1', 0)).toEqual([]);
  expect(adversarialDone(snap)).toEqual([]);
  expect(doneRounds(snap)).toEqual([]);
  expect(gateDone(snap, 'T-1').findings.filter((f) => f.rule === 'gate.review-unconverged')).toEqual([]);
  // before the verdict the stop names no ask for it
  const open = build({ last: [finding(1)], ledger: OWNER() });
  const answer = answerOf(open);
  expect(answer).not.toHaveProperty('ask');
  expect(answer.kind).not.toBe('stop');
  // two findings, one accepted: the other is still asked, by its number
  const two = build({ last: [finding(1), finding(2)], ledger: OWNER(), tail: converged });
  expect(adversarialAsks(two, 'T-1', 0).map((x) => x.f.n)).toEqual([2]);
  expect(adversarialDone(two)).toHaveLength(1);
  expect(adversarialDone(two)[0].reason).toContain('finding 2');
  expect(adversarialDone(two)[0].reason).toContain('- accepts review 3.2:');
});

it('risk:regression a fix answers an adversarial finding, and so does the judge dropping it (17-ac-2, D-03)', () => {
  const fixed = build({ last: [finding(1, FIXED)], tail: converged });
  expect(adversarialAsks(fixed, 'T-1', 0)).toEqual([]);
  expect(adversarialDone(fixed)).toEqual([]);
  const here = { 'src/a.ts:9': true };
  const dropped = { ...build({ last: [finding(1, 'dropped by judge: src/a.ts:9 "no reach from code"')], tail: converged }), places: { 'T-1': here } } as RepoSnapshot;
  expect(adversarialAsks(dropped, 'T-1', 0)).toEqual([]);
});

it('risk:security a finding marked risk: security or risk: data-loss is no ask finding: it blocks under every answer (17-ac-2, D-03)', () => {
  for (const kind of ['security', 'data-loss'] as const) {
    const snap = build({ last: [finding(1, 'open', `risk: ${kind}`)], ledger: OWNER(), tail: converged });
    expect(adversarialAsks(snap, 'T-1', 0), kind).toEqual([]);
    expect(lensAsks(snap, 'T-1', 0), kind).toEqual([]);
    // it reads as the same finding with no lens mark does: a fix round is sent for it, the owner is never asked, and Done says what it says without the lens
    const marked = (tail?: string) => build({ last: [finding(1, 'open', `risk: ${kind}`)], ...(tail === undefined ? {} : { tail }) });
    const plain = (tail?: string) => build({ last: [finding(1, 'open', `risk: ${kind}`).replace(' — lens: adversarial', '')], ...(tail === undefined ? {} : { tail }) });
    const answer = answerOf(marked());
    expect(answer, kind).not.toHaveProperty('ask');
    expect(roundText(answer), kind).not.toMatch(/^ask:/m);
    expect(answer.kind, kind).toBe(answerOf(plain()).kind);
    for (const tail of [undefined, converged, accepted]) {
      expect(adversarialDone(marked(tail)), kind).toEqual([]);
      expect(doneRounds(marked(tail)).map((f) => f.reason.replace(/^line \d+: /, '')), kind).toEqual(doneRounds(plain(tail)).map((f) => f.reason.replace(/^line \d+: /, '')));
    }
  }
});

it('risk:regression a ticket claimed before the cut-off has no adversarial lens, and a mark on a round that printed none is no ask (17-ac-2)', () => {
  // its rounds print no adversarial lens, so the mark is not honoured and the finding blocks as a built-in finding
  const before = build({ last: [finding(1)], pin: '0.33.1', printed: [[], [], []] });
  expect(adversarialAsks(before, 'T-1', 0)).toEqual([]);
  expect(answerOf(before)).not.toHaveProperty('ask');
  // a round whose package printed no lens: same
  const unprinted = build({ last: [finding(1)], printed: [[], [], []] });
  expect(adversarialAsks(unprinted, 'T-1', 0)).toEqual([]);
  expect(answerOf(unprinted)).not.toHaveProperty('ask');
});

it('risk:regression the adversarial finding is no team ask: lensAsks keeps team lenses only (17-ac-2)', () => {
  const snap = build({ last: [finding(1)], tail: converged });
  expect(lensAsks(snap, 'T-1', 0)).toEqual([]);
  expect(adversarialAsks(snap, 'T-1', 0)).toHaveLength(1);
});

/** Two cycles: cycle 1 as `build` makes it (the final review at round 3 prints the lens) and ends converged, `## Return from verify` opens cycle 2, whose one fix-and-re-check round prints no lens. */
function buildTwoCycles(o: { last: string[]; ledger?: string; tail?: string; cycle2?: string[] }): RepoSnapshot {
  const cycles: RoundSpec[][] = [rounds(...o.last)[0], [{ lines: o.cycle2 ?? ['No findings'] }]];
  const snap = scopeSnapshot({ review: v2Review(cycles, o.tail), facts: facts(Array.from({ length: 4 }, () => [])), ...(o.ledger === undefined ? {} : { ledger: o.ledger }) });
  const fact: LensFacts = { rounds: Array.from({ length: 4 }, (_, j) => ({ head: H(j + 1), lenses: j === 2 ? ['adversarial'] : [] })), modes: { adversarial: 'ask' } };
  return { ...claimedUnder(snap, ADVERSARIAL_LENS_FROM), lensFacts: { 'T-1': fact } } as RepoSnapshot;
}

it('risk:fail-open an adversarial finding of an earlier cycle stays an ask at Done and at accord round until answered (17-ac-2, D-03)', () => {
  const snap = buildTwoCycles({ last: [finding(1)], tail: converged });
  expect(adversarialAsks(snap, 'T-1', 0)).toHaveLength(1);
  // Done: the last cycle printed no adversarial finding, and finding 3.1 of cycle 1 is still refused with its cycle in the line
  const done = adversarialDone(snap);
  expect(done).toHaveLength(1);
  expect(done[0].reason).toContain('round 3 of cycle 1, finding 1');
  expect(done[0].reason).toContain('- accepts review 3.1: "<the owner\'s words>" — <what stays open>');
  // accord round: cycle 2 has a round and no finding, yet the owner is asked about cycle 1's finding
  const answer = answerOf(buildTwoCycles({ last: [finding(1)] }));
  expect(answer.kind).toBe('stop');
  expect(answer.ask).toEqual(['3.1 lens adversarial']);
  expect(answer.reasons.join('\n')).toContain('- accepts review 3.1: "<the owner\'s words>"');
  // the accept line for cycle 1 (no `cycle` suffix) answers it at both
  const answered = buildTwoCycles({ last: [finding(1)], ledger: OWNER(), tail: converged });
  expect(adversarialAsks(answered, 'T-1', 0)).toEqual([]);
  expect(adversarialDone(answered)).toEqual([]);
  expect(answerOf(buildTwoCycles({ last: [finding(1)], ledger: OWNER() }))).not.toHaveProperty('ask');
  // an accept naming cycle 2 answers nothing for cycle 1's finding
  expect(adversarialDone(buildTwoCycles({ last: [finding(1)], ledger: '\n## Owner decisions\n- accepts review 3.1 cycle 2: "x"\n', tail: converged }))).toHaveLength(1);
});

it('risk:regression a malformed accept line under ## Owner decisions is named in the refusal it failed to answer, and a well-formed one adds no such note', () => {
  const bad = adversarialDone(build({ last: [finding(1)], ledger: '\n## Owner decisions\n- accepts review 3.1: yes, ship it\n', tail: converged }));
  expect(bad).toHaveLength(1);
  expect(bad[0].reason).toMatch(/accord\/tickets\/T-1\/ledger\.md:\d+ under ## Owner decisions is not read: "- accepts review 3\.1: yes, ship it"/);
  // two unanswered findings and one unread line: the note appears once, in the first refusal, and in the accord round stop
  const two = build({ last: [finding(1), finding(2)], ledger: '\n## Owner decisions\n- accepts review 3.1: yes, ship it\n', tail: converged });
  expect(adversarialDone(two)).toHaveLength(2);
  expect(adversarialDone(two).filter((f) => f.reason.includes('is not read'))).toHaveLength(1);
  expect(adversarialDone(two)[0].reason).toContain('is not read');
  const stop = answerOf(build({ last: [finding(1), finding(2)], ledger: '\n## Owner decisions\n- accepts review 3.1: yes, ship it\n' }));
  expect(stop.kind).toBe('stop');
  expect(stop.reasons.filter((x) => x.includes('is not read'))).toHaveLength(1);
  expect(stop.reasons.join('\n')).toMatch(/ledger\.md:\d+ under ## Owner decisions is not read: "- accepts review 3\.1: yes, ship it"/);
  expect(answerOf(build({ last: [finding(1)] })).reasons.join('\n')).not.toContain('is not read');
  // no unread line, no note
  expect(adversarialDone(build({ last: [finding(1)], tail: converged }))[0].reason).not.toContain('is not read');
  // an unread line beside a good accept for this finding changes nothing: the finding is answered
  expect(adversarialDone(build({ last: [finding(1)], ledger: OWNER() + '- accepts review 3.9: no quotes\n', tail: converged }))).toEqual([]);
});
