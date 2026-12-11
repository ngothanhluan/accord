// GitHub #523 (item 2), first half: the reviewers of round 1 of each slice answer "is this slice safe to merge and switch on alone?" with one line, `Safe alone: yes|no — <reason>`. `accord round`
// refuses round 1 of the slice in work while no such line stands, and a `no` needs a Must in the same round. The tests state behaviour only.
import { expect, it } from 'vitest';
import { SLICE_CHECKS_FROM, appendRound, loadSnapshot, nextRound, parseRounds } from '../src/index.js';
import type { AppendOptions, RepoSnapshot } from '../src/index.js';
import { safeAloneProblems } from '../src/round/slice-checks.js';
import { safeAloneProblems as safeAloneFromIndex } from '../src/index.js';
import { PLAN, CONFIG, done } from '../../../test/helpers/lane.js';
import { claimedUnder, v2Review } from '../../../test/helpers/review-v2.js';

const FILE = 'accord/tickets/T-1/review.md';
const YES = 'Safe alone: yes — slice 2 adds the escaping behind the writer slice 1 shipped';
const NO = 'Safe alone: no — the flag defaults on';
const MUST = 'Must 1 [patch]: the flag defaults on and breaks old exports — src/export.ts:3 — open — rests on: ac-1 — judge: holds';
const slice = (n: number, tasks: string): string => `\n## Slice ${n}: Part ${n}\ntasks: ${tasks}\ncovers: @ac-1\nPart ${n} of the work.\n`;
const SLICED = PLAN + slice(1, '1') + slice(2, '2');
const ONE_SLICE = PLAN + slice(1, '1, 2');

interface Opts {
  plan?: string;
  pin?: string;
  fact?: { before: number } | { error: string } | null; // the host's sliceRounds fact: null leaves it out
  slice2?: string[]; // the lines of round 3 (round 1 of slice 2)
  slice1?: string[][]; // the lines of rounds 1 and 2 (slice 1)
  config?: string;
}
/** A lane M ticket with a version 2 review record: rounds 1 and 2 are slice 1's, round 3 is round 1 of slice 2 (the host's fact `before: 2`). */
function build(o: Opts = {}): RepoSnapshot {
  const files: Record<string, string> = { 'accord/config.yml': o.config ?? CONFIG };
  done(files, 'T-1');
  files['accord/tickets/T-1/plan.md'] = o.plan ?? SLICED;
  files['accord/tickets/T-1/ledger.md'] = '## Rulings\n- task 1 done abc1234\n- task 2 done abc1234\n';
  const [a, b] = o.slice1 ?? [['No findings'], ['No findings']];
  files[FILE] = v2Review([[{ lines: a[0] === 'No findings' ? [] : a }, { lines: b[0] === 'No findings' ? [] : b }, { lines: o.slice2 ?? ['No findings'] }]]);
  const snap = loadSnapshot({ files, tree: Object.keys(files) });
  const fact = o.fact === undefined ? { before: 2 } : o.fact;
  return { ...claimedUnder(snap, o.pin ?? SLICE_CHECKS_FROM), ...(fact === null ? {} : { sliceRounds: { 'T-1': fact } }) };
}
const refused = (snap: RepoSnapshot) => {
  const a = nextRound(snap, 'T-1', 'review');
  return a.kind === 'refused' ? a.reasons.join('\n') : undefined;
};

it('risk:regression round 1 of slice 2 with no Safe alone line is refused by accord round, naming the round and both line forms', () => {
  expect(SLICE_CHECKS_FROM).toBe('0.34.0');
  const text = refused(build());
  expect(text).toBeDefined();
  expect(text).toContain('round 3 of cycle 1');
  expect(text).toContain('round 1 of the slice in work');
  expect(text).toContain('Safe alone: yes — <reason>');
  expect(text).toContain('Safe alone: no — <reason>');
  expect(safeAloneProblems(build(), 'T-1')).toHaveLength(1);
});

it('risk:regression a Safe alone: yes line in that round is not refused for it', () => {
  const snap = build({ slice2: ['No findings', YES] });
  expect(safeAloneProblems(snap, 'T-1')).toEqual([]);
  expect(refused(snap) ?? '').not.toContain('Safe alone');
});

it('risk:regression a Safe alone: no with no Must in the round is refused, and with a Must it follows its own path', () => {
  const bare = build({ slice2: ['No findings', NO] });
  const found = safeAloneProblems(bare, 'T-1');
  expect(found).toHaveLength(1);
  expect(found[0].reason).toContain('round 3 of cycle 1');
  expect(found[0].reason).toContain('a no is a Must');
  expect(refused(bare)).toContain('a no is a Must');
  expect(safeAloneProblems(build({ slice2: [MUST, NO] }), 'T-1')).toEqual([]);
  expect(safeAloneProblems(build({ slice2: [MUST.replace('Must 1', 'Should 1'), NO] }), 'T-1')).toHaveLength(1);
});

it('risk:regression when the lines of one round differ the no stands and needs its Must', () => {
  expect(safeAloneProblems(build({ slice2: ['No findings', YES, NO] }), 'T-1')).toHaveLength(1);
  expect(safeAloneProblems(build({ slice2: [MUST, YES, NO] }), 'T-1')).toEqual([]);
});

it('risk:regression the round that is round 1 of the slice is the one the host fact places, never round 1 of the record', () => {
  // round 1 and 2 belong to slice 1 and hold no line: nothing is asked of them
  expect(safeAloneProblems(build({ slice2: [YES] }), 'T-1')).toEqual([]);
  // with the fact at 0 the slice in work is slice 1 and round 1 of the record is its round 1: it holds no line
  const first = safeAloneProblems(build({ fact: { before: 0 }, slice2: [YES] }), 'T-1');
  expect(first).toHaveLength(1);
  expect(first[0].reason).toContain('round 1 of cycle 1');
});

it('risk:regression a Safe alone line that is neither form is a record problem naming its line', () => {
  const snap = build({ slice2: ['No findings', YES, 'Safe alone: maybe'] });
  const text = refused(snap);
  expect(text).toContain('"Safe alone: maybe" is not read');
  expect(safeAloneProblems(snap, 'T-1').map((p) => p.line)).toEqual([expect.any(Number)]);
  const rec = parseRounds(FILE, [ 'Round record: 2', '', `## Round 1 head ${'a'.repeat(40)}`, '', 'Safe alone: maybe', ''].join('\n'), 'review').cycles[0].rounds[0];
  expect(rec.safeAloneUnread?.map((u) => u.text)).toEqual(['Safe alone: maybe']);
  expect(rec.safeAlone).toBeUndefined();
});

it('risk:regression the reader puts the full form in safeAlone with its line, value and reason', () => {
  const text = ['Round record: 2', '', `## Round 1 head ${'a'.repeat(40)}`, '', YES, `- ${NO}`, ''].join('\n');
  const rec = parseRounds(FILE, text, 'review').cycles[0].rounds[0];
  expect(rec.safeAlone).toEqual([
    { line: 5, value: 'yes', reason: 'slice 2 adds the escaping behind the writer slice 1 shipped' },
    { line: 6, value: 'no', reason: 'the flag defaults on' },
  ]);
  expect(rec.safeAloneUnread).toBeUndefined();
});

it('risk:regression a one-slice plan, an unsliced plan, a ticket claimed before SLICE_CHECKS_FROM and an absent sliceRounds fact are asked for nothing', () => {
  expect(safeAloneProblems(build({ plan: ONE_SLICE }), 'T-1')).toEqual([]);
  expect(safeAloneProblems(build({ plan: PLAN }), 'T-1')).toEqual([]);
  expect(safeAloneProblems(build({ pin: '0.33.1' }), 'T-1')).toEqual([]);
  expect(refused(build({ pin: '0.33.1' }))).toBeUndefined();
  expect(safeAloneProblems(build({ fact: null }), 'T-1')).toEqual([]);
});

it('risk:regression a review stage that is off is asked for nothing', () => {
  const off = build({ config: CONFIG + 'strictness:\n  stages:\n    M:\n      review: off\n' });
  expect(safeAloneProblems(off, 'T-1')).toEqual([]);
});

it('risk:regression a sliceRounds fact with an error is one problem naming the git error, and the round is refused', () => {
  const snap = build({ fact: { error: 'git cannot say where slice 2 starts' } });
  const found = safeAloneProblems(snap, 'T-1');
  expect(found).toHaveLength(1);
  expect(found[0].reason).toContain('git cannot say where slice 2 starts');
  expect(refused(snap)).toContain('git cannot say where slice 2 starts');
});

// The recorder: `accord record round` copies the two full forms verbatim, as a reviewer wrote them.
const OPTS: AppendOptions = { file: FILE, noNice: true, head: 'a'.repeat(40) };
const ok = (r: ReturnType<typeof appendRound>) => {
  if ('faults' in r) throw new Error('refused: ' + r.faults.map((f) => `${f.of} ${f.line}: ${f.reason}`).join(' | '));
  return r;
};
const readOf = (text: string) => parseRounds(FILE, text, 'review').cycles[0].rounds[0];

it('risk:parsing a reply holding Safe alone: yes and a finding keeps the line verbatim in the round, and the record reads it back with its line', () => {
  const reply = ['Reviewed the slice.', YES, '1. Should — quality — a comma is not quoted — src/export.ts:9'].join('\n');
  const r = ok(appendRound('review', undefined, reply, OPTS));
  expect(r.text).toContain(`\n${YES}\n`);
  const lines = r.text.split('\n');
  expect(readOf(r.text).safeAlone).toEqual([{ line: lines.indexOf(YES) + 1, value: 'yes', reason: 'slice 2 adds the escaping behind the writer slice 1 shipped' }]);
  expect(readOf(r.text).safeAloneUnread).toBeUndefined();
});

it('risk:parsing Safe alone: no is copied the same way, in any letter case and after one list marker', () => {
  const r = ok(appendRound('review', undefined, [`- ${NO}`, 'No findings'].join('\n'), OPTS));
  expect(r.text).toContain(`\n${NO}\n`);
  expect(readOf(r.text).safeAlone?.map((l) => l.value)).toEqual(['no']);
  const loud = ok(appendRound('review', undefined, ['SAFE ALONE: YES — it is', 'No findings'].join('\n'), OPTS));
  expect(readOf(loud.text).safeAlone).toHaveLength(1);
});

it('risk:parsing a Safe alone line that is neither form is not copied by the recorder, and written by hand in the record it is read as unread', () => {
  const r = ok(appendRound('review', undefined, ['Safe alone: maybe', 'Safe alone: yes', 'Safe alone: yes —', 'No findings'].join('\n'), OPTS));
  for (const bad of ['Safe alone: maybe', 'Safe alone: yes\n', 'Safe alone: yes —']) expect(r.text).not.toContain(bad);
  expect(readOf(r.text).safeAlone).toBeUndefined();
  const by = readOf(['Round record: 2', '', `## Round 1 head ${'a'.repeat(40)}`, '', 'Safe alone: maybe', ''].join('\n'));
  expect(by.safeAloneUnread?.map((u) => u.text)).toEqual(['Safe alone: maybe']);
});

it('risk:parsing a verdict: line beside a Safe alone line is still refused as forged', () => {
  const refusedReply = appendRound('review', undefined, [YES, 'verdict: converged'].join('\n'), OPTS);
  expect('faults' in refusedReply).toBe(true);
});

it('risk:regression safeAloneProblems is exported from the package entry', () => {
  expect(typeof safeAloneFromIndex).toBe('function');
});
