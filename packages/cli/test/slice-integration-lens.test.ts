// GitHub #523 (item 3), the lens half: round 1 of a later slice that changed a file an earlier slice delivered runs the built-in `slice-integration` lens. Its package prints the lens with the earlier slice's criteria,
// `accord record round --lens slice-integration` marks its findings and writes `Lens: slice-integration ran`, and `accord round` and `accord gate done` refuse the round without that line. A ticket claimed before
// SLICE_CHECKS_FROM (0.34.0, mocked below as the running release) and a slice that touches nothing of an earlier slice are asked nothing. Real git in temporary sandboxes.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, REVIEW, reviewText, SLICES } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const YES = 'Safe alone: yes — slice 1 adds the writer and nothing calls it yet';
const HEADING = '### Lens slice-integration (built in)';

/**
 * Slice 1 on the claim branch (it changes `src/a.ts`) with its round 1 recorded and committed, then `slice/T-1/2` cut from its tip. Slice 2 changes `src/a.ts` again when `touch` is true and only adds `src/two.ts` when not.
 * With `second` the round 1 of slice 2 is recorded too (its lines). The checkout is left on slice/T-1/2.
 */
function twoSlices(pin: string, touch: boolean, second?: string[]): string {
  const repo = claimedRepo(pin, {}, SLICES);
  dirs.push(repo);
  const headOne = codeCommit(repo, 'one');
  writeFileSync(join(repo, REVIEW), reviewText([{ lines: ['No findings', YES], head: headOne }], '', true));
  commitMsg(repo, 'T-1 review of slice 1');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  if (touch) writeFiles(repo, { 'src/a.ts': 'export const a = "changed in slice two";\n', 'src/two.ts': 'export const two = 2;\n' });
  else writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  const headTwo = commitMsg(repo, 'feat: slice two');
  if (second !== undefined) {
    writeFileSync(join(repo, REVIEW), reviewText([{ lines: ['No findings', YES], head: headOne }, { lines: second, head: headTwo }], '', true));
    commitMsg(repo, 'T-1 review of slice 2');
  }
  return repo;
}

/** The text of the `## Team lenses` section up to the next `## ` heading; undefined when the package has none. */
const lensesOf = (out: string): string | undefined => {
  const at = out.indexOf('## Team lenses');
  if (at < 0) return undefined;
  const next = out.indexOf('\n## ', at + 1);
  return out.slice(at, next < 0 ? undefined : next);
};

it('risk:regression round 1 of slice 2, which changed slice 1\'s file, prints the slice-integration lens with a routed dispatch and slice 1\'s criteria, and an untouched slice prints none (#523 item 3)', async () => {
  const touched = twoSlices('0.34.0', true);
  const r = await run(['review-package', 'T-1'], touched);
  expect(r.code, r.out + r.err).toBe(0);
  const lenses = lensesOf(r.out);
  expect(lenses, r.out).toBeDefined();
  expect(lenses).toContain(HEADING);
  expect(lenses).toContain('on_finding: block');
  expect(lenses).toMatch(/dispatch accord-reviewer model=\w+ effort=\w+ with lens slice-integration on this package/);
  expect(lenses).toContain('Earlier slices touched');
  // round 1 of slice 1 ran the other lenses already: only this lens is printed again
  expect(lenses).not.toContain('### Lens smell');
  expect(r.out).toContain('slice 1 (not merged yet): src/a.ts — criteria: `@ac-1` export writes a csv');

  const untouched = twoSlices('0.34.0', false);
  const u = await run(['review-package', 'T-1'], untouched);
  expect(u.code, u.out + u.err).toBe(0);
  expect(u.out).not.toContain('slice-integration');
}, 300_000);
