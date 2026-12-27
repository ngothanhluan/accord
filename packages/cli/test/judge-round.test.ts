// Phase 10 D-11, 10-ac-15, 10-ac-11: `accord round <id>`, `accord brief <id> --fix` and `accord gate done <id>` for the judge before a review fix, on real git. A review finding written
// `dropped by judge: <path>:<line> "<evidence>"` whose place exists is closed and gets no executor; a new Must or Should with no judge verdict is refused before the next round, the fix brief and Done; a dropped data-loss or
// security finding waits for the owner. A ticket claimed under 0.23.1 needs no verdict and reads no dropped state, and answers as b4477211 did.
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, run } from './helpers/repo.js';
import { must, reviewed, should } from './helpers/review-budget.js';

const WHY = 'the caller trims the input first';
const DROP = `dropped by judge: src/a.ts:1 "${WHY}"`;
const GONE = `dropped by judge: src/a.ts:99 "${WHY}"`;
const HOLDS = 'judge: holds';
const VERBS = 'a fresh accord-judge checks each new Must or Should before any fix';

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

/** A findings file outside the repository, as a skill writes it, for `accord brief --fix`. */
function findingsFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'accord-findings-')), 'findings.md');
  writeFileSync(file, '1. src/a.ts:1 - the comma is not quoted.\n');
  return file;
}

it('risk:regression a new Must or Should with no judge verdict is refused by accord round, accord brief --fix and gate done, each naming the finding (10-ac-15, D-11)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1, 'open')] }], { unjudged: true });
  try {
    const answer = await run(['round', 'T-1'], repo);
    expect(answer.code).toBe(1);
    expect(answer.out).toBe(`refused: 1.1 needs a verdict: ${VERBS}\n`);
    expect(answer.out).not.toContain('(D-');
    const brief = await run(['brief', 'T-1', '--fix', findingsFile()], repo);
    expect(brief.code).toBe(2);
    expect(brief.err).toContain(`1.1 needs a verdict: ${VERBS}`);
    expect(brief.out).toBe('');
    expect(existsSync(join(repo, '.accord-reports', 'T-1'))).toBe(false);
    const gate = await roundsGate(repo);
    expect(gate.code).toBe(1);
    expect(gate.found.map((f) => f.reason)).toEqual([`1.1 needs a verdict: ${VERBS}`]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a finding the judge found unclear is fixed as before: accord brief --fix builds the brief and accord round goes on (10-ac-15, D-11)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1, 'open', 'judge: unclear')] }]);
  try {
    const answer = await run(['round', 'T-1'], repo);
    expect(answer.err).toBe('');
    expect(answer.code).toBe(0);
    expect(answer.out).toContain('Round: 2 of 3\n');
    const brief = await run(['brief', 'T-1', '--fix', findingsFile()], repo);
    expect(brief.err).toBe('');
    expect(brief.code).toBe(0);
    expect(brief.out).toContain('## Findings');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a carried finding and one answered ambiguous need no verdict, and a new finding of a re-review round does (10-ac-15, D-11)', async () => {
  const reread = [{ lines: [should(1, 'open', HOLDS), should(2, 'open', HOLDS)] }];
  const exempt = reviewed('0.24.0', [...reread, { lines: [should(1, 'open', 'carried from 1.1'), should(2, 'ambiguous ac-2: built "the count excludes drafts"')] }], { unjudged: true });
  const fresh = reviewed('0.24.0', [...reread, { lines: [should(1, 'open', 'carried from 1.1'), should(2, 'open')] }], { unjudged: true });
  try {
    const ok = await run(['round', 'T-1'], exempt);
    expect(ok.err).toBe('');
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('Round: 3 of 3\n');
    const refused = await run(['round', 'T-1'], fresh);
    expect(refused.code).toBe(1);
    expect(refused.out).toBe(`refused: 2.2 needs a verdict: ${VERBS}\n`);
  } finally {
    cleanup(exempt);
    cleanup(fresh);
  }
}, 120_000);

it('risk:security a data-loss or security finding the judge dropped stops accord round and refuses gate done until the owner words are on its line (10-ac-15, D-11, T-10-11)', async () => {
  for (const risk of ['risk: data-loss', 'risk: security']) {
    const waits = reviewed('0.24.0', [{ lines: [must(1, DROP, risk)] }]);
    const answered = reviewed('0.24.0', [{ lines: [must(1, DROP, risk, 'owner: "keep the guard, the export is a copy"')] }]);
    try {
      const stop = await run(['round', 'T-1'], waits);
      expect(stop.code, risk).toBe(1);
      expect(stop.out.startsWith('stop: report to owner\n'), risk).toBe(true);
      expect(stop.out, risk).toContain('1.1 was dropped by the judge');
      expect(stop.out, risk).toContain('it waits for the owner');
      const gate = await roundsGate(waits);
      expect(gate.code, risk).toBe(1);
      expect(gate.found.map((f) => f.reason).join('\n'), risk).toContain('waits for the owner');
      const next = await run(['round', 'T-1'], answered);
      expect(next.err, risk).toBe('');
      expect(next.code, risk).toBe(0);
      expect((await roundsGate(answered)).found, risk).toEqual([]);
    } finally {
      cleanup(waits);
      cleanup(answered);
    }
  }
}, 240_000);

it('risk:regression a lane S ticket needs no verdict from accord round or gate done (10-ac-15, D-11)', async () => {
  const repo = reviewed('0.24.0', [{ lines: [should(1, 'open')] }], { unjudged: true, extra: { 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }) } });
  try {
    // a lane S round has its own scope facts, so accord round may refuse for another reason; it never asks for the judge
    expect((await run(['round', 'T-1'], repo)).out).not.toContain('needs a verdict');
    expect((await roundsGate(repo)).found).toEqual([]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the unmarked round 1 finding of a ticket claimed under 0.23.1 gets b4477211 answers from accord round, accord brief --fix and gate done (10-ac-11, D-11)', async () => {
  const repo = reviewed('0.23.1', [{ lines: [should(1, 'open')] }]);
  const marked = reviewed('0.23.1', [{ lines: [should(1, 'open', HOLDS)] }]);
  try {
    const answer = await run(['round', 'T-1'], repo);
    expect(answer.err).toBe('');
    expect(answer.code).toBe(0);
    expect(answer.out).toBe('Round: 2 of 5\nCycle: 1\nFix executor model: sonnet\n');
    const brief = await run(['brief', 'T-1', '--fix', findingsFile()], repo);
    expect(brief.err).toBe('');
    expect(brief.code).toBe(0);
    expect(brief.out).toContain('## Findings');
    expect((await roundsGate(repo)).found).toEqual([]);
    // the judge's mark is no mark under 0.23.1: the line is one accord cannot read, as it was
    expect((await run(['round', 'T-1'], marked)).out).toBe(unreadable(should(1, 'open', HOLDS)));
  } finally {
    cleanup(repo);
    cleanup(marked);
  }
}, 180_000);
