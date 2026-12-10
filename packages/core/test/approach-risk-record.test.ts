// GitHub #521 (last item, part 2): a reviewer answers each approach risk the owner accepted with one line, `Approach risk <r>.<n>[ cycle <k>]: holds|does not hold — <path>:<line>`. `appendRound` copies exactly that
// grammar into a version 2 review round, and `parseRounds` reads it back; any other line that starts `Approach risk` is kept as unread. The tests state behaviour only.
import { expect, it } from 'vitest';
import { appendRound, parseRounds } from '../src/index.js';
import type { AppendOptions } from '../src/index.js';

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

it('risk:parsing an answer with no place, an answer that is neither holds nor does not hold, and a round or number of 0 are kept as unread, and a reply cannot write them into the record', () => {
  const bad = ['Approach risk 1.2: holds', 'Approach risk 1.2: maybe — a.ts:1', 'Approach risk 0.2: holds — a.ts:1', 'Approach risk 1.2: holds — a.ts:0'];
  const text = round(...bad);
  expect(read(text).approachRisks).toBeUndefined();
  expect(read(text).approachRiskUnread?.map((u) => u.text)).toEqual(bad);
  expect(read(text).approachRiskUnread?.map((u) => u.line)).toEqual([5, 6, 7, 8]);
  const r = ok(appendRound('review', undefined, [...bad, 'No findings'].join('\n'), OPTS));
  for (const b of bad) expect(r.text).not.toContain(b);
  expect(read(r.text).approachRisks).toBeUndefined();
  expect(read(r.text).approachRiskUnread).toBeUndefined();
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
