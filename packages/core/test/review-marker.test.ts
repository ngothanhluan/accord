// Phase 10.1.1 D-10 (amended: `head=`), D-12, D-13: the accord-review marker and the round reading over GitHub's reviews JSON.
import { describe, expect, it } from 'vitest';
import { formatMarker, parseMarker, reviewRounds, staleMarkerHead } from '../src/index.js';

const H1 = '1'.repeat(40);
const H2 = '2'.repeat(40);
const C1 = 'a'.repeat(40);
const C2 = 'b'.repeat(40);
const C3 = 'c'.repeat(40);

function review(body: unknown, commit: unknown, at: string, login = 'octo'): Record<string, unknown> {
  return { body, commit_id: commit, submitted_at: at, user: { login } };
}

describe('formatMarker and parseMarker', () => {
  it('risk:parsing the printed line reads back, among other lines, with and without a head (D-10)', () => {
    expect(formatMarker(2, H1)).toBe(`<!-- accord-review: round=2 head=${H1} -->`);
    expect(parseMarker(`Findings\n\n${formatMarker(2, H1)}\nmore text\r\n`)).toEqual({ round: 2, head: H1 });
    expect(parseMarker('<!-- accord-review: round=1 -->')).toEqual({ round: 1 });
    expect(parseMarker(`  ${formatMarker(7, 'f'.repeat(64))}\r\n`)).toEqual({ round: 7, head: 'f'.repeat(64) });
    expect(parseMarker('<!-- accord-review: round=123456789 -->')).toEqual({ round: 123456789 });
  });

  it('risk:security every other form is no marker, and the first of two marker lines counts (D-10, T-10.1.1-07)', () => {
    const none = [
      '<!-- accord-review: round=0 -->',
      '<!-- accord-review: round=01 -->',
      '<!-- accord-review: round=1x -->',
      '<!-- accord-review: round=1234567890 -->',
      '<!-- accord-review: round=-1 -->',
      '<!-- accord-review: round=1 head=XYZ -->',
      `<!-- accord-review: round=1 head=${'A'.repeat(40)} -->`,
      `<!-- accord-review: round=1 head=${'a'.repeat(41)} -->`,
      `<!-- accord-review: round=1 head=${'a'.repeat(39)} -->`,
      `<!-- accord-review: head=${H1} round=1 -->`,
      `<!-- accord-review: round=1 head=${H1} extra -->`,
      '<!--accord-review: round=1 -->',
      '<!-- accord-review: round=1 --> trailing',
      'text <!-- accord-review: round=1 -->',
      '> <!-- accord-review: round=1 -->',
      '',
      'no marker here',
    ];
    for (const body of none) expect(parseMarker(body), body).toBeUndefined();
    expect(parseMarker(`<!-- accord-review: round=1 -->\n<!-- accord-review: round=5 head=${H2} -->`)).toEqual({ round: 1 });
  });

  it('risk:parsing formatMarker refuses what parseMarker would not read back (D-10)', () => {
    expect(() => formatMarker(0, H1)).toThrow();
    expect(() => formatMarker(1.5, H1)).toThrow();
    expect(() => formatMarker(1, 'abc')).toThrow();
  });
});

describe('reviewRounds', () => {
  const r1 = review(formatMarker(1, H1), C1, '2026-12-01T10:00:00Z', 'alice');
  const r2 = review(`body\n<!-- accord-review: round=2 -->`, C2, '2026-12-02T10:00:00Z', 'bob');
  const r3 = review(formatMarker(3, H2), C3, '2026-12-03T10:00:00Z', 'carol');

  it('risk:parsing the --slurp form and the flat form give the same reading (D-10, D-12)', () => {
    const slurp = reviewRounds([[r1, r2], [r3]]);
    expect(reviewRounds([r1, r2, r3])).toEqual(slurp);
    expect(slurp.skipped).toEqual([]);
    expect(slurp.next).toBe(4);
    expect(slurp.counted.map((c) => [c.login, c.commitId, c.round, c.head])).toEqual([
      ['alice', C1, 1, H1],
      ['bob', C2, 2, undefined],
      ['carol', C3, 3, H2],
    ]);
    expect(slurp.counted[0]!.submittedAt).toBe('2026-12-01T10:00:00Z');
    expect(slurp.last?.login).toBe('carol');
    expect(slurp.base).toBe(H2);
  });

  it('risk:parsing an unmarked review is not counted; no counted review gives round 1 and no base (D-10)', () => {
    const none = reviewRounds([[review('looks good', C1, '2026-12-01T10:00:00Z'), review('', C2, '2026-12-01T11:00:00Z')]]);
    expect(none).toEqual({ counted: [], next: 1, skipped: [] });
    expect(reviewRounds([]).next).toBe(1);
    expect(reviewRounds([[]]).next).toBe(1);
  });

  it('risk:parsing a marker without head falls back to the commit_id as the base (D-12 amended)', () => {
    const r = reviewRounds([r2]);
    expect(r.last?.commitId).toBe(C2);
    expect(r.base).toBe(C2);
    expect(r.next).toBe(2);
  });

  it('risk:security whoever posted a marked review is counted and keeps the login (D-10 Ruling, D-13)', () => {
    const stranger = review(formatMarker(1, H1), C1, '2026-12-04T10:00:00Z', 'someone-else');
    const r = reviewRounds([r1, stranger]);
    expect(r.counted.map((c) => c.login)).toEqual(['alice', 'someone-else']);
    expect(r.next).toBe(3);
    expect(r.last?.login).toBe('someone-else');
  });

  it('risk:security the count decides next, never the round a marker claims (D-13, T-10.1.1-07)', () => {
    const forged = review('<!-- accord-review: round=9 -->', C1, '2026-12-01T10:00:00Z', 'mallory');
    const r = reviewRounds([forged]);
    expect(r.next).toBe(2);
    expect(r.counted[0]!.round).toBe(9); // kept for display only
  });

  it('risk:parsing last is the latest submitted_at, ties go to the later one in the input (D-12)', () => {
    const early = review(formatMarker(1, H1), C1, '2026-12-05T10:00:00Z', 'first-listed');
    const late = review(formatMarker(2, H2), C2, '2026-12-01T10:00:00Z', 'second-listed');
    expect(reviewRounds([early, late]).last?.login).toBe('first-listed');
    const tieA = review(formatMarker(1, H1), C1, '2026-12-05T10:00:00Z', 'a');
    const tieB = review(formatMarker(2, H2), C2, '2026-12-05T10:00:00Z', 'b');
    expect(reviewRounds([tieA, tieB]).last?.login).toBe('b');
    expect(reviewRounds([tieB, tieA]).last?.login).toBe('a');
    expect(reviewRounds([tieA, tieB]).base).toBe(H2);
  });

  it('risk:parsing a review without a usable commit_id or body is listed in skipped, never counted, never a throw (D-10)', () => {
    const missing = { body: formatMarker(1, H1), submitted_at: '2026-12-01T10:00:00Z', user: { login: 'x' } };
    const nonHex = review(formatMarker(1, H1), 'not-a-sha', '2026-12-01T10:00:00Z');
    const short = review(formatMarker(1, H1), 'abc123', '2026-12-01T10:00:00Z');
    const badBody = review(42, C1, '2026-12-01T10:00:00Z');
    const nullBody = review(null, C1, '2026-12-01T10:00:00Z');
    const r = reviewRounds([missing, nonHex, short, badBody, nullBody, 'text', null, r1]);
    expect(r.counted.map((c) => c.login)).toEqual(['alice']);
    expect(r.next).toBe(2);
    expect(r.skipped).toHaveLength(7);
    expect(r.skipped[0]).toBe('review 1: commit_id is missing or not a commit hash');
    expect(r.skipped[3]).toBe('review 4: body is not a string');
    expect(r.skipped[5]).toBe('review 6: not an object');
  });

  it('risk:parsing a value that is not an array gives round 1 and one reason, never a throw (D-10)', () => {
    for (const value of [undefined, null, 'x', 5, { message: 'Not Found' }]) {
      expect(reviewRounds(value), String(value)).toEqual({ counted: [], next: 1, skipped: ['the reviews value is not an array'] });
    }
  });

  it('risk:security a PENDING or DISMISSED marked review is not counted and is listed in skipped with its state (review WR-03)', () => {
    const pending = { ...review(formatMarker(1, H2), C2, '', 'mallory'), state: 'PENDING' };
    const dismissed = { ...review(formatMarker(2, H2), C3, '2026-12-04T10:00:00Z', 'bob'), state: 'DISMISSED' };
    const r = reviewRounds([r1, pending, dismissed]);
    expect(r.counted.map((c) => c.login)).toEqual(['alice']);
    expect(r.next).toBe(2);
    expect(r.base).toBe(H1);
    expect(r.skipped).toEqual(['review 2: PENDING', 'review 3: DISMISSED']);
    // every other state, or none, still counts
    for (const state of ['COMMENTED', 'APPROVED', 'CHANGES_REQUESTED', undefined]) {
      expect(reviewRounds([{ ...r1, state }]).next, String(state)).toBe(2);
    }
  });

  it('risk:parsing a missing login and a missing time are kept readable (D-12)', () => {
    const r = reviewRounds([{ body: formatMarker(1, H1), commit_id: C1, user: null }]);
    expect(r.counted[0]).toMatchObject({ login: '(unknown)', commitId: C1, submittedAt: '', round: 1, head: H1 });
  });
});

describe('reviewRounds with an ancestor probe', () => {
  const spy = (answer: boolean | undefined): { probe: (head: string, commit: string) => boolean | undefined; calls: string[][] } => {
    const calls: string[][] = [];
    return {
      calls,
      probe: (head, commit) => {
        calls.push([head, commit]);
        return answer;
      },
    };
  };
  const stray = review(formatMarker(1, H1), C2, '2026-12-01T10:00:00Z', 'mallory');
  const own = review(formatMarker(1, C1), C1, '2026-12-02T10:00:00Z', 'alice');

  it('risk:security a probe answering false skips the review with its reason and leaves next at the count of the others (RVT-01)', () => {
    const s = spy(false);
    const r = reviewRounds([stray, own], { ancestor: s.probe });
    expect(r.skipped).toEqual([`review 1: marker head ${H1.slice(0, 7)} is not an ancestor of the reviewed commit ${C2.slice(0, 7)}`]);
    expect(r.counted.map((c) => c.login)).toEqual(['alice']);
    expect(r.next).toBe(2);
    expect(r.base).toBe(C1);
    expect(s.calls).toEqual([[H1, C2]]);
  });

  it('risk:regression a probe answering true or undefined counts the review, so a clone missing a commit never loses a round (RVT-01)', () => {
    for (const answer of [true, undefined]) {
      const r = reviewRounds([stray], { ancestor: spy(answer).probe });
      expect(r.counted.map((c) => c.login), String(answer)).toEqual(['mallory']);
      expect(r.skipped, String(answer)).toEqual([]);
      expect(r.next, String(answer)).toBe(2);
    }
  });

  it('risk:regression a head equal to the commit (also with an upper-case commit_id) and a marker without head never call the probe (RVT-01)', () => {
    const s = spy(false);
    const upper = review(formatMarker(1, C3), C3.toUpperCase(), '2026-12-03T10:00:00Z', 'carol');
    const older = review('<!-- accord-review: round=1 -->', C2, '2026-12-04T10:00:00Z', 'bob');
    const r = reviewRounds([own, upper, older], { ancestor: s.probe });
    expect(r.counted.map((c) => c.login)).toEqual(['alice', 'carol', 'bob']);
    expect(r.skipped).toEqual([]);
    expect(s.calls).toEqual([]);
  });

  it('risk:regression a 64-hex head and commit go through the probe like 40-hex ones (RVT-01)', () => {
    const head = '3'.repeat(64);
    const commit = '4'.repeat(64);
    const s = spy(false);
    const r = reviewRounds([review(formatMarker(1, head), commit, '2026-12-01T10:00:00Z')], { ancestor: s.probe });
    expect(s.calls).toEqual([[head, commit]]);
    expect(r.skipped).toEqual([`review 1: marker head ${head.slice(0, 7)} is not an ancestor of the reviewed commit ${commit.slice(0, 7)}`]);
    expect(r.next).toBe(1);
  });

  it('risk:regression without the option every marked review counts as before, and an empty list gives round 1 (RVT-01)', () => {
    expect(reviewRounds([stray])).toEqual(reviewRounds([stray], {}));
    expect(reviewRounds([stray]).counted).toHaveLength(1);
    expect(reviewRounds([], { ancestor: spy(false).probe }).next).toBe(1);
  });

  it('risk:security staleMarkerHead is true only for a differing head and a probe answering exactly false (RVT-01)', () => {
    const no = (): boolean => false;
    expect(staleMarkerHead(H1, C2, no)).toBe(true);
    expect(staleMarkerHead(H1, C2, () => true)).toBe(false);
    expect(staleMarkerHead(H1, C2, () => undefined)).toBe(false);
    expect(staleMarkerHead(C2, C2, no)).toBe(false);
    expect(staleMarkerHead(undefined, C2, no)).toBe(false);
    expect(staleMarkerHead(H1, C2, undefined)).toBe(false);
  });
});
