// Phase 10 D-14, 10-ac-22, 10-ac-11, 10-ac-21, 10-ac-29, T-10-22, T-10-24, T-10-54: `accord record mark <id> <r>.<n> <answer...>` writes the answers the stages write on one finding of a record, on real git. The answer is read back with the
// record's own reader before the file is written, a ledger line is added under its heading with every other line kept, an accepted risk on a risk finding is refused before anything is written, and a ticket claimed before an
// answer's cut-off is refused that answer with a line naming the cut-off and the answers it has. The tests state behaviour only.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { codeCommit, must, reviewed, REVIEW, should } from './helpers/review-budget.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const PLAN = 'accord/tickets/T-1/plan-review.md';
const APPROACH = 'accord/tickets/T-1/approach-review.md';
const LEDGER = 'accord/tickets/T-1/ledger.md';
const pinned = (v: string): string => CONFIG.replace(/accord: "[^"]*"/, `accord: "${v}"`);
const read = (repo: string, file: string): string => readFileSync(join(repo, file), 'utf8');
const BIG = Array.from({ length: 20 }, (_, i) => `export const b${i} = ${i};`).join('\n') + '\n';

/** A lane ticket claimed under `claimPin`, then worked on under the running release: the shape of a ticket claimed at one release and critiqued at another (plan 10-09's fixture). */
function claimed(claimPin: string): string {
  const repo = makeLaneRepo();
  writeFiles(repo, { 'accord/config.yml': pinned(claimPin) });
  commitMsg(repo, 'claim: T-1');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'notes.txt': 'work after the claim\n' });
  commitMsg(repo, 'T-1 critique');
  return repo;
}

const V1 = (...findings: string[]): string => ['Round record: 1', '', '## Round 1 (whole)', '', ...findings, ''].join('\n');
const lines = (text: string): string[] => text.split('\n');
/** The lines of `after` that differ from `before` as [index, before, after], for a record edited in place. */
function changed(before: string, after: string): [number, string, string][] {
  const a = lines(before);
  const b = lines(after);
  expect(b.length, 'an answer rewrites one line and adds none').toBe(a.length);
  return a.flatMap((l, i) => (l === b[i] ? [] : [[i, l, b[i]] as [number, string, string]]));
}
const text = (repo: string, file: string): string => read(repo, file);

function fixReport(repo: string, body: string[]): void {
  writeFiles(repo, { '.accord-reports/.gitignore': '*\n', '.accord-reports/T-1/fix-1.md': body.join('\n') + '\n' });
}

it('risk:regression mark fixed writes the fix commit and the places the fix report lists, and accord round reads the record (10-ac-22, D-14)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1), should(2)] }], { unjudged: true, extra: { 'src/b.ts': BIG } });
  try {
    const sha = codeCommit(repo, 'fix 1');
    fixReport(repo, ['DONE', `commits: ${sha.slice(0, 7)} fix the comma`, 'places checked: 1.2: src/a.ts:4']);
    const before = text(repo, REVIEW);
    const head = gitRun(repo, 'rev-parse', 'HEAD');
    const answer = await run(['record', 'mark', 'T-1', '1.2', 'fixed'], repo);
    expect(answer.err).toBe('');
    expect(answer.out).toBe(`wrote ${REVIEW}: finding 1.2 fixed in ${sha.slice(0, 12)}\n`);
    expect(answer.code).toBe(0);
    expect(changed(before, text(repo, REVIEW))).toEqual([
      [expect.any(Number), should(2), `Should 2 [patch]: a comma is not quoted — src/a.ts:1 — fixed in ${sha} — rests on: ac-1 — checked: src/a.ts:4`],
    ]);
    // the verb commits nothing, and the record it wrote is one `accord round` reads
    expect(gitRun(repo, 'rev-parse', 'HEAD')).toBe(head);
    const next = await run(['round', 'T-1'], repo);
    expect(next.out).not.toContain('cannot be read');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression mark fixed with no fix report listing the finding is refused naming the report path, and the record is not touched (10-ac-22, D-14)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1), should(2)] }], { unjudged: true });
  try {
    const before = text(repo, REVIEW);
    codeCommit(repo, 'fix 1');
    fixReport(repo, ['DONE', 'commits: abc1234 fix the comma', 'places checked: 1.1: src/a.ts:4']);
    const answer = await run(['record', 'mark', 'T-1', '1.2', 'fixed'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toMatch(/^refused: .*\.accord-reports\/T-1\/fix-1\.md.*1\.2/);
    expect(text(repo, REVIEW)).toBe(before);
    // a session that fixed by hand gives the commit and the places itself
    const sha = codeCommit(repo, 'fix by hand');
    const given = await run(['record', 'mark', 'T-1', '1.2', 'fixed', sha.slice(0, 10), '--checked', 'src/a.ts:1, src/b.ts'], repo);
    expect(given.out).toBe(`wrote ${REVIEW}: finding 1.2 fixed in ${sha.slice(0, 12)}\n`);
    expect(changed(before, text(repo, REVIEW))[0][2]).toBe(`Should 2 [patch]: a comma is not quoted — src/a.ts:1 — fixed in ${sha} — rests on: ac-1 — checked: src/a.ts:1, src/b.ts`);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing mark judge drop, judge holds and ambiguous write the dropped state, the verdict mark and the ambiguous state each on its own finding line (10-ac-22, D-14)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1), should(2), should(3)] }], { unjudged: true, extra: { 'src/b.ts': BIG } });
  try {
    const before = text(repo, REVIEW);
    const drop = await run(['record', 'mark', 'T-1', '1.2', 'judge', 'drop', 'src/b.ts:9', 'the caller trims the input first'], repo);
    expect(drop).toEqual({ code: 0, out: `wrote ${REVIEW}: finding 1.2 dropped by judge: src/b.ts:9\n`, err: '' });
    const holds = await run(['record', 'mark', 'T-1', '1.1', 'judge', 'holds'], repo);
    expect(holds.code).toBe(0);
    const ambiguous = await run(['record', 'mark', 'T-1', '1.3', 'ambiguous', 'ac-2', 'the count excludes drafts'], repo);
    expect(ambiguous.code).toBe(0);
    expect(changed(before, text(repo, REVIEW)).map(([, , l]) => l)).toEqual([
      should(1) + ' — judge: holds',
      'Should 2 [patch]: a comma is not quoted — src/a.ts:1 — dropped by judge: src/b.ts:9 "the caller trims the input first" — rests on: ac-1',
      'Should 3 [patch]: a comma is not quoted — src/a.ts:1 — ambiguous ac-2: built "the count excludes drafts" — rests on: ac-1',
    ]);
    // a place that does not exist cannot drop a finding, and a second state on a finding that has one is refused
    const gone = await run(['record', 'mark', 'T-1', '1.1', 'judge', 'drop', 'src/b.ts:99', 'x'], repo);
    expect(gone.code).toBe(1);
    expect(gone.out).toMatch(/^refused: .*src\/b\.ts:99/);
    const twice = await run(['record', 'mark', 'T-1', '1.2', 'ambiguous', 'ac-1', 'a reading'], repo);
    expect(twice.code).toBe(1);
    expect(twice.out).toMatch(/^refused: .*not open/);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:data-loss mark accepted-risk appends its Ruling under ## Rulings and keeps every other ledger line, and accord round then finds the Ruling (10-ac-22, D-14, T-10-22)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1), should(2)] }], { unjudged: true });
  try {
    const ledger = ['## Rulings', '- task 1 done abc1234', '', 'Ruling: wording stays — the owner said so — none', '', '## Deferred', '- review 1.9: an older deferral — failing case: x', ''].join('\n');
    writeFiles(repo, { [LEDGER]: ledger });
    const answer = await run(['record', 'mark', 'T-1', '1.2', 'accepted-risk', 'a rare case the export never reaches'], repo);
    expect(answer.err).toBe('');
    expect(answer.out).toBe(`wrote ${LEDGER}: Ruling accepted risk for 1.2\nwrote ${REVIEW}: finding 1.2 accepted risk\n`);
    expect(text(repo, LEDGER)).toBe(
      ['## Rulings', '- task 1 done abc1234', '', 'Ruling: wording stays — the owner said so — none', 'Ruling: accepted risk — review 1.2: a rare case the export never reaches — a comma is not quoted', '', '## Deferred', '- review 1.9: an older deferral — failing case: x', ''].join('\n'),
    );
    expect(text(repo, REVIEW)).toContain('Should 2 [patch]: a comma is not quoted — src/a.ts:1 — accepted risk: a rare case the export never reaches — rests on: ac-1');
    const next = await run(['round', 'T-1'], repo);
    expect(next.out).not.toContain('holds no Ruling');
    expect(next.out).not.toContain('cannot be read');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:data-loss a ticket with no ledger gets one with the Ruling, and a Ruling the ledger already holds is not written twice (10-ac-22, T-10-22)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1), should(2)] }], { unjudged: true });
  try {
    expect(existsSync(join(repo, LEDGER))).toBe(false);
    const first = await run(['record', 'mark', 'T-1', '1.1', 'accepted-risk', 'the old path runs only on import', '--failing-case', 'import from the menu'], repo);
    expect(first.code).toBe(0);
    expect(text(repo, LEDGER)).toBe('## Rulings\nRuling: accepted risk — review 1.1: the old path runs only on import — import from the menu\n');
    // the record is put back by hand, and the same answer is given again: the ledger line is already there
    writeFiles(repo, { [REVIEW]: read(repo, REVIEW).replace(' — accepted risk: the old path runs only on import', ' — open') });
    const again = await run(['record', 'mark', 'T-1', '1.1', 'accepted-risk', 'the old path runs only on import', '--failing-case', 'import from the menu'], repo);
    expect(again.code).toBe(0);
    expect(text(repo, LEDGER).match(/accepted risk — review 1\.1/g)).toHaveLength(1);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing mark does-not-hold writes the planner answer on a plan finding and keeps its block lines (10-ac-22, 10-ac-21, D-14)', async () => {
  const repo = claimed('0.24.0');
  try {
    writeFiles(repo, { [PLAN]: V1('1. Should — the impact list misses the export caller — open', '   rests on: ac-1', '2. Nice — a smaller name — open') });
    const before = text(repo, PLAN);
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'does-not-hold', 'src/export.ts:1', '--plan'], repo);
    expect(answer).toEqual({ code: 0, out: `wrote ${PLAN}: finding 1.1 does not hold: src/export.ts:1\n`, err: '' });
    expect(changed(before, text(repo, PLAN))).toEqual([[expect.any(Number), '1. Should — the impact list misses the export caller — open', '1. Should — the impact list misses the export caller — does not hold: src/export.ts:1']]);
    // a place the working tree does not hold is refused: the answer would close nothing
    const gone = await run(['record', 'mark', 'T-1', '1.2', 'does-not-hold', 'src/export.ts:40', '--plan'], repo);
    expect(gone.code).toBe(1);
    expect(gone.out).toMatch(/^refused: .*src\/export\.ts:40/);
    const noLine = await run(['record', 'mark', 'T-1', '1.2', 'does-not-hold', 'src/export.ts', '--plan'], repo);
    expect(noLine.code).toBe(1);
    expect(noLine.out).toMatch(/^refused: .*<path>:<line>/);
    expect(changed(before, text(repo, PLAN))).toHaveLength(1);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security mark accepted-risk on a risk-marked finding, its own mark or inherited, is refused with nothing written, the ledger included (10-ac-21, 10-ac-29, T-10-24)', async () => {
  const repo = claimed('0.24.0');
  const own = reviewed('0.24.0', [{ lines: [should(1, 'open', 'risk: security')] }], { unjudged: true });
  try {
    writeFiles(repo, {
      [PLAN]: ['Round record: 1', '', '## Round 1 (whole)', '', '1. Must — data is lost on a crash — open — risk: data-loss', '', '## Round 2 (diff)', '', '1. Must — data is still lost on a crash — open — carried from 1.1', ''].join('\n'),
    });
    const before = text(repo, PLAN);
    for (const ref of ['1.1', '2.1']) {
      const answer = await run(['record', 'mark', 'T-1', ref, 'accepted-risk', 'a rare crash', '--plan'], repo);
      expect(answer.code, ref).toBe(1);
      expect(answer.out, ref).toMatch(/^refused: .*never taken for a data-loss or security finding/);
    }
    expect(text(repo, PLAN)).toBe(before);
    expect(existsSync(join(repo, LEDGER))).toBe(false);
    const reviewBefore = text(own, REVIEW);
    const review = await run(['record', 'mark', 'T-1', '1.1', 'accepted-risk', 'a rare case'], own);
    expect(review.code).toBe(1);
    expect(review.out).toMatch(/^refused: .*never taken for a data-loss or security finding/);
    expect(text(own, REVIEW)).toBe(reviewBefore);
    expect(existsSync(join(own, LEDGER))).toBe(false);
  } finally {
    cleanup(repo);
    cleanup(own);
  }
}, 120_000);

const PLAN_END = 'so fix the finding or mark it unverified <reason>';
const REVIEW_END = 'so fix the finding, defer it with its failing case, or put it to the owner';
const JUDGE_END = 'so its review asks no judge verdict: send the finding to its fix';

it.each([
  ['does-not-hold on a plan record', ['1.1', 'does-not-hold', 'src/export.ts:1', '--plan'], PLAN, 'does-not-hold', PLAN_END],
  ['accepted-risk on an approach record', ['1.1', 'accepted-risk', 'a rare case', '--approach'], APPROACH, 'accepted-risk', PLAN_END],
])('risk:regression %s of a ticket claimed under 0.23.1 is refused naming 0.24.0 and the old answers, with nothing written (10-ac-11, T-10-54)', async (_what, args, file, name, end) => {
  const repo = claimed('0.23.1');
  try {
    writeFiles(repo, { [file]: V1('1. Should — the impact list misses the export caller — open') });
    const before = text(repo, file);
    const answer = await run(['record', 'mark', 'T-1', ...args], repo);
    expect(answer).toEqual({ code: 1, out: `refused: ${name} is read from accord 0.24.0; T-1 was claimed before it, ${end}\n`, err: '' });
    expect(text(repo, file)).toBe(before);
    expect(existsSync(join(repo, LEDGER))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.each([
  ['ambiguous', ['1.1', 'ambiguous', 'ac-2', 'a reading'], 'ambiguous', REVIEW_END],
  ['accepted-risk', ['1.1', 'accepted-risk', 'a rare case'], 'accepted-risk', REVIEW_END],
  ['judge holds', ['1.1', 'judge', 'holds'], 'judge holds', JUDGE_END],
])('risk:regression %s on a review record of a ticket claimed under 0.23.1 is refused naming 0.24.0 and the old answers, with nothing written (10-ac-11, T-10-54)', async (_what, args, name, end) => {
  const repo = reviewed('0.23.1', [{ lines: [should(1)] }]);
  try {
    const before = text(repo, REVIEW);
    const answer = await run(['record', 'mark', 'T-1', ...args], repo);
    expect(answer).toEqual({ code: 1, out: `refused: ${name} is read from accord 0.24.0; T-1 was claimed before it, ${end}\n`, err: '' });
    expect(text(repo, REVIEW)).toBe(before);
    expect(existsSync(join(repo, LEDGER))).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the answers a ticket claimed under 0.23.1 has before the cut-off still write: fixed on a review finding and unverified on a plan finding (10-ac-11)', async () => {
  const repo = reviewed('0.23.1', [{ lines: [must(1)] }]);
  const plan = claimed('0.23.1');
  try {
    const sha = codeCommit(repo, 'fix');
    const fixed = await run(['record', 'mark', 'T-1', '1.1', 'fixed', sha, '--checked', 'src/a.ts:1'], repo);
    expect(fixed.code).toBe(0);
    writeFiles(plan, { [PLAN]: V1('1. Should — the impact list misses the export caller — open') });
    const unverified = await run(['record', 'mark', 'T-1', '1.1', 'unverified', 'the caller is in another repository', '--plan'], plan);
    expect(unverified.out).toBe(`wrote ${PLAN}: finding 1.1 unverified\n`);
    expect(text(plan, PLAN)).toContain('1. Should — the impact list misses the export caller — unverified: the caller is in another repository');
  } finally {
    cleanup(repo);
    cleanup(plan);
  }
}, 120_000);

it('risk:parsing usage errors exit 2 and write nothing: an unknown answer, a reference that is no finding, both kinds asked, no such ticket (10-ac-22)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const before = text(repo, REVIEW);
    for (const [args, reason] of [
      [['T-1', '1.1', 'maybe'], /unknown answer maybe/],
      [['T-1', 'one', 'fixed'], /is no finding/],
      [['T-1', '1.1', 'judge', 'maybe'], /judge/],
      [['T-1', '1.1', 'fixed', '--plan', '--approach'], /not both/],
      [['NOPE-1', '1.1', 'judge', 'holds'], /no ticket NOPE-1/],
    ] as [string[], RegExp][]) {
      const answer = await run(['record', 'mark', ...args], repo);
      expect(answer.code, args.join(' ')).toBe(2);
      expect(answer.err, args.join(' ')).toMatch(reason);
    }
    // a finding the record does not hold, and an answer a review record does not have, are refused (exit 1)
    const missing = await run(['record', 'mark', 'T-1', '1.7', 'judge', 'holds'], repo);
    expect(missing.code).toBe(1);
    expect(missing.out).toMatch(/^refused: round 1 of cycle 1 holds no finding 7/);
    const wrong = await run(['record', 'mark', 'T-1', '1.1', 'unverified', 'why'], repo);
    expect(wrong.code).toBe(1);
    expect(wrong.out).toMatch(/^refused: unverified is no answer of a review record/);
    expect(text(repo, REVIEW)).toBe(before);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:concurrency a mark that finds the lock of the record held refuses, names the lock and leaves the record as it was (T-10-23, 10-ac-22)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    const before = text(repo, REVIEW);
    const lock = join(repo, gitRun(repo, 'rev-parse', '--git-path', 'accord-record-T-1.lock').trim());
    writeFileSync(lock, 'another run');
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'judge', 'holds'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toContain('accord-record-T-1.lock');
    expect(text(repo, REVIEW)).toBe(before);
    expect(existsSync(lock)).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);


it('risk:data-loss mark deferred appends the ## Deferred line with the failing case and keeps every other ledger line, and a deferred risk finding is refused (10-ac-22, D-14, T-10-22)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1), should(2, 'open', 'risk: data-loss')] }], { unjudged: true });
  try {
    writeFiles(repo, { [LEDGER]: ['## Rulings', '- task 1 done abc1234', '', '## Deferred', '- review 1.9: an older deferral — failing case: x', ''].join('\n') });
    const before = text(repo, REVIEW);
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'deferred', '--failing-case', 'a field with a comma is cut in two'], repo);
    expect(answer.err).toBe('');
    expect(answer.out).toBe(`wrote ${LEDGER}: ## Deferred line for 1.1\nwrote ${REVIEW}: finding 1.1 deferred\n`);
    expect(answer.code).toBe(0);
    expect(text(repo, LEDGER)).toBe(
      ['## Rulings', '- task 1 done abc1234', '', '## Deferred', '- review 1.9: an older deferral — failing case: x', '- review 1.1: a comma is not quoted — failing case: a field with a comma is cut in two', ''].join('\n'),
    );
    expect(changed(before, text(repo, REVIEW))).toEqual([[expect.any(Number), should(1), 'Should 1 [patch]: a comma is not quoted — src/a.ts:1 — deferred — rests on: ac-1']]);
    // a risk finding is never deferred: refused with the record and the ledger as they were
    const ledgerNow = text(repo, LEDGER);
    const recordNow = text(repo, REVIEW);
    const risky = await run(['record', 'mark', 'T-1', '1.2', 'deferred', '--failing-case', 'x'], repo);
    expect(risky.code).toBe(1);
    expect(risky.out).toMatch(/^refused: .*never deferred/);
    expect(text(repo, LEDGER)).toBe(ledgerNow);
    expect(text(repo, REVIEW)).toBe(recordNow);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing mark addressed and not-addressed answer a fix, owner closes a dropped finding, and class writes the finding class (10-ac-22, D-14)', async () => {
  const sha = 'abc1234';
  const fixed = (n: number): string => should(n, `fixed in ${sha}`, 'checked: src/a.ts:1');
  const dropped = 'dropped by judge: src/b.ts:9 "the caller trims the input first"';
  const repo = reviewed('0.24.0', [{ lines: [fixed(1), fixed(2), should(3, dropped), should(4)] }], { unjudged: true, extra: { 'src/b.ts': BIG } });
  try {
    const before = text(repo, REVIEW);
    const seen = await run(['record', 'mark', 'T-1', '1.1', 'addressed', 'src/a.ts:1'], repo);
    expect(seen).toEqual({ code: 0, out: `wrote ${REVIEW}: finding 1.1 addressed: src/a.ts:1\n`, err: '' });
    const not = await run(['record', 'mark', 'T-1', '1.2', 'not-addressed', 'src/a.ts:1'], repo);
    expect(not.out).toBe(`wrote ${REVIEW}: finding 1.2 not addressed: src/a.ts:1\n`);
    const owner = await run(['record', 'mark', 'T-1', '1.3', 'owner', 'the owner said keep it dropped'], repo);
    expect(owner.out).toBe(`wrote ${REVIEW}: finding 1.3 owner\n`);
    const klass = await run(['record', 'mark', 'T-1', '1.4', 'class', 'plan-gap'], repo);
    expect(klass.out).toBe(`wrote ${REVIEW}: finding 1.4 class plan-gap\n`);
    const after = changed(before, text(repo, REVIEW)).map(([, , l]) => l);
    expect(after[0]).toBe(`${fixed(1)} — addressed: src/a.ts:1`);
    expect(after[1]).toBe(`${fixed(2)} — not addressed: src/a.ts:1`);
    expect(after[2]).toBe(`${should(3, dropped)} — owner: "the owner said keep it dropped"`);
    expect(after[3]).toBe(should(4).replace('Should 4 [patch]:', 'Should 4 [plan-gap]:'));
    // an address of a finding that holds no fix, and the owner's words on a finding the judge did not drop, are refused (exit 1) with nothing written
    const recordNow = text(repo, REVIEW);
    const open = await run(['record', 'mark', 'T-1', '1.4', 'addressed', 'src/a.ts:1'], repo);
    expect(open.code).toBe(1);
    expect(open.out).toMatch(/^refused: .*not fixed in a commit/);
    const kept = await run(['record', 'mark', 'T-1', '1.4', 'owner', 'x y'], repo);
    expect(kept.code).toBe(1);
    expect(kept.out).toMatch(/^refused: .*not dropped by the judge/);
    expect(text(repo, REVIEW)).toBe(recordNow);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing mark owner and unverified write the planner forms on a plan finding, and an empty reason is refused with nothing written (10-ac-22, D-14)', async () => {
  const repo = claimed('0.24.0');
  try {
    writeFiles(repo, { [PLAN]: V1('1. Should — the impact list misses the export caller — open', '2. Should — the order of two tasks is wrong — open') });
    const before = text(repo, PLAN);
    const owner = await run(['record', 'mark', 'T-1', '1.1', 'owner', 'the owner said the list is final', '--plan'], repo);
    expect(owner.out).toBe(`wrote ${PLAN}: finding 1.1 owner\n`);
    const un = await run(['record', 'mark', 'T-1', '1.2', 'unverified', 'the caller is in another repository', '--plan'], repo);
    expect(un.code).toBe(0);
    expect(changed(before, text(repo, PLAN)).map(([, , l]) => l)).toEqual([
      '1. Should — the impact list misses the export caller — owner: "the owner said the list is final"',
      '2. Should — the order of two tasks is wrong — unverified: the caller is in another repository',
    ]);
    const now = text(repo, PLAN);
    const empty = await run(['record', 'mark', 'T-1', '1.2', 'unverified', ' ', '--plan'], repo);
    expect([1, 2]).toContain(empty.code);
    expect(text(repo, PLAN)).toBe(now);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing verdict writes converged and accepted-by-owner as the last line, and close writes the ## Closed line of a plan record (10-ac-22, D-14)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1, 'deferred')] }], { unjudged: true });
  const plan = claimed('0.24.0');
  try {
    const before = text(repo, REVIEW);
    const done = before.replace(/\n+$/, '') + '\n\nverdict: converged\n';
    const converged = await run(['record', 'verdict', 'T-1', 'converged'], repo);
    expect(converged).toEqual({ code: 0, out: `wrote ${REVIEW}: verdict: converged\n`, err: '' });
    expect(text(repo, REVIEW)).toBe(done);
    // a second verdict after the first is refused, and the record is as it was
    const twice = await run(['record', 'verdict', 'T-1', 'converged'], repo);
    expect(twice.code).toBe(1);
    expect(twice.out).toMatch(/^refused: .*already has a verdict/);
    expect(text(repo, REVIEW)).toBe(done);

    writeFiles(plan, { [PLAN]: V1('1. Should — the impact list misses the export caller — unverified: the caller is elsewhere') });
    const planBefore = text(plan, PLAN);
    const owner = await run(['record', 'verdict', 'T-1', 'accepted-by-owner', 'the owner said go on', '--plan'], plan);
    expect(owner.out).toBe(`wrote ${PLAN}: verdict: accepted-by-owner "the owner said go on"\n`);
    const noWords = await run(['record', 'close', 'T-1', ' ', '--plan'], plan);
    expect(noWords.code).toBe(1);
    const closed = await run(['record', 'close', 'T-1', 'the planner took the owner', '--plan'], plan);
    expect(closed).toEqual({ code: 0, out: `wrote ${PLAN}: ## Closed the planner took the owner\n`, err: '' });
    expect(text(plan, PLAN)).toBe(planBefore.replace(/\n+$/, '') + '\n\nverdict: accepted-by-owner "the owner said go on"\n\n## Closed the planner took the owner\n');
    // a review record has no ## Closed line: a usage error (exit 2)
    const review = await run(['record', 'close', 'T-1', 'x'], repo);
    expect(review.code).toBe(2);
  } finally {
    cleanup(repo);
    cleanup(plan);
  }
}, 120_000);

/** A refused mark: the exit code and the line it prints, with the record's bytes and time as they were. */
async function refused(repo: string, file: string, args: string[], code: number, reason: RegExp): Promise<void> {
  const before = text(repo, file);
  const time = statSync(join(repo, file)).mtimeMs;
  const answer = await run(['record', 'mark', 'T-1', ...args], repo);
  expect(answer.code, args.join(' ')).toBe(code);
  expect(code === 2 ? answer.err : answer.out, args.join(' ')).toMatch(reason);
  expect(text(repo, file), args.join(' ')).toBe(before);
  expect(statSync(join(repo, file)).mtimeMs, args.join(' ')).toBe(time);
}

const KINDS: [string, string, string][] = [
  ['plan', PLAN, '--plan'],
  ['approach', APPROACH, '--approach'],
];
const finding = (n: number, state: string): string => `${n}. Should — the impact list misses caller ${n} — ${state}`;

it.each(KINDS)('risk:data-loss mark withdrawn writes the state on the named %s finding, changes no other byte, and accord round no longer counts it as open', async (_kind, file, flag) => {
  const repo = claimed('0.24.0');
  try {
    const line = finding(1, 'open — test: t/export.test.ts');
    writeFiles(repo, { [file]: V1(line, '   rests on: ac-1') });
    const before = text(repo, file);
    const open = await run(['round', 'T-1', flag], repo);
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'withdrawn', flag], repo);
    expect(answer).toEqual({ code: 0, out: `wrote ${file}: finding 1.1 withdrawn\n`, err: '' });
    expect(text(repo, file)).toBe(before.replace(' — open', ' — withdrawn'));
    const after = await run(['round', 'T-1', flag], repo);
    expect(open.out).toContain(`Findings still open:\nRound 1:\n${line}`);
    expect(after.out).toContain('Findings still open: none');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.each(KINDS)('risk:regression mark withdrawn is taken from every state of a %s finding that is not settled, and keeps the marks on its line', async (_kind, file, flag) => {
  const repo = claimed('0.24.0');
  try {
    const states = ['open', 'unverified: the caller is elsewhere', 'does not hold: src/export.ts:1', 'accepted risk: a rare case', 'deferred'];
    writeFiles(repo, { [file]: V1(...states.map((s, i) => finding(i + 1, s)), finding(6, 'open — risk: security — test: t/a.test.ts')) });
    const before = text(repo, file);
    for (let n = 1; n <= 6; n++) {
      const answer = await run(['record', 'mark', 'T-1', `1.${n}`, 'withdrawn', flag], repo);
      expect(answer, `1.${n}`).toEqual({ code: 0, out: `wrote ${file}: finding 1.${n} withdrawn\n`, err: '' });
    }
    expect(changed(before, text(repo, file)).map(([, , l]) => l)).toEqual([...[1, 2, 3, 4, 5].map((n) => finding(n, 'withdrawn')), finding(6, 'withdrawn — risk: security — test: t/a.test.ts')]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.each(KINDS)('risk:regression mark withdrawn is refused on a settled %s finding, naming its state, and nothing is written', async (_kind, file, flag) => {
  const repo = claimed('0.24.0');
  try {
    writeFiles(repo, {
      [file]: [V1(finding(1, 'fixed'), finding(2, 'owner: "the owner said drop it"'), finding(3, 'withdrawn'), finding(4, 'repeated as 2.1'), finding(5, 'later')), '## Round 2 (diff)', '', finding(1, 'open'), ''].join('\n'),
    });
    for (const [n, state] of [[1, 'fixed'], [2, 'owner: "the owner said drop it"'], [3, 'withdrawn'], [4, 'repeated as 2.1'], [5, 'later']] as [number, string][]) {
      await refused(repo, file, [`1.${n}`, 'withdrawn', flag], 1, new RegExp(`^refused: finding 1\\.${n} is ${state.replace(/[.]/g, '\\.')}: withdrawn answers`));
    }
    await refused(repo, file, ['2.1', 'withdrawn', 'now', flag], 2, /withdrawn takes no words/);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression withdrawn is no answer of a review record: refused, and nothing is written', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    await refused(repo, REVIEW, ['1.1', 'withdrawn'], 1, /^refused: withdrawn is no answer of a review record/);
  } finally {
    cleanup(repo);
  }
}, 120_000);

const TWO = (first: string, second: string): string => ['Round record: 1', '', '## Round 1 (whole)', '', first, '', '## Round 2 (diff)', '', second, ''].join('\n');

it.each(KINDS)('risk:data-loss mark repeated-as on a %s finding carries its risk on: the later finding is refused an accepted risk', async (_kind, file, flag) => {
  const repo = claimed('0.24.0');
  try {
    writeFiles(repo, { [file]: TWO('1. Must — data is lost on a crash — open — risk: data-loss', '1. Must — repeats 1.1: data is still lost — open') });
    const before = text(repo, file);
    await refused(repo, file, ['1.1', 'repeated-as', '2.4', flag], 1, /^refused: round 2 of cycle 1 holds no finding 4/);
    await refused(repo, file, ['2.1', 'repeated-as', '1.1', flag], 1, /^refused: 1\.1 is not in a later round than 2\.1/);
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'repeated-as', '2.1', flag], repo);
    expect(answer).toEqual({ code: 0, out: `wrote ${file}: finding 1.1 repeated as 2.1\n`, err: '' });
    expect(changed(before, text(repo, file)).map(([, , l]) => l)).toEqual(['1. Must — data is lost on a crash — repeated as 2.1 — risk: data-loss']);
    await refused(repo, file, ['2.1', 'accepted-risk', 'a rare crash', flag], 1, /never taken for a data-loss or security finding/);
    await refused(repo, file, ['1.1', 'repeated-as', '2.1', flag], 1, /^refused: finding 1\.1 is repeated as 2\.1: repeated as is not written over/);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.each(KINDS)('risk:regression mark open keeps a %s finding open with the words of the owner, and a risk one still blocks', async (_kind, file, flag) => {
  const repo = claimed('0.24.0');
  try {
    const risky = finding(1, 'open — risk: security');
    writeFiles(repo, { [file]: V1(risky) });
    const answer = await run(['record', 'mark', 'T-1', '1.1', 'open', 'apply', 'the "fix"', flag], repo);
    expect(answer).toEqual({ code: 0, out: `wrote ${file}: finding 1.1 open, owner\n`, err: '' });
    expect(text(repo, file)).toBe(V1(finding(1, `open, owner: "apply the 'fix'" — risk: security`)));
    const next = await run(['round', 'T-1', flag], repo);
    expect(next.out).toContain('Re-check: 1.1');
    await refused(repo, file, ['1.1', 'accepted-risk', 'a rare case', flag], 1, /never taken for a data-loss or security finding/);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing mark repeated-as and open name their usage errors with exit 2, and a review record takes neither', async () => {
  const repo = claimed('0.24.0');
  const review = reviewed('0.24.0', [{ lines: [should(1)] }], { unjudged: true });
  try {
    writeFiles(repo, { [PLAN]: TWO(finding(1, 'open'), finding(1, 'open')) });
    await refused(repo, PLAN, ['1.1', 'repeated-as', '--plan'], 2, /repeated-as takes the later finding as <round>\.<number> and nothing else/);
    await refused(repo, PLAN, ['1.1', 'repeated-as', 'two', '--plan'], 2, /two is no finding/);
    await refused(repo, PLAN, ['1.1', 'repeated-as', '2.1', 'x', '--plan'], 2, /nothing else/);
    await refused(repo, PLAN, ['1.1', 'open', '--plan'], 2, /open needs the owner's words/);
    await refused(repo, PLAN, ['1.1', 'open', ' ', '--plan'], 1, /^refused: the owner's words is empty/);
    await refused(review, REVIEW, ['1.1', 'repeated-as', '2.1'], 1, /^refused: repeated-as is no answer of a review record/);
    await refused(review, REVIEW, ['1.1', 'open', 'keep it'], 1, /^refused: open is no answer of a review record/);
  } finally {
    cleanup(repo);
    cleanup(review);
  }
}, 120_000);
