// A pull request is mapped to its slice through the committed link: `accord gate done <id> --slice auto` reads the pull request number from `--pr` or from CI's `GITHUB_REF` (`refs/pull/<N>/merge`) and
// judges the slice whose ledger `pr` line names it, whatever the pull request's head is called. A number no line names, or one two slices name, keeps the answer a head with no slice name always had: the first slice.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordSlicePr, recordTaskDone } from '@accord-dev/accord-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discussFiles, laneTicket, LANE_BODY, P } from '../../../test/helpers/lane.js';
import { claimedUnder, cleanup, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

// The release PR runs the CLI at 0.34.0, which these tests predate: they judge a ticket claimed before the Phase 17 cut-offs, so the running release is pinned to the one before.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.1' } };
});

/** LANE_BODY with a third criterion: slice 1 delivers @ac-1, slice 2 delivers @ac-2, slice 3 delivers @ac-3. */
const BODY = LANE_BODY.replace(
  '    Then the cell is quoted\n```',
  ['    Then the cell is quoted', '', '  @ac-3 @test:export#third', '  Scenario: a third thing', '    Given a report', '    When the owner exports it', '    Then a third thing happens', '```'].join('\n'),
);

const SLICES = ['## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', '', '## Slice 3: Third', 'tasks: 3', 'covers: @ac-3', ''].join('\n');
const PLAN = (baseline: string): string =>
  [
    '---',
    `baseline: ${baseline}`,
    '---',
    '',
    '# Plan',
    '',
    '## Task 1: Writer csv mode',
    'covers: @ac-1',
    'files: src/export.ts',
    'verify: export#writes-csv (@ac-1)',
    'after: none',
    'Add a csv branch to the writer.',
    '',
    '## Task 2: Escaping',
    'covers: @ac-2',
    'files: src/export.ts',
    'verify: export#escapes-commas (@ac-2)',
    'after: 1',
    'Quote cells that contain a comma.',
    '',
    '## Task 3: Third',
    'covers: @ac-3',
    'files: src/export.ts',
    'verify: export#third (@ac-3)',
    'after: 2',
    'Do the third thing.',
    '',
    SLICES,
  ].join('\n');

const made: string[] = [];
afterEach(() => {
  for (const d of made.splice(0)) cleanup(d);
});

/** T-1 on its claim branch with a three-slice plan and a ledger holding the tasks in `done` and one `pr` line per entry of `prs` (slice number, pull request number). */
function build(prs: [number, number][], done: number[] = [1]): string {
  const repo = makeLaneRepo({ ...discussFiles('T-1'), [P('T-1')]: laneTicket('T-1', { body: BODY }) });
  made.push(repo);
  gitRun(repo, 'config', 'user.email', 'fixture@example.invalid');
  gitRun(repo, 'config', 'user.name', 'fixture');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  commitMsg(repo, 'base');
  claimedUnder(repo, '0.28.1');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  const baseline = commitMsg(repo, 'fixture', undefined, true);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN(baseline) });
  const planned = commitMsg(repo, 'plan: T-1 ready');
  let ledger = done.reduce<string | undefined>((text, n) => recordTaskDone(text, n, planned.slice(0, 12)) as string, undefined);
  for (const [n, pr] of prs) ledger = recordSlicePr(ledger, n, pr) as string;
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': ledger as string });
  commitMsg(repo, 'the ledger of T-1');
  return repo;
}

/** The "slice <n> of <m>" line `gate done --slice auto` prints, or the exit code and stderr when the command was refused. */
async function judged(repo: string, env: NodeJS.ProcessEnv, ...flags: string[]): Promise<string> {
  const r = await run(['gate', 'done', 'T-1', '--slice', 'auto', ...flags], repo, env);
  if (r.code === 2) return `exit 2: ${r.err}`;
  return /^slice [0-9]+ of [0-9]+/m.exec(r.out)?.[0] ?? `no slice line: ${r.out.slice(0, 200)}`;
}

describe('gate done --slice auto maps a pull request to its slice', () => {
  it('risk:regression a linked pull request is judged as its own slice, from GITHUB_REF or from --pr', async () => {
    const repo = build([[2, 14]]);
    expect(await judged(repo, { GITHUB_REF: 'refs/pull/14/merge' })).toBe('slice 2 of 3');
    expect(await judged(repo, {}, '--pr', '14')).toBe('slice 2 of 3');
    expect(await judged(repo, { GITHUB_REF: 'refs/pull/9/merge' }, '--pr', '14')).toBe('slice 2 of 3');
    // a slice that names its own link is no different from one that does not: a third slice's link is read the same
    const third = build([[2, 14], [3, 15]]);
    expect(await judged(third, { GITHUB_REF: 'refs/pull/15/merge' })).toBe('slice 3 of 3');
  }, 120_000);

  it('risk:regression a ref that is no pull request merge ref, or a number no line names, keeps the first slice', async () => {
    const repo = build([[2, 14]]);
    for (const ref of ['refs/heads/main', 'refs/pull/14/head', 'refs/pull/014/merge', 'refs/pull/14/merge/extra', 'x refs/pull/14/merge', 'refs/pull/99/merge', 'refs/pull/1234567890/merge', '']) {
      expect(await judged(repo, { GITHUB_REF: ref }), ref).toBe('slice 1 of 3');
    }
    expect(await judged(repo, {}), 'no ref at all').toBe('slice 1 of 3');
    expect(await judged(repo, {}, '--pr', '99')).toBe('slice 1 of 3');
  }, 120_000);

  it('risk:regression two slices that name the same pull request give no answer, so the first slice is judged', async () => {
    const repo = build([[1, 14], [2, 14]]);
    expect(await judged(repo, { GITHUB_REF: 'refs/pull/14/merge' })).toBe('slice 1 of 3');
    // a link naming a slice the plan does not have is no slice either
    const stray = build([[7, 14]]);
    expect(await judged(stray, { GITHUB_REF: 'refs/pull/14/merge' })).toBe('slice 1 of 3');
  }, 120_000);

  it('risk:regression --pr takes a whole number from 1 to 999999999 and nothing else', async () => {
    const repo = build([[2, 14]]);
    for (const bad of ['0', '12a', '-3', '1.5', '014', '1000000000', '', ' 14', '14 ', '1e3']) {
      const r = await run(['gate', 'done', 'T-1', '--slice', 'auto', '--pr', bad], repo, {});
      expect(r.code, `--pr ${JSON.stringify(bad)}`).toBe(2);
      expect(r.err, `--pr ${JSON.stringify(bad)}`).toContain('--pr needs a whole number');
    }
    expect(readFileSync(join(repo, 'accord/tickets/T-1/ledger.md'), 'utf8')).toContain('- slice 2 pr #14');
  }, 120_000);
});
