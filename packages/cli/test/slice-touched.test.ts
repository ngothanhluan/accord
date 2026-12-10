// GitHub #523 (item 3): a later slice that changes a file an earlier slice delivered is named in the later slice's review package, as `## Earlier slices touched`, with `not merged yet` while the earlier slice's branch is not
// in the default branch. A ticket claimed before SLICE_CHECKS_FROM (0.34.0, mocked below as the running release) gets nothing. Real git in temporary sandboxes.
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, SLICES } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const HEADING = '## Earlier slices touched';

/** The text of the section up to the next `## ` heading; undefined when the package has none. */
const section = (out: string): string | undefined => {
  const at = out.indexOf(HEADING);
  if (at < 0) return undefined;
  const next = out.indexOf('\n## ', at + 1);
  return out.slice(at, next < 0 ? undefined : next).trimEnd();
};

/**
 * Two slices of T-1: slice 1 on the claim branch changes `src/a.ts`; `slice/T-1/2` is cut at its tip, adds `src/two.ts` and then runs `more` (the commits of slice 2 after that). The checkout is left on slice/T-1/2; the
 * default branch is the local main, which holds neither slice.
 */
function twoSlices(pin: string, more: (repo: string) => void = () => undefined): string {
  const repo = claimedRepo(pin, {}, SLICES);
  dirs.push(repo);
  codeCommit(repo, 'one');
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  writeFiles(repo, { 'src/two.ts': 'export const two = 2;\n' });
  commitMsg(repo, 'feat: slice two');
  more(repo);
  return repo;
}

it("risk:regression a slice that changes a file slice 1 delivered prints `## Earlier slices touched` with `slice 1 (not merged yet): <file>` in its review package (#523 item 3)", async () => {
  const repo = twoSlices('0.34.0', (r) => {
    writeFiles(r, { 'src/a.ts': 'export const a = "fixed in slice two";\n' });
    commitMsg(r, 'fix: slice one code, on slice two');
  });
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const text = section(r.out);
  expect(text, r.out).toBeDefined();
  expect(text?.split('\n')[2]).toBe('slice 1 (not merged yet): src/a.ts');
  expect(text).toContain('a warning only');
  expect(text).toContain('belongs on its branch, merged forward');
  expect(text).toContain("this slice's verify judges those slices' criteria again");
  // the section follows the Rulings section
  expect(r.out.indexOf(HEADING)).toBeGreaterThan(r.out.indexOf('## Rulings that name a file'));
}, 300_000);

it('risk:regression a slice that changes no file of slice 1 has no `## Earlier slices touched` section, and neither has slice 1 itself (#523 item 3)', async () => {
  const repo = twoSlices('0.34.0');
  const second = await run(['review-package', 'T-1'], repo);
  expect(second.code, second.out + second.err).toBe(0);
  expect(section(second.out), second.out).toBeUndefined();
  gitRun(repo, 'switch', '-q', 't/T-1');
  const first = await run(['review-package', 'T-1'], repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(section(first.out)).toBeUndefined();
}, 300_000);
