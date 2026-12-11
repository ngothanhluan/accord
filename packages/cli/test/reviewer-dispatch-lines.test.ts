// GitHub #520 (second clause of the reviewer-model request): every reviewer dispatch line `accord review-package` prints names the model and effort to dispatch with, resolved by reviewerRoute from the ticket's lane,
// the package's lens and the package's triggers. A ticket claimed at or after REVIEWER_ROUTE_FROM (0.34.0, mocked below as the running release) gets the `reviewer:` / `final reviewer:` line after `file:` and `size:` and the
// pair in each lens line; an older claim gets today's text byte for byte. Real git in temporary sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, finalReviewRepo } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/**
 * The config of the running release with `extra` lines after it, left in the working tree: the commands read the working copy, and a committed change to accord/config.yml would itself be a security trigger
 * (`security-config`) of every package.
 */
function configure(repo: string, extra: string): void {
  writeFiles(repo, { 'accord/config.yml': CONFIG + extra });
}

const LANE_L = 'models:\n  reviewer:\n    lane:\n      L: { model: opus }\n  reviewer.final:\n    lane:\n      L: { model: opus }\n';
const read = (repo: string, name: string): string => readFileSync(join(repo, '.accord-reports', 'T-1', name), 'utf8');
/** The lines of a `review-package --out` answer that come after `file:` and `size:`/`split:`. */
const tail = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('reviewer: ') || l.startsWith('final reviewer: '));

/** A lane `lane` ticket claimed at `pin`, one code commit, `extra` configuration. */
function roundOne(pin: string, lane: string, extra: string, files: Record<string, string> = {}): string {
  const repo = claimedRepo(pin, { 'accord/tickets/T-1.md': laneTicket('T-1', { lane }) });
  dirs.push(repo);
  codeCommit(repo, 'one');
  if (Object.keys(files).length > 0) {
    writeFiles(repo, files);
    commitMsg(repo, 'more code');
  }
  configure(repo, extra);
  return repo;
}

it('risk:calculation a lane L ticket claimed at 0.34.0 prints the reviewer line after file: and size:, and the smell block names the same pair (D-06)', async () => {
  const repo = roundOne('0.34.0', 'L', LANE_L);
  const r = await run(['review-package', 'T-1', '--out', 'p.md'], repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  const lines = r.out.split('\n').filter((l) => l !== '');
  expect(lines[lines.length - 1]).toBe('reviewer: dispatch accord-reviewer model=opus effort=medium');
  expect(lines.findIndex((l) => l.startsWith('size: '))).toBeLessThan(lines.indexOf('reviewer: dispatch accord-reviewer model=opus effort=medium'));
  expect(lines.findIndex((l) => l.startsWith('file: '))).toBeLessThan(lines.findIndex((l) => l.startsWith('size: ')));
  expect(tail(r.out)).toEqual(['reviewer: dispatch accord-reviewer model=opus effort=medium']);
  expect(read(repo, 'p.md')).toContain('on_finding: block; on every lane M, L or P ticket; dispatch accord-reviewer model=opus effort=medium with lens smell and the checklist below');
}, 180_000);

it('risk:calculation the final package prints final reviewer: with models.reviewer.final.lane.L and keeps the adversarial pair', async () => {
  const b = finalReviewRepo('0.34.0', 'L');
  dirs.push(b.repo);
  configure(b.repo, LANE_L);
  const r = await run(['review-package', 'T-1', '--base', b.baseline, '--out', 'final.md'], b.repo);
  expect(r.err).toBe('');
  expect(r.code, r.out).toBe(0);
  expect(tail(r.out)).toEqual(['final reviewer: dispatch accord-final-reviewer model=opus effort=medium']);
  const text = read(b.repo, 'final.md');
  expect(text).toContain('dispatch accord-reviewer model=opus effort=medium with lens smell');
  expect(text).toContain('dispatch accord-reviewer model=opus effort=high with lens adversarial');
}, 240_000);

it('risk:calculation a sensitive trigger key wins over the lane key when a changed path is under sensitive:, and does nothing when none is', async () => {
  const extra = 'sensitive:\n  auth: [src/auth/]\nmodels:\n  reviewer:\n    lane:\n      L: { model: haiku }\n    trigger:\n      sensitive: { model: opus, effort: high }\n';
  const hit = roundOne('0.34.0', 'L', extra, { 'src/auth/login.ts': 'export const login = 1;\n' });
  const r = await run(['review-package', 'T-1', '--out', 'p.md'], hit);
  expect(r.code, r.err).toBe(0);
  expect(tail(r.out)).toEqual(['reviewer: dispatch accord-reviewer model=opus effort=high']);
  expect(read(hit, 'p.md')).toContain('dispatch accord-reviewer model=opus effort=high with lens smell');

  const miss = roundOne('0.34.0', 'L', extra, { 'src/other/login.ts': 'export const login = 1;\n' });
  const m = await run(['review-package', 'T-1', '--out', 'p.md'], miss);
  expect(tail(m.out)).toEqual(['reviewer: dispatch accord-reviewer model=haiku effort=medium']);
}, 240_000);

it('risk:fail-open a branch that deletes a sensitive entry from its config.yml still gets the sensitive trigger key for a path the base config listed', async () => {
  const keys = 'models:\n  reviewer:\n    lane:\n      L: { model: haiku }\n    trigger:\n      sensitive: { model: opus, effort: high }\n';
  const repo = claimedRepo('0.34.0', { 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'L' }), 'accord/config.yml': pinned('0.34.0') + 'sensitive:\n  auth: [src/auth/]\n' });
  dirs.push(repo);
  codeCommit(repo, 'one');
  writeFiles(repo, { 'src/auth/login.ts': 'export const login = 1;\n' });
  commitMsg(repo, 'more code');
  configure(repo, keys); // the working config lists no sensitive entry at all
  const r = await run(['review-package', 'T-1', '--out', 'p.md'], repo);
  expect(r.code, r.err).toBe(0);
  expect(tail(r.out)).toEqual(['reviewer: dispatch accord-reviewer model=opus effort=high']);
}, 240_000);

it('risk:calculation a security trigger in the package applies the trigger.security key, in the loop package and in the security package', async () => {
  const extra = 'models:\n  reviewer:\n    lane:\n      L: { model: haiku }\n    trigger:\n      security: { model: opus, effort: max }\n';
  const repo = roundOne('0.34.0', 'L', extra, { 'src/run.ts': "import { execFileSync } from 'node:child_process';\nexport const list = () => execFileSync('ls');\n" });
  const loop = await run(['review-package', 'T-1', '--out', 'p.md'], repo);
  expect(loop.code, loop.err).toBe(0);
  expect(read(repo, 'p.md')).toContain('## Security triggers\n\nsrc/run.ts:');
  const sec = await run(['review-package', 'T-1', '--security', '--out', 's.md'], repo);
  expect(sec.code, sec.err).toBe(0);
  expect(tail(loop.out)).toEqual(['reviewer: dispatch accord-reviewer model=opus effort=max']);
  expect(tail(sec.out)).toEqual(['reviewer: dispatch accord-reviewer model=opus effort=max']);

  // no trigger in the package: the lane key
  const quiet = roundOne('0.34.0', 'L', extra);
  const q = await run(['review-package', 'T-1', '--out', 'p.md'], quiet);
  expect(read(quiet, 'p.md')).toContain('## Security triggers\n\n(none: no pattern matched)');
  expect(tail(q.out)).toEqual(['reviewer: dispatch accord-reviewer model=haiku effort=medium']);
}, 240_000);

it('risk:calculation a lens package names its lens and prints its own reviewer line; a lens key for that lens applies', async () => {
  const extra = 'models:\n  reviewer:\n    lane:\n      L: { model: haiku }\n    lens:\n      smell: { model: opus, effort: low }\n';
  const repo = roundOne('0.34.0', 'L', extra);
  const first = (await run(['review-package', 'T-1'], repo)).out;
  const head = /Head: (\S+)/.exec(first)?.[1] ?? '';
  expect(head).not.toBe('');
  // the round that printed the smell lens, recorded
  const { REVIEW, roundOneText } = await import('./helpers/review-budget.js');
  writeFiles(repo, { [REVIEW]: roundOneText(head.length > 0 ? head : '') });
  commitMsg(repo, 'round 1');
  const r = await run(['review-package', 'T-1', '--lens', 'smell', '--round', '1', '--out', 'lens-smell.md'], repo);
  expect(r.code, r.err + r.out).toBe(0);
  expect(tail(r.out)).toEqual(['reviewer: dispatch accord-reviewer model=opus effort=low']);
  expect(read(repo, 'lens-smell.md')).toContain('dispatch accord-reviewer model=opus effort=low with lens smell');
}, 240_000);

it('risk:calculation a model the dispatch cannot name prints the as-configured sentence in the line and in the lens block', async () => {
  const repo = roundOne('0.34.0', 'L', 'models:\n  reviewer: { model: claude-opus-4-5 }\n');
  const r = await run(['review-package', 'T-1', '--out', 'p.md'], repo);
  expect(tail(r.out)).toEqual(['reviewer: dispatch accord-reviewer as configured, since its model cannot be named in a dispatch']);
  expect(read(repo, 'p.md')).toContain('dispatch accord-reviewer as configured, since its model cannot be named in a dispatch with lens smell');
}, 180_000);

it('risk:regression a ticket claimed at 0.33.1 prints no reviewer line and today\'s smell line, whatever the keys say', async () => {
  const repo = roundOne('0.33.1', 'L', LANE_L);
  const r = await run(['review-package', 'T-1', '--out', 'p.md'], repo);
  expect(r.code, r.err).toBe(0);
  expect(tail(r.out)).toEqual([]);
  expect(read(repo, 'p.md')).toContain('on_finding: block; on every lane M, L or P ticket; dispatch accord-reviewer with lens smell and the checklist below');
  expect(read(repo, 'p.md')).not.toContain('model=');
}, 180_000);

it('risk:calculation a lane M ticket with no key prints the reviewer default pair', async () => {
  const m = roundOne('0.34.0', 'M', '');
  const r = await run(['review-package', 'T-1', '--out', 'p.md'], m);
  expect(tail(r.out)).toEqual(['reviewer: dispatch accord-reviewer model=sonnet effort=medium']);
}, 180_000);

it('risk:calculation the refusal of accord round for a lens the round did not record names the pair the package line named for that round (sensitive path)', async () => {
  const extra = 'sensitive:\n  auth: [src/auth/]\nmodels:\n  reviewer:\n    lane:\n      L: { model: haiku }\n    trigger:\n      sensitive: { model: opus, effort: high }\n';
  const repo = roundOne('0.34.0', 'L', extra, { 'src/auth/login.ts': 'export const login = 1;\n' });
  // round 1's package, then the round recorded without the lens its package printed
  const pkg = await run(['review-package', 'T-1', '--out', 'p.md'], repo);
  expect(tail(pkg.out)).toEqual(['reviewer: dispatch accord-reviewer model=opus effort=high']);
  const head = gitRun(repo, 'rev-parse', 'HEAD').trim();
  writeFiles(repo, { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${head}\n\nNo findings\n\nSecurity: no pattern matched\n` });
  commitMsg(repo, 'T-1 review round 1');
  const refused = await run(['round', 'T-1'], repo);
  expect(refused.err).toBe('');
  expect(refused.out).toContain('dispatch accord-reviewer model=opus effort=high with lens smell on the package the command at the end of this line writes');
}, 240_000);
