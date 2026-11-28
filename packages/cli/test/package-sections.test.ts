// Phase 10 D-13 (shrinking D-03) and D-14, 10-ac-7r and 10-ac-26: a commit after the red-first task's ledger line that changes a test file holding one of its `@test:<id>` ids is listed by test name in the review package's
// `## Tests changed since the red-first task` and as `note:` lines of `accord gate done`, which refuse nothing for it; the package carries `## Rulings that name a file`, only the ledger Rulings that name a path git tracks, verbatim and in
// ledger order. A ticket claimed under 0.23.1, or with no red-first task, gets no changed-tests section and no note. Real git in temporary sandboxes.
import { afterEach, expect, it } from 'vitest';
import { setFrontmatterKey } from '@accord-dev/accord-core';
import { CONFIG, LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { claimedUnder, cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const TESTS = 'test/a.test.ts';
const TEST_V1 = ['// @test:a-one writes the file', '// @test:a-two escapes commas', 'export {};', ''].join('\n');
const TEST_V2 = TEST_V1 + '// a later edit\n';
const plan = (base: string, task = 'files: test/a.test.ts (new)'): string =>
  ['---', `baseline: ${base}`, '---', '', '# Plan', '', '## Task 1: Red tests', 'covers: @ac-1, @ac-2', task, 'verify: a-one (@ac-1) a-two (@ac-2)', 'after: none', 'Write the tests first.', ''].join('\n');

function identity(repo: string): void {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
}

interface Box {
  repo: string;
  /** The commit that wrote the tests and holds the task's `- task 1 done` line's sha. */
  done: string;
}

/**
 * A lane M ticket T-1 claimed under `pin` on t/T-1: main holds the config, the ticket and `src/a.ts`/`src/b.ts`; the branch claims, then commits the plan and the test file (commit X), then the ledger with `- task 1 done X` and
 * `rulings` under `## Rulings`. The checkout is left on the branch.
 */
function sandbox(pin: string, o: { rulings?: string[]; planTask?: string } = {}): Box {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  identity(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n' });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  // the `ruleset:` line a real claim writes: without it a claim pin below main's is read as lowered and fails closed to the newest rules
  writeFiles(repo, { 'accord/tickets/T-1.md': setFrontmatterKey(laneTicket('T-1'), 'ruleset', pin) });
  claimedUnder(repo, pin);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': plan(base, o.planTask), [TESTS]: TEST_V1 });
  const done = commitMsg(repo, 'plan and red tests');
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': ['# Ledger', '', '## Tasks', `- task 1 done ${done.slice(0, 12)}`, '', '## Rulings', ...(o.rulings ?? []), ''].join('\n') });
  commitMsg(repo, 'ledger');
  return { repo, done };
}

/** The text of a `## ` section up to the next heading; undefined when the package has none. */
const section = (out: string, heading: string): string | undefined => {
  const at = out.indexOf(heading);
  if (at < 0) return undefined;
  const next = out.slice(at + 1).search(/\n#{1,2} /);
  return out.slice(at, next < 0 ? undefined : at + 1 + next).trimEnd();
};

/** Commit Y: a later edit of the red-first task's test file; returns its short sha as `%h` prints it. */
function editTests(box: Box): string {
  writeFiles(box.repo, { [TESTS]: TEST_V2 });
  commitMsg(box.repo, 'edit the tests later');
  return gitRun(box.repo, 'rev-parse', '--short', 'HEAD').trim();
}

it('risk:regression the package names each red-first test id whose file a later commit changed, with the commit and the task, and gate done notes them without a refusal (10-ac-7r, D-13)', async () => {
  const box = sandbox('0.24.0');
  const same = await run(['gate', 'done', 'T-1'], box.repo);
  const y = editTests(box);
  const pkg = await run(['review-package', 'T-1'], box.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out, '## Tests changed since the red-first task')).toBe(
    `## Tests changed since the red-first task\n\na-one — ${TESTS} — changed in ${y} after task 1\na-two — ${TESTS} — changed in ${y} after task 1`,
  );
  const done = await run(['gate', 'done', 'T-1'], box.repo);
  expect(done.out).toContain(`note: test a-one changed after task 1 wrote it (${y})\n`);
  expect(done.out).toContain(`note: test a-two changed after task 1 wrote it (${y})\n`);
  // what the other rules decide is unchanged: the note adds no refusal
  expect(done.code).toBe(same.code);
}, 120_000);

it('risk:regression with no later change the section says (none) and gate done prints no note (10-ac-7r, D-13)', async () => {
  const box = sandbox('0.24.0');
  const pkg = await run(['review-package', 'T-1'], box.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out, '## Tests changed since the red-first task')).toBe('## Tests changed since the red-first task\n\n(none)');
  const done = await run(['gate', 'done', 'T-1'], box.repo);
  expect(done.out).not.toContain('note: test');
}, 120_000);

it('risk:regression a ticket claimed under 0.23.1, or one whose first task writes no test file, gets no changed-tests section and no note (10-ac-7r, D-13, 10-ac-11)', async () => {
  const old = sandbox('0.23.1');
  editTests(old);
  const none = sandbox('0.24.0', { planTask: 'files: src/a.ts' });
  writeFiles(none.repo, { 'src/a.ts': 'export const a = 2;\n' });
  commitMsg(none.repo, 'edit the source');
  for (const box of [old, none]) {
    const pkg = await run(['review-package', 'T-1'], box.repo);
    expect(pkg.code, pkg.out + pkg.err).toBe(0);
    if (box === old) expect(pkg.out).not.toContain('## Tests changed since the red-first task');
    else expect(section(pkg.out, '## Tests changed since the red-first task')).toBe('## Tests changed since the red-first task\n\n(none)');
    const done = await run(['gate', 'done', 'T-1'], box.repo);
    expect(done.out).not.toContain('note: test');
  }
}, 180_000);

const RULINGS = [
  '- Ruling: `src/a.ts` keeps its second export — cost if wrong: a caller breaks',
  '- Ruling: src/b.ts:12 drops the retry branch — cost if wrong: a flaky call fails once',
  '- Ruling: the cache stays off — cost if wrong: one extra read',
  '- Ruling: `src/gone.ts` was never added — cost if wrong: none',
];

it('risk:regression the package holds only the Rulings that name a tracked path, verbatim and in ledger order, the same for lane M and lane S (10-ac-26, D-14)', async () => {
  const box = sandbox('0.24.0', { rulings: RULINGS });
  const pkg = await run(['review-package', 'T-1'], box.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out, '## Rulings that name a file')).toBe(`## Rulings that name a file\n\n${RULINGS[0].slice(2)}\n${RULINGS[1].slice(2)}`);
  const quiet = sandbox('0.24.0');
  const empty = await run(['review-package', 'T-1'], quiet.repo);
  expect(section(empty.out, '## Rulings that name a file')).toBe('## Rulings that name a file\n\n(none)');
}, 180_000);

it('risk:parsing a Ruling line with a control character reaches the package through the printable filter (10-ac-26, D-14)', async () => {
  const box = sandbox('0.24.0', { rulings: ['- Ruling: `src/a.ts` is kept \u001b[2Kquietly — cost if wrong: none'] });
  const pkg = await run(['review-package', 'T-1'], box.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  const text = section(pkg.out, '## Rulings that name a file') ?? '';
  expect(text).toContain('<U+001B>[2K');
  expect(text).not.toContain('\u001b');
}, 120_000);

it('risk:regression a lane S ticket gets the same Rulings section, and no changed-tests section (10-ac-26, D-14)', async () => {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  identity(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY + '\n## Scope\nsrc/a.ts\n' }), 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/S-1');
  writeFiles(repo, { 'src/a.ts': 'export const a = 2;\n', 'accord/tickets/S-1/ledger.md': ['# Ledger', '', '## Rulings', ...RULINGS, ''].join('\n') });
  commitMsg(repo, 'change');
  const pkg = await run(['review-package', 'S-1'], repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out, '## Rulings that name a file')).toBe(`## Rulings that name a file\n\n${RULINGS[0].slice(2)}\n${RULINGS[1].slice(2)}`);
  expect(pkg.out).not.toContain('## Tests changed since the red-first task');
}, 120_000);
