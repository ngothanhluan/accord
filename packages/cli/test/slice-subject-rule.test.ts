// Phase 22 CR-01: accord's slice record commits take their subject from `commits.subjects` (`slice_start`, `slice_pr`), so a team commit rule that refuses `accord:` is met by setting two keys, and
// `lint.commit-rule` names those keys while they are unset. Real git in temporary sandboxes.
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

/** What the fake `gh` answers: a string is stdout, an Error is a failed call. Every program but gh runs for real. Set per case. */
const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: ((args: string[]) => new Error('unexpected gh call: ' + args.join(' '))) as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = (args) => new Error('unexpected gh call: ' + args.join(' '));
});

/** `gh pr view <n>` answers from this table: the head commit and branch of each pull request; every other call fails. */
const viewTable = (table: Record<number, { head: string; branch: string }>): void => {
  gh.answer = (args) => {
    const row = args[0] === 'pr' && args[1] === 'view' ? table[Number(args[2])] : undefined;
    return row === undefined ? new Error('unexpected gh call: ' + args.join(' ')) : JSON.stringify({ number: Number(args[2]), state: 'OPEN', headRefOid: row.head, headRefName: row.branch, baseRefName: 't/ST-9' });
  };
};

const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const SLICES = ['## Slice 1: Export', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escape', 'tasks: 2', 'covers: @ac-2', '', '## Slice 3: Docs', 'tasks: 3', 'covers: @ac-2', ''].join('\n');
const PLAN = ['---', 'baseline: abc1234', '---', '', '# Plan', '', task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 2), task(3, 'src/c.ts', 2), SLICES].join('\n');

// the CR-01 case: a team rule whose types do not include `accord`
const RULE = "commits:\n  message:\n    pattern: '^(feat|fix|docs|chore|claim|plan|approach|verify)(\\(.+\\))?: .+'\n    example: 'feat: add x'\n";
const OPEN = "  subjects:\n    slice_start: 'chore(accord): open {id}'\n";
const BOTH = OPEN + "    slice_pr: 'chore(accord): link {id}'\n";

const boxes: string[] = [];
afterEach(() => {
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

/**
 * A main checkout with a bare origin, ticket ST-9 with a three-slice plan and the team's config, and the ticket's worktree on t/ST-9 holding `claim: ST-9` and one `feat:` commit. The base commit
 * (on the default ref, so exempt) pins the running release (at or after COMMIT_MESSAGE_FROM), so the gate judges the branch; the only commit it can refuse is accord's own record.
 */
function sandbox(config: string): { wt: string; main: string } {
  const remote = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-ssr-remote-')));
  gitRun(remote, 'init', '--bare', '-q', '-b', 'main');
  boxes.push(remote);
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-ssr-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  writeFiles(main, { 'accord/config.yml': config, '.gitignore': 'reports/\n', 'accord/tickets/ST-9.md': laneTicket('ST-9'), 'accord/tickets/ST-9/plan.md': PLAN, 'src/a.ts': 'a\n' });
  commitMsg(main, 'base');
  gitRun(main, 'remote', 'add', 'origin', remote);
  gitRun(main, 'push', '-q', '-u', 'origin', 'main');
  gitRun(main, 'remote', 'set-head', 'origin', 'main');
  const wt = `${main}-st-9`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/ST-9', wt, 'main');
  commitMsg(wt, 'claim: ST-9', undefined, true);
  writeFiles(wt, { 'src/a.ts': 'a1\n' });
  commitMsg(wt, 'feat: slice 1 work');
  return { wt, main };
}

type Found = { rule: string; level: string; pointer?: string; reason: string };
const findings = (out: string): Found[] => (JSON.parse(out) as { findings: Found[] }).findings;
const subjectOf = (dir: string): string => gitRun(dir, 'log', '-1', '--format=%s', 'HEAD').trim();

it('risk:regression slice open under a rule that refuses accord: commits the configured slice_start subject and gate done holds no commit-message finding (CR-01)', async () => {
  const box = sandbox(CONFIG + RULE + OPEN);
  const open = await run(['worktree', 'slice', 'ST-9', '2'], box.wt);
  expect(open.err).toBe('');
  expect(open.code).toBe(0);
  expect(subjectOf(box.wt)).toBe('chore(accord): open ST-9 slice 2 start');
  const gate = await run(['gate', 'done', 'ST-9', '--json'], box.wt);
  expect(findings(gate.out).filter((f) => f.rule === 'gate.commit-message'), gate.out + gate.err).toEqual([]);
}, 120_000);

it('risk:regression with the keys unset lint names both slice subjects, each with its fix (CR-01)', async () => {
  const box = sandbox(CONFIG + RULE);
  const lint = await run(['lint', '--json'], box.wt);
  const rows = findings(lint.out).filter((f) => f.rule === 'lint.commit-rule');
  for (const name of ['slice_start', 'slice_pr']) {
    const row = rows.find((f) => f.pointer === `/commits/subjects/${name}`);
    expect(row, lint.out + lint.err).toBeDefined();
    expect(row?.reason).toContain(`accord config set commits.subjects.${name}`);
  }
}, 120_000);

it('risk:regression with the keys unset gate done refuses the record commit, the gap as the review found it (CR-01 control)', async () => {
  const box = sandbox(CONFIG + RULE);
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  expect(subjectOf(box.wt)).toBe('accord: ST-9 slice 2 start');
  const gate = await run(['gate', 'done', 'ST-9', '--json'], box.wt);
  const refused = findings(gate.out).filter((f) => f.rule === 'gate.commit-message');
  expect(refused, gate.out + gate.err).toHaveLength(1);
  expect(refused[0].reason).toContain('accord: ST-9 slice 2 start');
}, 120_000);

it('risk:regression open, link and gate done under a rule that refuses accord: leave no commit-message finding, and a record commit under the team wording is taken off the tip (CR-01)', async () => {
  const box = sandbox(CONFIG + RULE + BOTH);
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  expect(subjectOf(box.wt)).toBe('chore(accord): open ST-9 slice 2 start');
  writeFiles(box.wt, { 'src/b.ts': 'b1\n' });
  commitMsg(box.wt, 'feat: slice 2 work');
  const head = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  const claimTip = gitRun(box.wt, 'rev-parse', 't/ST-9').trim();
  // slice 1's link lands as a record commit on top of slice 2's work
  viewTable({ 11: { head: claimTip, branch: 't/ST-9' }, 12: { head, branch: 'slice/ST-9/2' } });
  const first = await run(['pr', 'link', 'ST-9', '--slice', '1', '11'], box.wt);
  expect(first.code, first.out + first.err).toBe(0);
  expect(subjectOf(box.wt)).toBe('chore(accord): link ST-9 slice 1 pr #11');
  // slice 2's pull request stands at the work commit: the record commit above it is accord's and is not asked to be in it
  const second = await run(['pr', 'link', 'ST-9', '--slice', '2', '12'], box.wt);
  expect(second.code, second.out + second.err).toBe(0);
  expect(second.out).toContain('linked: slice 2 of ST-9 -> #12\n');
  expect(subjectOf(box.wt)).toBe('chore(accord): link ST-9 slice 2 pr #12');
  const gate = await run(['gate', 'done', 'ST-9', '--json'], box.wt);
  expect(findings(gate.out).filter((f) => f.rule === 'gate.commit-message'), gate.out + gate.err).toEqual([]);
}, 120_000);

it("risk:regression slice open's earlier-pull-request line renders slice_pr, and a record commit under that wording is read back as accord's own (CR-01)", async () => {
  const box = sandbox(CONFIG + RULE + BOTH);
  expect((await run(['worktree', 'slice', 'ST-9', '2'], box.wt)).code).toBe(0);
  writeFiles(box.wt, { 'src/b.ts': 'b1\n' });
  commitMsg(box.wt, 'feat: slice 2 work');
  const tip = gitRun(box.wt, 'rev-parse', 'HEAD').trim();
  gitRun(box.wt, 'push', '-q', 'origin', 'slice/ST-9/2');
  // slice 3 opens while gh is down: its start is recorded, slice 2's pull request is not
  expect((await run(['worktree', 'slice', 'ST-9', '3'], box.wt)).code).toBe(0);
  expect(subjectOf(box.wt)).toBe('chore(accord): open ST-9 slice 3 start');
  // opened again with gh listing #20 from slice/ST-9/2: only the earlier line is left to write, and its subject says so
  gh.answer = (args) => (args[0] === 'pr' && args[1] === 'list' ? JSON.stringify(args[args.indexOf('--head') + 1] === 'slice/ST-9/2' ? [{ number: 20, state: 'OPEN', headRefOid: tip }] : []) : new Error('unexpected gh call: ' + args.join(' ')));
  const again = await run(['worktree', 'slice', 'ST-9', '3'], box.wt);
  expect(again.code, again.out + again.err).toBe(0);
  expect(subjectOf(box.wt)).toBe('chore(accord): link ST-9 slice 2 pr #20');
  expect(gitRun(box.wt, 'show', 'HEAD:accord/tickets/ST-9/slices/3.md').replace(/\r\n/g, '\n')).toContain('- slice 2 pr #20\n');
  const gate = await run(['gate', 'done', 'ST-9', '--json'], box.wt);
  expect(findings(gate.out).filter((f) => f.rule === 'gate.commit-message'), gate.out + gate.err).toEqual([]);
}, 120_000);
