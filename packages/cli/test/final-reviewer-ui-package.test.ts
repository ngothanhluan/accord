// The final review of a `ui: true` ticket with `ui.review` set sends its built-in `ui` lens to `accord-final-reviewer-ui` with the `reviewer.final` pair, on every surface that names a reviewer: the final
// review's package, the lens package of a recorded `(final review)` round, `accord config explain` and the refusal of `accord round`. Every other round keeps `accord-reviewer-ui`. Real git in temporary sandboxes.
import { afterEach, expect, it, vi } from 'vitest';
import { laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.37.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const REVIEW = 'accord/tickets/T-1/review.md';
const MAPPED = 'ui:\n  review: impeccable\n';
const FINAL_UI = /dispatch accord-final-reviewer-ui model=opus effort=medium with lens ui/;
const ROUND_UI = /dispatch accord-reviewer-ui model=\w+ effort=\w+ with lens ui/;

const identity = (repo: string): void => {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
};
const record = (head: string, ...lines: string[]): string => `Round record: 2\n\n## Round 1 head ${head}\n\n${['No findings', 'Security: no pattern matched', ...lines].join('\n')}\n`;

interface Box {
  repo: string;
  base: string;
  head: string;
}

/** A claimed `ui: true` lane M ticket on its own branch with one code commit; `ui` is appended to the config. */
function box(ui = ''): Box {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  identity(repo);
  writeFiles(repo, {
    'accord/config.yml': pinned('0.37.0') + ui,
    'accord/tickets/T-1.md': laneTicket('T-1').replace('ui: false', 'ui: true'),
    'src/run.ts': 'export const one = 1;\n',
  });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/a.ts': 'export const a = 1;\n' });
  const head = commitMsg(repo, 'code');
  return { repo, base, head };
}

/** The box with round 1 recorded, a fix, and a `(final review)` round 2 that records `finalLines`. */
function withFinal(ui: string, ...finalLines: string[]): Box & { fix: string } {
  const b = box(ui);
  writeFiles(b.repo, { [REVIEW]: record(b.head, 'Lens: ui ran') });
  commitMsg(b.repo, 'round 1');
  writeFiles(b.repo, { 'src/b.ts': 'export const b = 2;\n' });
  const fix = commitMsg(b.repo, 'fix');
  writeFiles(b.repo, { [REVIEW]: `${record(b.head, 'Lens: ui ran')}\n## Round 2 head ${fix} (final review)\n\nNo findings\nSecurity: no pattern matched\n${finalLines.join('\n')}\n` });
  commitMsg(b.repo, 'round 2');
  return { ...b, fix };
}

it('risk:regression the final review package of a ui: true ticket with ui.review set dispatches the ui lens to accord-final-reviewer-ui with the final pair, and a round-1 package keeps accord-reviewer-ui (D-04)', async () => {
  const b = box(MAPPED);
  const first = await run(['review-package', 'T-1'], b.repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(first.out).toMatch(ROUND_UI);
  expect(first.out).not.toContain('accord-final-reviewer-ui');

  writeFiles(b.repo, { [REVIEW]: record(b.head, 'Lens: ui ran') });
  commitMsg(b.repo, 'round 1');
  writeFiles(b.repo, { 'src/b.ts': 'export const b = 2;\n' });
  commitMsg(b.repo, 'fix');
  const final = await run(['review-package', 'T-1', '--base', b.base], b.repo);
  expect(final.code, final.out + final.err).toBe(0);
  expect(final.out).toMatch(FINAL_UI);
  expect(final.out).not.toMatch(/dispatch accord-reviewer-ui/);
  // the package's own line for the whole final review stays the final reviewer's
  const written = await run(['review-package', 'T-1', '--base', b.base, '--out', 'package-final.md'], b.repo);
  expect(written.out).toMatch(/^final reviewer: dispatch accord-final-reviewer model=opus effort=medium$/m);
}, 300_000);

it('risk:regression the lens package of a recorded (final review) round names final reviewer: accord-final-reviewer-ui and an ordinary round names reviewer: accord-reviewer-ui (D-04)', async () => {
  const b = withFinal(MAPPED, 'Lens: ui ran');
  const ordinary = await run(['review-package', 'T-1', '--lens', 'ui', '--round', '1', '--out', 'lens-ui-1.md'], b.repo);
  expect(ordinary.code, ordinary.out + ordinary.err).toBe(0);
  expect(ordinary.out).toMatch(/^reviewer: dispatch accord-reviewer-ui model=\w+ effort=\w+$/m);
  expect(ordinary.out).not.toContain('accord-final-reviewer-ui');

  const final = await run(['review-package', 'T-1', '--lens', 'ui', '--round', '2', '--out', 'lens-ui-2.md'], b.repo);
  expect(final.code, final.out + final.err).toBe(0);
  expect(final.out).toMatch(/^final reviewer: dispatch accord-final-reviewer-ui model=opus effort=medium$/m);
}, 300_000);

it('risk:regression accord config explain reviewer.final --lens ui names accord-final-reviewer-ui when ui.review is set and accord-final-reviewer when it is not (D-04)', async () => {
  const mapped = box(MAPPED);
  const yes = await run(['config', 'explain', 'reviewer.final', '--lens', 'ui'], mapped.repo);
  expect(yes.code, yes.out + yes.err).toBe(0);
  expect(yes.out).toContain('accord-final-reviewer-ui');

  const plain = box();
  const no = await run(['config', 'explain', 'reviewer.final', '--lens', 'ui'], plain.repo);
  expect(no.code, no.out + no.err).toBe(0);
  expect(no.out).toContain('accord-final-reviewer');
  expect(no.out).not.toContain('accord-final-reviewer-ui');
}, 300_000);

it('risk:regression accord round refuses a final round that records no Lens: ui ran and names accord-final-reviewer-ui with the final pair (D-04)', async () => {
  const b = withFinal(MAPPED);
  const refused = await run(['round', 'T-1'], b.repo);
  expect(refused.code).toBe(1);
  expect(refused.out).toContain('refused:');
  expect(refused.out).toContain('round 2 of cycle 1');
  expect(refused.out).toMatch(FINAL_UI);
  expect(refused.out).not.toMatch(/dispatch accord-reviewer-ui/);
}, 300_000);
