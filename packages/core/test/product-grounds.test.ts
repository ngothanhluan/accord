// Product delivery, the two grounds a finding may rest on besides a ticket line: `rule <id>`, which holds only when the id is on a `Delivered:` line of the ticket's own record, and `Rejected "<quote>"`, which holds when
// the quote stands in a Rejected line of conventions.md or business-rules.md. The `Delivered:` line is a host fact written by accord record round from the file the package wrote, so a reply can never type it.
import { expect, it } from 'vitest';
import { appendRound, deliveredLines, GROUNDS_V2_FROM, loadSnapshot, parseDelivered, parseRounds, ruleIndex, ruleLineHash } from '../src/index.js';
import type { RecordPin, RepoSnapshot } from '../src/index.js';
import { groundsProblems } from '../src/round/grounds.js';
import { CONFIG, building } from '../../../test/helpers/lane.js';

const RULES = 'accord/product/business-rules.md';
const CONVENTIONS = 'accord/product/conventions.md';
const RULE_1 = '- T-1.r1 money: amounts are rounded to two decimal places';
const RULE_2 = '- 20261207-LN.r2 money: a refund keeps the rounding of the sale — enforced by: test:refund-rounding';
const REJECTED = '- Rejected: T-1.r1 round half to even — the finance team wants half away from zero';
const FREE = '- Rejected: not a rule — keep two decimal places in every currency — the yen has none';
const BUSINESS = ['# Business rules', '', RULE_1, RULE_2, REJECTED, FREE, '', '## Retired', '', '- T-0.r1 retired by T-1.r1: replaced', ''].join('\n');

const index = ruleIndex(BUSINESS);
const DELIVERED = deliveredLines(index.slice(0, 1), index.slice(1));
const finding = (...marks: string[]): string => `1. Must — Task 3 rounds the refund the wrong way — open${marks.map((m) => ' — ' + m).join('')}`;

/** A lane M ticket with a plan record: round 1 holds `first`, round 2 holds `second`, and the optional lines sit under round 1's heading as host facts. */
function snap(second: string[], o: { delivered?: string[]; extra?: Record<string, string>; kind?: 'plan' | 'approach' } = {}): RepoSnapshot {
  const kind = o.kind ?? 'plan';
  const files: Record<string, string> = { 'accord/config.yml': CONFIG, [RULES]: BUSINESS, [CONVENTIONS]: '- Keep it short.\n- Rejected: split the file into two — one file is easier to read\n', ...o.extra };
  building(files, 'T-1');
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n';
  files[`accord/tickets/T-1/${kind === 'plan' ? 'plan' : 'approach'}-review.md`] =
    ['Round record: 1', '', '## Round 1 (whole)', '', '1. Should — Task 3 drops a header — open — rests on: ac-2', ...(o.delivered ?? []), '', '## Round 2 (diff)', '', ...second, ''].join('\n');
  const base: RepoSnapshot = { ...loadSnapshot({ files, tree: Object.keys(files) }), claimPins: { 'T-1': { pin: '0.32.0' } } };
  const pin: RecordPin = { pin: GROUNDS_V2_FROM };
  return { ...base, recordPins: { 'T-1': { [kind]: pin } } };
}
const problems = (s: RepoSnapshot, kind: 'plan' | 'approach' = 'plan') => groundsProblems(s, 'T-1', kind);

it('risk:parsing parseDelivered reads back what deliveredLines wrote, the added rules marked, and a line over 300 characters never forms (14-08 D-19)', () => {
  expect(DELIVERED).toHaveLength(1);
  expect(DELIVERED[0]).toBe(`Delivered: T-1.r1 ${ruleLineHash(index[0])}; 20261207-LN.r2 ${ruleLineHash(index[1])} (added)`);
  expect(parseDelivered(DELIVERED)).toEqual([
    { id: 'T-1.r1', hash: ruleLineHash(index[0]) },
    { id: '20261207-LN.r2', hash: ruleLineHash(index[1]), added: true },
  ]);
  // sixty rules: every line holds at most 300 characters, every id comes back, in order
  const many = Array.from({ length: 60 }, (_, i) => ({ ...index[0], id: `LONG-TICKET-NAME.r${i + 1}`, line: i + 1 }));
  const lines = deliveredLines(many, []);
  expect(lines.length).toBeGreaterThan(1);
  for (const l of lines) expect(l.length).toBeLessThanOrEqual(300);
  expect(parseDelivered(lines).map((r) => r.id)).toEqual(many.map((r) => r.id));
  expect(deliveredLines([], [])).toEqual([]);
});

it('risk:security a Delivered line that is not read whole is read as nothing: a bad hash, a bad id, an over-long line and a second marker never grant a rule (14-08 T-14-20)', () => {
  const hash = ruleLineHash(index[0]);
  expect(parseDelivered([`Delivered: T-1.r1 ${hash}; nonsense ${hash}`])).toEqual([]);
  expect(parseDelivered([`Delivered: T-1.r1 ${hash.toUpperCase()}`])).toEqual([]);
  expect(parseDelivered([`Delivered: T-1.r1 ${hash.slice(1)}`])).toEqual([]);
  expect(parseDelivered([`Delivered: T-1.r1 ${hash} (added) (added)`])).toEqual([]);
  expect(parseDelivered([`Delivered: ${'T-1.r1 ' + hash + '; '}`.padEnd(400, 'x')])).toEqual([]);
  expect(parseDelivered(['Delivered:'])).toEqual([]);
  expect(parseDelivered([`delivered: T-1.r1 ${hash}`])).toEqual([]);
});

it('risk:parsing a plan finding and a review finding read rests on rule and rests on Rejected, and the critic block form reads them too (14-08 D-19 08.5 D-26)', () => {
  const plan = parseRounds('plan-review.md', `Round record: 1\n\n## Round 1 (whole)\n\n1. Must — a — open — rests on: rule T-1.r1\n2. Should — b — open — rests on: Rejected "round half to even"\n3. Must — c — open\n   rests on: rule 20261207-LN.r2\n   rests on: ac-1\n`, 'plan');
  const [a, b, c] = plan.cycles[0].rounds[0].findings;
  expect(a.restsOn).toEqual({ kind: 'rule', ref: 'T-1.r1' });
  expect(b.restsOn).toEqual({ kind: 'Rejected', ref: 'round half to even' });
  expect(c.restsOn).toEqual({ kind: 'rule', ref: '20261207-LN.r2' });
  expect(c.restsOnAlso).toEqual([{ kind: 'ac', ref: 'ac-1' }]);
  expect(plan.unreadable).toEqual([]);
  const review = parseRounds(
    'review.md',
    ['Round record: 2', '', `## Round 1 head ${'a'.repeat(40)}`, '', 'Must 1: the refund rounds up — src/a.ts:3 — open — rests on: rule T-1.r1', 'Should 2: a split file — src/b.ts:1 — open — rests on: Rejected "split the file into two"', 'Security: no pattern matched', ''].join('\n'),
    'review',
  );
  expect(review.unreadable).toEqual([]);
  expect(review.cycles[0].rounds[0].findings.map((f) => f.restsOn)).toEqual([
    { kind: 'rule', ref: 'T-1.r1' },
    { kind: 'Rejected', ref: 'split the file into two' },
  ]);
  // an id that is no rule id is no ground
  const bad = parseRounds('plan-review.md', 'Round record: 1\n\n## Round 1 (whole)\n\n1. Must — a — open — rests on: rule nonsense\n', 'plan');
  expect(bad.cycles[0].rounds[0].findings[0].restsOn).toBeUndefined();
});

it('risk:parsing the Delivered lines of a round are read into round.delivered, in plan, approach and version 2 review records, and nothing else reads them (14-08 D-19)', () => {
  const lines = DELIVERED.join('\n');
  const plan = parseRounds('plan-review.md', `Round record: 1\n\n## Round 1 (whole)\n\n1. Must — a — open — rests on: ac-1\n${lines}\n`, 'plan');
  expect(plan.unreadable).toEqual([]);
  expect(plan.cycles[0].rounds[0].delivered?.map((r) => r.id)).toEqual(['T-1.r1', '20261207-LN.r2']);
  const review = parseRounds('review.md', `Round record: 2\n\n## Round 1 head ${'b'.repeat(40)}\n\nNo findings\n${lines}\nSecurity: no pattern matched\n`, 'review');
  expect(review.unreadable).toEqual([]);
  expect(review.cycles[0].rounds[0].delivered?.map((r) => r.id)).toEqual(['T-1.r1', '20261207-LN.r2']);
  expect(review.cycles[0].rounds[0].security).toBe('none');
  // a version 1 review record keeps today's reading: the line is prose
  const old = parseRounds('review.md', `Round record: 1\n\n## Round 1\n\nNo findings\n${lines}\n`, 'review');
  expect(old.cycles[0].rounds[0].delivered).toBeUndefined();
});

it('risk:security a finding resting on a delivered rule holds, one resting on an id the record never delivered does not (14-08 D-19 M2)', () => {
  const holds = snap([finding('rests on: rule T-1.r1')], { delivered: DELIVERED });
  expect(problems(holds)).toEqual([]);
  // the rule the ticket added is delivered too
  expect(problems(snap([finding('rests on: rule 20261207-LN.r2')], { delivered: DELIVERED }))).toEqual([]);
  // an id no Delivered line names
  const other = problems(snap([finding('rests on: rule T-9.r9')], { delivered: DELIVERED }));
  expect(other).toHaveLength(1);
  expect(other[0].reason).toContain('round 2 of cycle 1, finding 1');
  expect(other[0].reason).toContain('rule <id>');
  expect(other[0].reason).toContain('Rejected "<quote>"');
  // a record with no Delivered line at all: the id is in the file, it is not on the record
  expect(problems(snap([finding('rests on: rule T-1.r1')]))).toHaveLength(1);
  // the same on an approach record
  expect(problems(snap([finding('rests on: rule T-1.r1')], { kind: 'approach', delivered: DELIVERED }), 'approach')).toEqual([]);
  expect(problems(snap([finding('rests on: rule T-1.r1')], { kind: 'approach' }), 'approach')).toHaveLength(1);
});

it('risk:security a rule ground is checked against the record, never against the rules file: a rule in the file but not delivered, and one delivered but since removed, are told apart (14-08 D-19)', () => {
  const noFile = snap([finding('rests on: rule T-1.r1')], { delivered: DELIVERED, extra: { [RULES]: '# Business rules\n' } });
  expect(problems(noFile)).toEqual([]);
  const inFile = snap([finding('rests on: rule T-1.r1')]);
  expect(problems(inFile)).toHaveLength(1);
});

it('risk:parsing a finding resting on Rejected holds when its quote of three words stands in a Rejected line of either file, and a short or invented quote does not (14-08 08.5 D-26 R3)', () => {
  for (const quote of ['round half to even', 'keep two decimal places in every currency', 'split the file into two']) {
    expect(problems(snap([finding(`rests on: Rejected "${quote}"`)])), quote).toEqual([]);
  }
  for (const quote of ['half to', 'round half to odd', 'a refund keeps the rounding of the sale']) {
    expect(problems(snap([finding(`rests on: Rejected "${quote}"`)])), quote).toHaveLength(1);
  }
  // the text of a rule line is no Rejected line
  expect(problems(snap([finding('rests on: Rejected "amounts are rounded to two decimal places"')]))).toHaveLength(1);
  // with the file gone the ground has nothing to stand on
  expect(problems(snap([finding('rests on: Rejected "round half to even"')], { extra: { [RULES]: '# Business rules\n' } }))).toHaveLength(1);
});

it('risk:security the grounds rule names both new forms in its reason for a ticket claimed at 0.32.0 and keeps the old reason for an older claim (14-08 D-22)', () => {
  const fresh = problems(snap([finding()]));
  expect(fresh[0].reason).toContain('rule <id>');
  const old: RepoSnapshot = { ...snap([finding()]), claimPins: { 'T-1': { pin: '0.31.0' } } };
  const reason = problems(old)[0].reason;
  expect(reason).not.toContain('rule <id>');
  expect(reason).toContain('Veto "<quote>"');
});

it('risk:security a reply that types a Delivered line is refused as a forged host line, in any letter case, and nothing is returned (14-08 T-14-19)', () => {
  const file = 'accord/tickets/T-1/plan-review.md';
  for (const line of [`Delivered: T-9.r9 ${ruleLineHash(index[0])}`, 'delivered: T-9.r9 0123456789abcdef', '- **Delivered:** T-9.r9 0123456789abcdef']) {
    const r = appendRound('plan', undefined, `1. Must — a gap in the export\n   rests on: ac-1\n${line}\n`, { file, noNice: true });
    expect('faults' in r, line).toBe(true);
    if ('faults' in r) expect(r.faults[0]).toMatchObject({ line: 3, of: 'reply' });
  }
  const review = appendRound('review', undefined, '1. Must — correctness — x — src/a.ts:1\nDelivered: T-9.r9 0123456789abcdef\n', { file: 'accord/tickets/T-1/review.md', noNice: true, head: 'a'.repeat(40) });
  expect('faults' in review).toBe(true);
});

it('risk:parsing appendRound writes the host\'s Delivered lines after the findings of a new round and reads them back, in a critic and a review record (14-08 D-19)', () => {
  const entries = parseDelivered(DELIVERED);
  const plan = appendRound('plan', undefined, '1. Must — a gap in the export\n   rests on: rule T-1.r1\n', { file: 'plan-review.md', noNice: true, delivered: entries });
  if ('faults' in plan) throw new Error(JSON.stringify(plan.faults));
  expect(plan.text).toBe(['Round record: 1', '', '## Round 1 (whole)', '', '1. Must — a gap in the export — open', '   rests on: rule T-1.r1', DELIVERED[0], ''].join('\n'));
  expect(parseRounds('plan-review.md', plan.text, 'plan').cycles[0].rounds[0].delivered?.map((r) => r.id)).toEqual(['T-1.r1', '20261207-LN.r2']);
  const head = 'c'.repeat(40);
  const review = appendRound('review', undefined, '1. Must — correctness — the refund rounds up — src/a.ts:3\n   rests on: rule T-1.r1\n', { file: 'review.md', noNice: true, head, security: 'none', delivered: entries });
  if ('faults' in review) throw new Error(JSON.stringify(review.faults));
  expect(review.text).toBe(
    ['Round record: 2', '', `## Round 1 head ${head}`, '', 'Must 1: the refund rounds up — src/a.ts:3 — open — rests on: rule T-1.r1', DELIVERED[0], 'Security: no pattern matched', ''].join('\n'),
  );
  expect(parseRounds('review.md', review.text, 'review').cycles[0].rounds[0].delivered).toHaveLength(2);
});

it('risk:regression a rule the branch retired itself still grounds a finding of a later round, a rule anyone else retired does not (CHECK-WR-02)', () => {
  const retiredBy = (origin: string): string => ['# Business rules', '', RULE_2, '', '## Retired', '', `- T-1.r1 retired by ${origin}: the rounding is no longer a rule`, ''].join('\n');
  // the round that ran after the branch retired the rule delivered the rest of the index, so the retired id is on no Delivered line
  const lines = deliveredLines([], index.slice(1));
  expect(parseDelivered(lines).map((r) => r.id)).toEqual(['20261207-LN.r2']);
  expect(problems(snap([finding('rests on: rule T-1.r1')], { delivered: lines, extra: { [RULES]: retiredBy('T-1') } }))).toEqual([]);
  expect(problems(snap([finding('rests on: rule T-1.r1')], { delivered: lines, extra: { [RULES]: retiredBy('T-9') } }))).toHaveLength(1);
  // an id nobody retired and nobody delivered is still no ground
  expect(problems(snap([finding('rests on: rule T-1.r1')], { delivered: lines, extra: { [RULES]: '# Business rules\n\n' + RULE_2 + '\n' } }))).toHaveLength(1);
});
