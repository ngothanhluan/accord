// GitHub #521 (last item, part 2): a reviewer answers each approach risk the owner accepted with one line, `Approach risk <r>.<n>[ cycle <k>]: holds|does not hold — <path>:<line>`. `appendRound` copies exactly that
// grammar into a version 2 review round, and `parseRounds` reads it back; any other line that starts `Approach risk` is kept as unread. The tests state behaviour only.
import { expect, it } from 'vitest';
import { APPROACH_ACCEPT_FROM, STAGE_OF, appendRound, approachRiskPlace, approachRiskProblems, gateDone, loadSnapshot, parseRounds, placeKeyAt } from '../src/index.js';
import type { AppendOptions, RepoSnapshot } from '../src/index.js';
import { DONE_RULES, DONE_S_RULES } from '../src/gate/rules.js';
import { CONFIG, P, done, laneTicket } from '../../../test/helpers/lane.js';
import { H, claimedUnder, v2Review } from '../../../test/helpers/review-v2.js';

const FILE = 'accord/tickets/T-1/review.md';
const HEAD = 'a'.repeat(40);
const OPTS: AppendOptions = { file: FILE, noNice: true, head: HEAD };
const ok = (r: ReturnType<typeof appendRound>) => {
  if ('faults' in r) throw new Error('refused: ' + r.faults.map((f) => `${f.of} ${f.line}: ${f.reason}`).join(' | '));
  return r;
};
const HOLDS = 'Approach risk 1.2: holds — src/send.ts:41';
const NOT_HOLDS = 'Approach risk 2.1 cycle 2: does not hold — src/recv.ts:9';
const round = (...lines: string[]): string => ['Round record: 2', '', `## Round 1 head ${HEAD}`, '', ...lines, ''].join('\n');
const read = (text: string) => parseRounds(FILE, text, 'review').cycles[0].rounds[0];

it('risk:parsing the two answer lines of a reply are copied verbatim into the round, and the record reads both back with their place and line', () => {
  const r = ok(appendRound('review', undefined, ['The accepted risks, answered.', HOLDS, `- ${NOT_HOLDS}`, 'No findings'].join('\n'), OPTS));
  expect(r.text).toContain(`\n${HOLDS}\n`);
  expect(r.text).toContain(`\n${NOT_HOLDS}\n`);
  const lines = r.text.split('\n');
  expect(read(r.text).approachRisks).toEqual([
    { line: lines.indexOf(HOLDS) + 1, round: 1, n: 2, cycle: 1, holds: true, place: 'src/send.ts:41' },
    { line: lines.indexOf(NOT_HOLDS) + 1, round: 2, n: 1, cycle: 2, holds: false, place: 'src/recv.ts:9' },
  ]);
  expect(read(r.text).approachRiskUnread).toBeUndefined();
});

it('risk:fail-open an answer with no place, an answer that is neither holds nor does not hold, and a round or number of 0 are kept as unread by the record, and a review reply holding one is refused at its line, naming the two answer forms, writing nothing', () => {
  const bad = ['Approach risk 1.2: holds', 'Approach risk 1.2: maybe — a.ts:1', 'Approach risk 0.2: holds — a.ts:1', 'Approach risk 1.2: holds — a.ts:0'];
  const text = round(...bad);
  expect(read(text).approachRisks).toBeUndefined();
  expect(read(text).approachRiskUnread?.map((u) => u.text)).toEqual(bad);
  expect(read(text).approachRiskUnread?.map((u) => u.line)).toEqual([5, 6, 7, 8]);
  const reply = ['The accepted risks, answered.', ...bad, '- Approach risk 1.2: does not hold — a.ts:5-3', 'No findings'];
  const refused = appendRound('review', undefined, reply.join('\n'), OPTS);
  if (!('faults' in refused)) throw new Error('written, not refused:\n' + refused.text);
  expect(refused.faults.map((f) => f.line)).toEqual([2, 3, 4, 5, 6]);
  for (const f of refused.faults) {
    expect(f.of).toBe('reply');
    expect(f.reason).toContain('Approach risk <r>.<n>: holds — <path>:<line>');
    expect(f.reason).toContain('Approach risk <r>.<n>: does not hold — <path>:<line>');
  }
  expect(refused.faults[1].reason).toContain('Approach risk 1.2: maybe — a.ts:1');
  // a plan or approach reply keeps such a line as prose, as before
  const critic = ok(appendRound('approach', undefined, ['Approach risk 1.2: maybe — a.ts:1', '1. Should — the impact list misses the export caller'].join('\n'), { file: 'accord/tickets/T-1/approach-review.md', noNice: true }));
  expect(critic.proseSkipped).toBe(1);
  expect(critic.text).not.toContain('Approach risk');
});

it('risk:fail-open an Approach risk answer inside ordinary Markdown (a number, bold, a quote, backticks) is refused at its line with the forms accord reads, never dropped as prose', () => {
  const decorated = [
    '1. Approach risk 1.2: holds — src/a.ts:3',
    '**Approach risk 1.2: does not hold — src/a.ts:3**',
    '> Approach risk 1.2: does not hold — src/a.ts:3',
    '`Approach risk 1.2: does not hold — src/a.ts:3`',
    '2) **Approach risk 1.2: holds — src/a.ts:3**',
  ];
  const refused = appendRound('review', undefined, ['The accepted risks, answered.', ...decorated, 'No findings'].join('\n'), OPTS);
  if (!('faults' in refused)) throw new Error('written, not refused:\n' + refused.text);
  expect(refused.faults.map((f) => f.line)).toEqual([2, 3, 4, 5, 6]);
  for (const f of refused.faults) {
    expect(f.reason).toContain('Approach risk <r>.<n>: holds — <path>:<line>');
    // the range and the cycle forms the reader accepts are named too
    expect(f.reason).toContain('<path>:<line>-<line>');
    expect(f.reason).toContain(' cycle <k>');
  }
});

it('risk:parsing an answer citing a line range is copied verbatim and read back with its place as written; a range whose end is below its start or that holds a line 0 is kept as unread', () => {
  const RANGE = 'Approach risk 1.2: holds — src/send.ts:41-44';
  const r = ok(appendRound('review', undefined, [RANGE, 'No findings'].join('\n'), OPTS));
  expect(r.text).toContain(`\n${RANGE}\n`);
  expect(read(r.text).approachRisks).toEqual([{ line: r.text.split('\n').indexOf(RANGE) + 1, round: 1, n: 2, cycle: 1, holds: true, place: 'src/send.ts:41-44' }]);
  expect(approachRiskPlace('src/send.ts:41-44')).toEqual({ file: 'src/send.ts', line: 44 });
  expect(approachRiskPlace('src/send.ts:41')).toEqual({ file: 'src/send.ts', line: 41 });
  expect(approachRiskPlace('src/send.ts:7-7')).toEqual({ file: 'src/send.ts', line: 7 });
  for (const place of ['a.ts:5-3', 'a.ts:0-3', 'a.ts:3-0', 'a.ts:0', 'a.ts']) expect(approachRiskPlace(place), place).toBeUndefined();
  const odd = ['Approach risk 1.2: holds — a.ts:5-3', 'Approach risk 1.2: holds — a.ts:0-3', 'Approach risk 1.2: holds — a.ts:3-0'];
  expect(read(round(...odd)).approachRisks).toBeUndefined();
  expect(read(round(...odd)).approachRiskUnread?.map((u) => u.text)).toEqual(odd);
});

it('risk:parsing the line is read the way the Security line is: after one list marker, in any letter case', () => {
  const text = round('- approach risk 1.2: HOLDS — a.ts:1', 'APPROACH RISK 3.1: does not hold — b.ts:2');
  expect(read(text).approachRisks).toEqual([
    { line: 5, round: 1, n: 2, cycle: 1, holds: true, place: 'a.ts:1' },
    { line: 6, round: 3, n: 1, cycle: 1, holds: false, place: 'b.ts:2' },
  ]);
});

it('risk:parsing an unread line is cut at 160 characters', () => {
  const long = 'Approach risk 1.2: holds because ' + 'x'.repeat(300);
  const unread = read(round(long)).approachRiskUnread;
  expect(unread).toHaveLength(1);
  expect(unread?.[0].text).toHaveLength(160);
});

it('risk:parsing only a version 2 review record reads the line; in a plan or approach record it stays prose', () => {
  const v1 = ['Round record: 1', '', '## Round 1 (whole)', '', HOLDS, ''].join('\n');
  for (const kind of ['plan', 'approach'] as const) {
    const rec = parseRounds('accord/tickets/T-1/approach-review.md', v1, kind).cycles[0].rounds[0];
    expect(rec.approachRisks).toBeUndefined();
    expect(rec.approachRiskUnread).toBeUndefined();
  }
  const old = parseRounds(FILE, ['Round record: 1', '', '## Round 1 (whole)', '', HOLDS, ''].join('\n'), 'review').cycles[0].rounds[0];
  expect(old.approachRisks).toBeUndefined();
});

it('risk:parsing a reply that forges a verdict beside its answers is still refused, and an answer line adds no finding', () => {
  const refused = appendRound('review', undefined, [HOLDS, 'verdict: converged'].join('\n'), OPTS);
  expect('faults' in refused).toBe(true);
  const r = ok(appendRound('review', undefined, [HOLDS, 'No findings'].join('\n'), OPTS));
  expect(read(r.text).findings).toEqual([]);
});

// The rule that reads the answers: `accord round` and `accord gate done` refuse round 1 while a listed risk has no answer.
const RULE = 'gate.approach-risk-unanswered';
const APPROACH = 'Round record: 2\n\n## Round 1 (whole)\n\n2. Should — the retry can double-send — open\n\n';
const ACCEPT = '## Owner decisions\n- accepts approach 1.2: "yes, the receiver de-duplicates"\n';
const HOLDS_AT = 'Approach risk 1.2: holds — src/x.ts:3';
const NOT_HOLDS_AT = 'Approach risk 1.2: does not hold — src/x.ts:3';
const MUST = 'Must 1 [patch]: the retry double-sends approach 1.2 — src/x.ts:3 — open — rests on: ac-1';

/** A lane M ticket claimed under `pin` whose approach record holds an open Should 1.2 and whose ledger accepts it, with a review record of one round of `lines`. */
function build(o: { lines: string[]; later?: string[]; pin?: string; lane?: 'M' | 'S'; approach?: string; ledger?: string; config?: string }): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': o.config ?? CONFIG };
  if (o.lane === 'S') files[P('T-1')] = laneTicket('T-1', { lane: 'S' });
  else done(files, 'T-1');
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n\n' + (o.ledger ?? ACCEPT);
  files['accord/tickets/T-1/approach-review.md'] = o.approach ?? APPROACH;
  files['accord/tickets/T-1/review.md'] = v2Review([[{ lines: o.lines }, ...(o.later === undefined ? [] : [{ lines: o.later }])]]);
  const snap = loadSnapshot({ files, tree: Object.keys(files) });
  return claimedUnder(snap, o.pin ?? APPROACH_ACCEPT_FROM);
}
const problems = (snap: RepoSnapshot) => approachRiskProblems(snap, 'T-1');
const finding = (snap: RepoSnapshot) => gateDone(snap, 'T-1').findings.filter((f) => f.rule === RULE);

it('risk:regression a round 1 with no answer for the listed risk is a problem at the round heading, and the done gate carries it as gate.approach-risk-unanswered', () => {
  const snap = build({ lines: ['No findings'] });
  const found = problems(snap);
  expect(found).toHaveLength(1);
  expect(found[0].line).toBe(3);
  expect(found[0].reason).toContain('round 1 of cycle 1: its package listed approach risk 1.2, and no reviewer answered it');
  expect(found[0].reason).toContain('Approach risk 1.2: holds — <path>:<line>');
  expect(found[0].reason).toContain('Approach risk 1.2: does not hold — <path>:<line>');
  const gate = finding(snap);
  expect(gate).toHaveLength(1);
  expect(gate[0]).toMatchObject({ level: 'error', line: 3, file: 'accord/tickets/T-1/review.md' });
  expect(gate[0].reason).toBe(found[0].reason);
});

it('risk:regression "does not hold" with a place closes the risk; "holds" needs a Must or Should of the round that names approach 1.2, and the Nice or a finding that names another risk does not do', () => {
  expect(problems(build({ lines: ['No findings', NOT_HOLDS_AT] }))).toEqual([]);
  expect(finding(build({ lines: ['No findings', NOT_HOLDS_AT] }))).toEqual([]);

  expect(problems(build({ lines: [MUST, HOLDS_AT] }))).toEqual([]);
  expect(problems(build({ lines: [HOLDS_AT, MUST.replace('Must 1', 'Should 1')] }))).toEqual([]);

  const bare = problems(build({ lines: ['No findings', HOLDS_AT] }));
  expect(bare).toHaveLength(1);
  expect(bare[0].line).toBe(6);
  expect(bare[0].reason).toContain('answered Approach risk 1.2: holds, and the round holds no Must or Should naming approach 1.2');
  expect(finding(build({ lines: ['No findings', HOLDS_AT] }))).toHaveLength(1);

  expect(problems(build({ lines: [MUST.replace('Must 1', 'Nice 1'), HOLDS_AT] }))).toHaveLength(1);
  expect(problems(build({ lines: [MUST.replace('approach 1.2', 'approach 1.23'), HOLDS_AT] }))).toHaveLength(1);
  expect(problems(build({ lines: [MUST.replace('approach 1.2', 'approach 3.2'), HOLDS_AT] }))).toHaveLength(1);
});

it('risk:regression two answers for one risk that differ read as holds', () => {
  const both = problems(build({ lines: ['No findings', NOT_HOLDS_AT, HOLDS_AT] }));
  expect(both).toHaveLength(1);
  expect(both[0].reason).toContain('holds, and the round holds no Must or Should');
  expect(problems(build({ lines: [MUST, NOT_HOLDS_AT, HOLDS_AT] }))).toEqual([]);
});

it('risk:regression an answer to a risk the package did not list, and an unreadable Approach risk line, are record problems naming their line', () => {
  const unlisted = problems(build({ lines: ['No findings', NOT_HOLDS_AT, 'Approach risk 3.1: does not hold — a.ts:1'] }));
  expect(unlisted).toHaveLength(1);
  expect(unlisted[0].line).toBe(7);
  expect(unlisted[0].reason).toContain('Approach risk 3.1');
  expect(unlisted[0].reason).toContain('did not list');

  const unread = problems(build({ lines: ['No findings', NOT_HOLDS_AT, 'Approach risk 1.2: maybe — a.ts:1'] }));
  expect(unread).toHaveLength(1);
  expect(unread[0].line).toBe(7);
  expect(unread[0].reason).toContain('"Approach risk 1.2: maybe — a.ts:1" is not read');
});

it('risk:regression a ticket claimed before APPROACH_ACCEPT_FROM, one with no accepted risk, a lane S ticket and a review stage that is off are asked for nothing', () => {
  expect(APPROACH_ACCEPT_FROM).toBe('0.34.0');
  expect(problems(build({ lines: ['No findings'], pin: '0.33.1' }))).toEqual([]);
  expect(finding(build({ lines: ['No findings'], pin: '0.33.1' }))).toEqual([]);
  expect(problems(build({ lines: ['No findings'], ledger: '' }))).toEqual([]);
  expect(problems(build({ lines: ['No findings'], lane: 'S' }))).toEqual([]);
  const off = build({ lines: ['No findings'], config: CONFIG + 'strictness:\n  stages:\n    M:\n      review: off\n' });
  expect(problems(off)).toEqual([]);
  expect(finding(off)).toEqual([]);
});

it('risk:regression the rule is the review stage\'s, in the lane M, L and P Done table only', () => {
  expect(STAGE_OF[RULE]).toBe('review');
  expect(DONE_RULES.map((r) => r.id)).toContain(RULE);
  expect(DONE_S_RULES.map((r) => r.id)).not.toContain(RULE);
  expect(DONE_RULES.find((r) => r.id === RULE)).toMatchObject({ level: 'error', profiles: ['build', 'maintain'] });
});

it('risk:regression only round 1 answers: an answer written in a later round does not stand for round 1, and a later round is asked for no answer of its own', () => {
  const snap = build({ lines: ['No findings'], later: [NOT_HOLDS_AT] });
  const found = problems(snap);
  expect(found).toHaveLength(1);
  expect(found[0].line).toBe(3);
  expect(found[0].reason).toContain('no reviewer answered it');
  expect(problems(build({ lines: ['No findings', NOT_HOLDS_AT], later: ['No findings'] }))).toEqual([]);
});

it('risk:fail-open an answer whose place the host found missing from the tree is a problem naming the place, and a place it found, or no fact at all, is not', () => {
  const snap = build({ lines: ['No findings', NOT_HOLDS_AT] });
  // the place is read in the tree of the head round 1 recorded (the first head of the record), not the files as they are now
  const withFact = (found: boolean): RepoSnapshot => ({ ...snap, places: { 'T-1': { [placeKeyAt(H(1), 'src/x.ts', 3)]: found } } });
  const missing = problems(withFact(false));
  expect(missing).toHaveLength(1);
  expect(missing[0].line).toBe(6);
  expect(missing[0].reason).toContain('Approach risk 1.2: does not hold');
  expect(missing[0].reason).toContain('src/x.ts:3, and that place does not exist in the tree of the head round 1 recorded');
  expect(finding(withFact(false))).toHaveLength(1);
  expect(problems(withFact(true))).toEqual([]);
  expect(problems(snap)).toEqual([]);
  // a `holds` answer cites a place too
  const holds = build({ lines: [MUST, HOLDS_AT] });
  expect(problems({ ...holds, places: { 'T-1': { [placeKeyAt(H(1), 'src/x.ts', 3)]: false } } })).toHaveLength(1);
  // a fact about the working tree (or another head) is no fact about round 1's head
  expect(problems({ ...snap, places: { 'T-1': { 'src/x.ts:3': false, [placeKeyAt(H(2), 'src/x.ts', 3)]: false } } })).toEqual([]);
});

it('risk:fail-open an answer citing a line range is checked at its last line: a fact keyed there that says the line is missing is a problem naming the range, and one that says it exists is not', () => {
  const RANGE_AT = 'Approach risk 1.2: does not hold — src/x.ts:3-7';
  const snap = build({ lines: ['No findings', RANGE_AT] });
  const at = (line: number, found: boolean): RepoSnapshot => ({ ...snap, places: { 'T-1': { [placeKeyAt(H(1), 'src/x.ts', line)]: found } } });
  const missing = problems(at(7, false));
  expect(missing).toHaveLength(1);
  expect(missing[0].line).toBe(6);
  expect(missing[0].reason).toContain('src/x.ts:3-7, and that place does not exist in the tree of the head round 1 recorded');
  expect(missing[0].reason).toContain('with at least 7 lines');
  expect(problems(at(7, true))).toEqual([]);
  // a fact about the first line of the range says nothing about the range
  expect(problems(at(3, false))).toEqual([]);
});

it('risk:fail-open an accept the ledger gained after round 1 was recorded is not asked of round 1, which only round 1 could answer; one it held then still is', () => {
  const snap = build({ lines: ['No findings'] });
  expect(problems(snap)).toHaveLength(1);
  // the host read the ledger at round 1's head: it held no accept then
  expect(problems({ ...snap, roundOneAccepts: { 'T-1': [] } })).toEqual([]);
  expect(finding({ ...snap, roundOneAccepts: { 'T-1': [] } })).toEqual([]);
  // it held this one then
  expect(problems({ ...snap, roundOneAccepts: { 'T-1': ['1.2.1'] } })).toHaveLength(1);
  // a fact about another ticket says nothing about this one
  expect(problems({ ...snap, roundOneAccepts: { 'T-2': [] } })).toHaveLength(1);
});
