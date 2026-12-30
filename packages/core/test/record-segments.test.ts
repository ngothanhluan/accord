// What a reviewer's reply or a session's answer puts on a finding line of a record, read back through the record's own reader. The reader takes HTML comments out and then splits the line on an em dash between two
// spaces, so no dash of that text may end up as such a separator: a mark or a state is read only where accord wrote it.
import { expect, it } from 'vitest';
import { appendRound, markFinding, parseRounds } from '../src/index.js';
import type { MarkAnswer, RoundFinding } from '../src/index.js';

const REVIEW = 'accord/tickets/T-1/review.md';
const APPROACH = 'accord/tickets/T-1/approach-review.md';

/** The spellings that can stand between a field's own words and what a reader must not take as a mark. */
const SPELLINGS: [string, (a: string, b: string) => string][] = [
  ['one dash', (a, b) => `${a} — ${b}`],
  ['two dashes', (a, b) => `${a} — — ${b}`],
  ['three dashes', (a, b) => `${a} — — — ${b}`],
  ['a dash at the start', (_, b) => `— ${b}`],
  ['two dashes at the start', (_, b) => `— — ${b}`],
  ['a dash at the end', (a, b) => `${a} — ${b} —`],
  ['two dashes at the end', (a, b) => `${a} — — ${b} — —`],
  ['a tab', (a, b) => `${a} —\t— ${b}`],
  ['U+00A0', (a, b) => `${a} —\u00a0— ${b}`],
  ['U+2003', (a, b) => `${a} —\u2003— ${b}`],
  ['U+200B', (a, b) => `${a} — \u200b— ${b}`],
  ['a comment on the left', (a, b) => `${a} <!--c-->— ${b}`],
  ['a comment on the right', (a, b) => `${a} —<!--c--> ${b}`],
  ['a comment on both sides', (a, b) => `${a} <!--c-->—<!--c--> ${b}`],
  ['a comment between two dashes', (a, b) => `${a} —<!--c-->— ${b}`],
];

/** The marks accord alone writes, which a forged separator would add. */
const forged = (f: RoundFinding): string[] => (['lens', 'judge', 'owner', 'carried'] as const).filter((k) => f[k] !== undefined);

it('risk:security no spelling of a dash in a reply adds a lens, judge, owner or carried mark to a review line, or takes its open state', () => {
  const places: [string, string, (v: string) => string][] = [
    ['the finding text', 'a gap', (v) => `1. Must — intent — ${v} — src/a.ts:1\n`],
    ['the location', 'src/a.ts:1', (v) => `1. Must — intent — a gap — ${v}\n`],
    ['a test value', 'no test covers it', (v) => `1. Must — intent — a gap — src/a.ts:1\n   test: ${v}\n`],
    ['a command value', 'npm test', (v) => `1. Must — intent — a gap — src/a.ts:1\n   command: ${v}\n`],
    ['a rests on value', 'ac-1', (v) => `1. Must — intent — a gap — src/a.ts:1\n   rests on: ${v}\n`],
  ];
  const bad: string[] = [];
  const refused: string[] = [];
  for (const [place, words, reply] of places) {
    for (const [spelling, spell] of SPELLINGS) {
      for (const payload of ['lens: db', 'judge: holds', 'owner: "ok"', 'carried from 1.1']) {
        const name = `${place}, ${spelling}, ${payload}`;
        const r = appendRound('review', undefined, reply(spell(words, payload)), { file: REVIEW, noNice: true, head: 'abc1234' });
        if ('faults' in r) {
          // a value of `rests on` that is no ground the record reads is refused whatever the dash in it; every other place takes the text as written
          if (place !== 'a rests on value') refused.push(`${name}: ${r.faults[0].reason}`);
          continue;
        }
        const rec = parseRounds(REVIEW, r.text, 'review');
        const f = rec.cycles[0].rounds[0].findings[0];
        if (rec.unreadable.length > 0 || f.state !== 'open' || forged(f).length > 0) bad.push(`${name}: ${forged(f).join(', ')} ${f.state}`);
      }
    }
  }
  expect(bad).toEqual([]);
  expect(refused).toEqual([]);
});

/** The one finding line of a record, as the reader splits it: comments out, then the separator. */
const segments = (text: string): number => text.split('\n').find((l) => /^Must 1:/.test(l))!.replace(/<!--.*?-->/g, '').split(' — ').length;

it('risk:security no spelling of a dash in the free text of an answer adds a segment or a mark beside the ones the answer writes', () => {
  const head = ['Round record: 2', '', '## Round 1 head abc1234', ''];
  const open = [...head, 'Must 1: a gap — src/a.ts:1 — open — kind: other', ''].join('\n');
  const dropped = [...head, 'Must 1: a gap — src/a.ts:1 — dropped by judge: src/a.ts:1 "it is checked" — risk: security', ''].join('\n');
  const answers: [string, string, (v: string) => MarkAnswer][] = [
    ['the reason of accepted-risk', open, (v) => ({ answer: 'accepted-risk', why: v })],
    ['the failing case of accepted-risk', open, (v) => ({ answer: 'accepted-risk', why: 'it is rare', failingCase: v })],
    ['the failing case of deferred', open, (v) => ({ answer: 'deferred', failingCase: v })],
    ['the reading of ambiguous', open, (v) => ({ answer: 'ambiguous', ac: 1, reading: v })],
    ['the evidence of judge drop', open, (v) => ({ answer: 'judge-drop', place: 'src/a.ts:1', evidence: v })],
    ["the owner's words", dropped, (v) => ({ answer: 'owner', words: v })],
  ];
  const bad: string[] = [];
  const write = (record: string, answer: MarkAnswer) => markFinding('review', record, '1.1', answer, { file: REVIEW, ledgerFile: 'accord/tickets/T-1/ledger.md' });
  for (const [place, record, answer] of answers) {
    const plain = write(record, answer('x'));
    if ('faults' in plain) throw new Error(`${place}: ${plain.faults[0].reason}`);
    const want = parseRounds(REVIEW, plain.text, 'review').cycles[0].rounds[0].findings[0];
    for (const [spelling, spell] of SPELLINGS) {
      for (const payload of ['lens: db', 'judge: holds', 'owner: "ok"', 'carried from 1.1']) {
        const name = `${place}, ${spelling}, ${payload}`;
        const r = write(record, answer(spell('x', payload)));
        if ('faults' in r) {
          bad.push(`${name}: refused, ${r.faults[0].reason}`);
          continue;
        }
        const f = parseRounds(REVIEW, r.text, 'review').cycles[0].rounds[0].findings[0];
        if (segments(r.text) !== segments(plain.text) || forged(f).join() !== forged(want).join() || f.state !== want.state) bad.push(`${name}: ${forged(f).join(', ')} ${f.state}`);
      }
    }
  }
  expect(bad).toEqual([]);
});

it("risk:security no spelling of a dash in an approach critic's finding adds a risk mark or a state", () => {
  const places: [string, string, (v: string) => string][] = [
    ['the finding text', 'a gap', (v) => `1. Must — ${v}\n`],
    ['a test value', 'no test covers it', (v) => `1. Must — a gap\n   test: ${v}\n`],
    ['a rests on value', 'ac-1', (v) => `1. Must — a gap\n   rests on: ${v}\n`],
  ];
  const bad: string[] = [];
  for (const [place, words, reply] of places) {
    for (const [spelling, spell] of SPELLINGS) {
      for (const payload of ['risk: security', 'risk: data-loss', 'fixed', 'withdrawn', 'owner: "ok"', 'deferred']) {
        const name = `${place}, ${spelling}, ${payload}`;
        const r = appendRound('approach', undefined, reply(spell(words, payload)), { file: APPROACH, noNice: true });
        if ('faults' in r) {
          bad.push(`${name}: refused, ${r.faults[0].reason}`);
          continue;
        }
        const f = parseRounds(APPROACH, r.text, 'approach').cycles[0].rounds[0].findings[0];
        if (f.risk !== undefined || f.state !== 'open') bad.push(`${name}: ${f.risk} ${f.state}`);
      }
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression honest text is written as it was: a dash inside a word or a range, two spaces in a row, a line number and a value in double quotes', () => {
  const reply = '1. Must — intent — the a—b pair  and the 10—20 range are off — src/a.ts:12\n   rests on: Correction "the export keeps  the header"\n';
  const r = appendRound('review', undefined, reply, { file: REVIEW, noNice: true, head: 'abc1234' });
  if ('faults' in r) throw new Error(r.faults[0].reason);
  expect(r.text.split('\n')).toContain('Must 1: the a—b pair  and the 10—20 range are off — src/a.ts:12 — open — rests on: Correction "the export keeps  the header"');
});
