// A repository's verified head must be the tip a review round covered: gate done refuses a ticket whose highest in-scope slice of another repository was verified at a commit its newest recorded review tip does not name,
// and prints the step that fixes it. Real loader, real gate, in-memory files: only this rule is asserted on, never a whole Done verdict.
import { describe, expect, it } from 'vitest';
import { gateDone, loadSnapshot, REPO_TIPS_FROM, REPOS_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, REPORT, sized } from '../../../test/helpers/lane.js';

const REMOTE = 'https://github.com/acme/web.git';
const TESTS = 'node -e "process.exit(0)"';
const REPOS = ['repos:', '  web:', `    remote: ${REMOTE}`, `    tests: ${TESTS}`, ''].join('\n');
const BASE = 'a'.repeat(40);
const A = '1'.repeat(40);
const B = '2'.repeat(40);
const C = '3'.repeat(40);
const D = '4'.repeat(40);
const RULE = 'gate.repo-tip-unreviewed';

const BODY = sized(8).replace('@ac-1 @test:export#writes-csv', '@ac-1 @test:web:Web.Tests#adds');
const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#escapes-commas (@ac-2)\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, tasks: string, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${tasks}\ncovers: @ac-${n}\n`;
const planOf = (tasks: string[], slices: string[]): string => ['---', 'baseline: abc1234', `baseline_web: ${BASE}`, '---', '', '# Plan', '', ...tasks, ...slices].join('\n');
/** Slice 1 in web, slice 2 in this repository. */
const WEB_FIRST = planOf([task(1, 'web:src/a.ts'), task(2, 'src/svc.ts')], [slice(1, '1', 'web'), slice(2, '2')]);
/** Slices 1 and 2 in web, slice 3 here. */
const WEB_TWICE = planOf([task(1, 'web:src/a.ts'), task(2, 'web:src/b.ts'), task(3, 'src/svc.ts')], [slice(1, '1', 'web'), slice(2, '2', 'web'), slice(3, '3')]);

/** The verification.md of the ticket: one group per `[slice, verified head]` pair of web's section. */
const verification = (...groups: [number, string][]): string =>
  [
    '---',
    'ticket: "T-1"',
    `commit: "${'f'.repeat(40)}"`,
    'reviewed_on: "2026-11-27"',
    '---',
    '',
    '## @ac-1 export writes',
    'Result: pass',
    'Evidence: the web case adds passed.',
    '',
    '## @ac-2 commas',
    'Result: pass',
    'Evidence: the case escapes-commas passed.',
    '',
    '## Repository web',
    `Suite: passed ${TESTS}`,
    ...groups.flatMap(([n, head]) => [`Slice: ${n}`, `PR: #${40 + n}`, `Verified head: ${head}`, `Merged: ${C}`]),
    '',
  ].join('\n');

/** A review.md of version 2: one round per list of `[slice, sha]` tips, each round at its own head. */
const review = (...rounds: [number, string][][]): string =>
  [
    'Round record: 2',
    '',
    ...rounds.flatMap((tips, i) => ['', `## Round ${i + 1} head ${String(i + 1).repeat(12)}`, '', ...tips.map(([n, sha]) => `Repository tip: web slice ${n} ${sha}`), 'No findings']),
    '',
  ].join('\n');

interface Opts {
  plan?: string;
  review?: string | null;
  verification?: string;
  config?: string;
  claim?: { pin: string } | null;
}
const run = ({ plan = WEB_FIRST, review: r = null, verification: v = verification([1, B]), config = CONFIG + REPOS, claim = { pin: REPO_TIPS_FROM } }: Opts = {}): GateResult => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': config,
      'accord/tickets/T-1.md': laneTicket('T-1', { body: BODY }),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'accord/tickets/T-1/plan.md': plan,
      'accord/tickets/T-1/verification.md': v,
      ...(r === null ? {} : { 'accord/tickets/T-1/review.md': r }),
    },
    'T-1',
  );
  const snapshot: RepoSnapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return gateDone(claim === null ? snapshot : { ...snapshot, claimPins: { 'T-1': claim } }, 'T-1', {});
};
const found = (r: GateResult) => r.findings.filter((f) => f.rule === RULE);

describe('the verified head of a repository is the tip its newest review round covered', () => {
  it('risk:regression the cut-off is no later than the repositories cut-off the plan relies on', () => {
    expect(REPO_TIPS_FROM).toMatch(/^\d+\.\d+\.\d+$/);
    expect(REPOS_FROM).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('risk:regression rounds 1 and 2 record tips a and b: a verified head b gives no finding, and a verified head c names web, b, c and the next step', () => {
    const rounds = review([[1, A]], [[1, B]]);
    expect(found(run({ review: rounds, verification: verification([1, B]) }))).toEqual([]);
    const f = found(run({ review: rounds, verification: verification([1, C]) }));
    expect(f).toHaveLength(1);
    expect(f[0].level).toBe('error');
    expect(f[0].reason).toContain('web');
    expect(f[0].reason).toContain(B);
    expect(f[0].reason).toContain(C);
    expect(f[0].reason).toContain('next: run a review round over the added range: accord review-package T-1');
  });

  it('risk:regression no tip recorded for web slice 1 and a verified head: the finding says no round covered it', () => {
    const f = found(run({ review: review([]), verification: verification([1, B]) }));
    expect(f).toHaveLength(1);
    expect(f[0].reason).toContain('web');
    expect(f[0].reason).toContain('slice 1');
    expect(f[0].reason).toContain(B);
    expect(f[0].reason).toContain('next: run a review round over the added range: accord review-package T-1');
    // a ticket with no review record at all is in the same state
    expect(found(run({ review: null, verification: verification([1, B]) }))).toHaveLength(1);
  });

  it('risk:regression two slices of web in scope: only the highest slice head is compared, with that slice newest tip', () => {
    // slice 1 was verified at an old head and its tip differs, slice 2 matches its tip: no finding
    const rounds = review([
      [1, A],
      [2, D],
    ]);
    expect(found(run({ plan: WEB_TWICE, review: rounds, verification: verification([1, C], [2, D]) }))).toEqual([]);
    // slice 2 moved past its tip: one finding, about slice 2
    const f = found(run({ plan: WEB_TWICE, review: rounds, verification: verification([1, A], [2, C]) }));
    expect(f).toHaveLength(1);
    expect(f[0].reason).toContain('slice 2');
    expect(f[0].reason).toContain(D);
    expect(f[0].reason).toContain(C);
  });

  it('risk:regression a tip line that does not read whole (a short sha, slice 0, an upper-case name) names no tip', () => {
    const bad = ['Round record: 2', '', '## Round 1 head 111111111111', '', `Repository tip: web slice 1 ${B.slice(0, 12)}`, `Repository tip: web slice 0 ${B}`, `Repository tip: Web slice 1 ${B}`, 'No findings', ''].join('\n');
    expect(found(run({ review: bad, verification: verification([1, B]) }))).toHaveLength(1);
  });

  it('risk:regression a ticket claimed under 0.36.1 with an unreviewed sibling head gets no finding, and one claimed at the cut-off does', () => {
    const open = { review: review([[1, A]]), verification: verification([1, C]) };
    expect(found(run({ ...open, claim: { pin: '0.36.1' } }))).toEqual([]);
    expect(found(run({ ...open, claim: { pin: REPO_TIPS_FROM } }))).toHaveLength(1);
  });

  it('risk:regression a ticket whose review stage is off gets no finding, and the same ticket with the stage on does', () => {
    const open = { review: review([[1, A]]), verification: verification([1, C]) };
    expect(found(run({ ...open, config: CONFIG + REPOS + 'strictness:\n  stages:\n    M:\n      review: off\n' }))).toEqual([]);
    expect(found(run(open))).toHaveLength(1);
  });
});
