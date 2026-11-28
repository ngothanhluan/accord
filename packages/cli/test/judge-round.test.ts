// Phase 10 D-11, 10-ac-15, 10-ac-11: `accord round <id>`, `accord brief <id> --fix` and `accord gate done <id>` for the judge before a review fix, on real git. A review finding written
// `dropped by judge: <path>:<line> "<evidence>"` whose place exists is closed and gets no executor; a new Must or Should with no judge verdict is refused before the next round, the fix brief and Done; a dropped data-loss or
// security finding waits for the owner. A ticket claimed under 0.23.1 needs no verdict and reads no dropped state, and answers as b4477211 did.
import { expect, it } from 'vitest';
import { cleanup, run } from './helpers/repo.js';
import { must, reviewed, should } from './helpers/review-budget.js';

const WHY = 'the caller trims the input first';
const DROP = `dropped by judge: src/a.ts:1 "${WHY}"`;
const GONE = `dropped by judge: src/a.ts:99 "${WHY}"`;
const HOLDS = 'judge: holds';

interface Found { rule: string; level: string; reason: string; line?: number }
const roundsGate = async (repo: string): Promise<{ code: number; found: Found[] }> => {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return { code: r.code, found: (JSON.parse(r.out) as { findings: Found[] }).findings.filter((f) => f.rule === 'gate.review-rounds') };
};

it('risk:regression a finding the judge dropped is not counted open by accord round, and gate done raises nothing for it (10-ac-15, D-11)', async () => {
  // round 2 reports one Should after round 1's one Should: a count that did not fall stops the loop, unless round 2's finding is closed
  const closed = reviewed('0.24.0', [{ lines: [should(1, 'open', HOLDS)] }, { lines: [should(1, DROP)] }]);
  const counted = reviewed('0.24.0', [{ lines: [should(1, 'open', HOLDS)] }, { lines: [should(1, 'open', HOLDS)] }]);
  try {
    const next = await run(['round', 'T-1'], closed);
    expect(next.err).toBe('');
    expect(next.code).toBe(0);
    expect(next.out).toContain('Round: 3 of 3\n');
    expect((await roundsGate(closed)).found).toEqual([]);
    const stop = await run(['round', 'T-1'], counted);
    expect(stop.code).toBe(1);
    expect(stop.out).toContain('the count did not fall');
    expect((await roundsGate(counted)).found).not.toEqual([]);
  } finally {
    cleanup(closed);
    cleanup(counted);
  }
}, 120_000);

it('risk:security a dropped place that does not exist is refused by accord round and gate done naming the finding and the place (10-ac-15, D-11, T-10-12)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1, 'open', HOLDS)] }, { lines: [should(1, GONE)] }]);
  try {
    const answer = await run(['round', 'T-1'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out.startsWith('refused: 2.1 is dropped by judge: src/a.ts:99, and that place does not exist in the working tree')).toBe(true);
    const gate = await roundsGate(repo);
    expect(gate.code).toBe(1);
    expect(gate.found.map((f) => f.reason).join('\n')).toContain('2.1 is dropped by judge: src/a.ts:99');
  } finally {
    cleanup(repo);
  }
}, 120_000);

/** What b4477211 (0.23.1) answers for a review line it cannot read, captured from that build: the empty-round line first, then the line itself. */
const unreadable = (line: string): string =>
  `refused: round 1 at line 3 holds no finding and no "No findings" line\nrefused: line 5: a finding of a version 2 record reads <Severity> <n>[ [class]]: <finding> — <path>[:<line>] or none — open, fixed in <sha> or deferred, then its marks: "${line}"\n`;

it('risk:regression a ticket claimed under 0.23.1 reads no dropped state: accord round and gate done answer as b4477211 did (10-ac-11, D-11)', async () => {
  const repo = reviewed('0.23.1', [{ lines: [must(1, DROP)] }]);
  try {
    const answer = await run(['round', 'T-1'], repo);
    expect(answer.err).toBe('');
    expect(answer.code).toBe(1);
    expect(answer.out).toBe(unreadable(must(1, DROP)));
    const gate = await roundsGate(repo);
    expect(gate.code).toBe(1);
    expect(gate.found.map((f) => [f.line, f.reason])).toEqual([
      [3, 'round 1 at line 3 holds no finding and no "No findings" line'],
      [5, unreadable(must(1, DROP)).split('\n')[1].replace(/^refused: /, '')],
    ]);
  } finally {
    cleanup(repo);
  }
}, 120_000);
