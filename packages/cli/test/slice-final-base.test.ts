// Phase 17 plan 17-01 (Research Open Question 3): can a slice before the last run a final review with `--base <slice start>`? slices.md step 2 says to pass it; review-package.ts accepts --base on a version 2
// record only as the plan's baseline. These cases pin what the code answers on a three-slice ticket; 17-04 keys the adversarial lens to the review this settles. Real git in temporary sandboxes.
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const SLICES = ['## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 2', 'covers: @ac-2', ''].join('\n');

interface Box {
  repo: string;
  /** The fixture commit the plan's baseline names. */
  base: string;
  /** The tip of t/T-1 (slice 1's last commit, and where slice 2 starts). */
  one: string;
  /** The tip of slice/T-1/2 (slice 2's last commit). */
  two: string;
}

/**
 * T-1 with a plan of three slices (baseline = the fixture commit), as slice-review-base.test.ts builds it (the helper is copied, as the repository's tests do): t/T-1 holds the claim, the plan and src/one.ts;
 * slice/T-1/2 is cut at its tip and adds src/two.ts; slice/T-1/3 is cut at that and adds src/three.ts. The checkout is left on slice/T-1/2 and origin/main names the fixture commit.
 */
function sandbox(): Box {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1') });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('baseline: abc1234', `baseline: ${base}`) + SLICES });
  commitMsg(repo, 'plan: T-1');
  writeFiles(repo, { 'src/one.ts': 'export const one = 1;\n' });
  const one = commitMsg(repo, 'feat: slice one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  const two = commitMsg(repo, 'feat: slice two');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/3');
  writeFiles(repo, { 'src/three.ts': 'export const three = 3;\n' });
  commitMsg(repo, 'feat: slice three');
  gitRun(repo, 'switch', '-q', 'slice/T-1/2');
  return { repo, base, one, two };
}

const firstLine = (s: string): string => s.split('\n').find((l) => l.trim() !== '') ?? '';

/** A version 2 review.md of one cycle: each round's head, its mark and a closing security line; `tail` follows the last round. */
const review = (rounds: { head: string; final?: boolean }[], tail: string): string =>
  'Round record: 2\n\n' + rounds.map((r, i) => `## Round ${i + 1} head ${r.head}${r.final === true ? ' (final review)' : ''}\n\nNo findings\n\nSecurity: no pattern matched\n`).join('\n') + tail;

it("risk:regression OQ3 case A: on slice 2 of a three-slice ticket whose review record holds slice 1's round, --base <slice 2 start> is refused as not the plan's baseline", async () => {
  const { repo, base, one } = sandbox();
  writeFiles(repo, { 'accord/tickets/T-1/review.md': review([{ head: one }], '\nverdict: converged\n') });
  commitMsg(repo, 'review: slice 1 round 1');
  const given = await run(['review-package', 'T-1', '--base', one], repo);
  expect(given.code, given.out + given.err).toBe(2);
  expect(given.out).toBe('');
  expect(firstLine(given.err)).toBe(`in a version 2 review record every loop round is built from the last round's head; --base is accepted only for the final review, as the plan's baseline: ${base}`);
}, 120_000);

it('risk:regression OQ3 case B: the same record with --base <plan baseline> is accepted, and the package reads the whole ticket from the baseline', async () => {
  const { repo, base, one } = sandbox();
  writeFiles(repo, { 'accord/tickets/T-1/review.md': review([{ head: one }], '\nverdict: converged\n') });
  commitMsg(repo, 'review: slice 1 round 1');
  const given = await run(['review-package', 'T-1', '--base', base], repo);
  expect(given.code, given.out + given.err).toBe(0);
  expect(firstLine(given.out)).toBe(`# Review package: T-1 (${base}...HEAD)`);
  expect(given.out).toContain('src/one.ts');
  expect(given.out).toContain('src/two.ts');
}, 120_000);

it('risk:regression OQ3 case C: a cycle that holds a second (final review) round, one per slice, is refused by the once-per-stretch rule', async () => {
  const { repo, one, two } = sandbox();
  writeFiles(repo, { 'accord/tickets/T-1/review.md': review([{ head: one, final: true }, { head: two, final: true }], '\nverdict: converged\n') });
  commitMsg(repo, 'review: two final reviews');
  const next = await run(['round', 'T-1'], repo);
  expect(next.code, next.out + next.err).toBe(1);
  expect(firstLine(next.out)).toBe(
    "refused: line 9: round 2 of cycle 1 is headed (final review), but a final review is the last round of its stretch or the one before it, once per stretch; a stretch ends at the cycle's last round or at a round an owner allowance names",
  );
}, 120_000);
