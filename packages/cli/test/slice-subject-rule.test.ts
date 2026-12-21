// Phase 22 CR-01: accord's slice record commits take their subject from `commits.subjects` (`slice_start`, `slice_pr`), so a team commit rule that refuses `accord:` is met by setting two keys, and
// `lint.commit-rule` names those keys while they are unset. Real git in temporary sandboxes.
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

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
