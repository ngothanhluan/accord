// `accord worktree task merge` prints the regenerate command of a generated-only conflict when `accord trust` allowed exactly that command text, and refuses it with the way to
// allow it otherwise. An allow binds the command text and nothing else: a change to the script the command runs does not take the allow away (the accepted gap the design
// record states), a change to the command text in accord/config.yml does. Real git in temporary sandboxes. The CLI runs as 0.6.0 (cutoff-pin.test.ts's reason): task
// worktrees are for a ticket claimed from 0.6.0, and CONFIG pins the running version, so 0.6.0 too.
import { existsSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot, workOf } from '@accord-dev/accord-core';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.6.0' } };
});

const HEAD = ['---', 'baseline: abc1234', '---', '', '# Plan', ''];
const task = (n: number, file: string, ac: number): string =>
  [`## Task ${n}: Step ${n}`, `covers: @ac-${ac}`, `files: ${file}`, `verify: ${ac === 1 ? 'export#writes-csv' : 'export#escapes-commas'} (@ac-${ac})`, 'after: none', `Change ${file}.`, ''].join('\n');
const BODY = [...HEAD, task(1, 'src/a.ts', 1), task(2, 'src/b.ts', 1), task(3, 'src/c.ts', 2), task(4, 'src/d.ts', 2)].join('\n');
// the plan_hash a passing `accord gate plan` would write, so task-done reads the plan as checked
const PLAN_HASH = workOf(loadSnapshot({ files: { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'accord/tickets/T-1/plan.md': BODY }, tree: [] }), 'T-1')?.plan?.bodyHash;
const PLAN = BODY.replace('baseline: abc1234\n', `baseline: abc1234\nplan_hash: "${PLAN_HASH}"\n`);
const IDENTITY = [
  ['user.email', 'fixture@example.invalid'],
  ['user.name', 'fixture'],
  ['commit.gpgsign', 'false'],
];

interface Box {
  main: string;
  /** The ticket's worktree, on t/T-1: every task command runs here. */
  ticket: string;
  task(n: number): string;
}
const boxes: string[] = [];
afterEach(() => {
  for (const main of boxes.splice(0)) {
    const parent = dirname(main);
    for (const name of readdirSync(parent)) if (name.startsWith(basename(main) + '-')) cleanup(join(parent, name));
    cleanup(main);
  }
});

/** A main checkout on main and the ticket's worktree `<main>-t-1` on t/T-1 holding its `claim: T-1` commit; `config` replaces CONFIG. */
function sandbox(o: { config: string; files: Record<string, string> }): Box {
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'accord-rt-')));
  gitRun(made, 'init', '-q', '-b', 'main');
  for (const [k, v] of IDENTITY) gitRun(made, 'config', k, v);
  const main = gitRun(made, 'rev-parse', '--show-toplevel').trim();
  boxes.push(main);
  writeFiles(main, {
    'accord/config.yml': o.config,
    '.gitignore': 'reports/\n',
    'accord/tickets/T-1.md': laneTicket('T-1'),
    'accord/tickets/T-1/plan.md': PLAN,
    'src/a.ts': 'a\n',
    'src/b.ts': 'b\n',
    'src/c.ts': 'c\n',
    'src/d.ts': 'd\n',
    ...o.files,
  });
  commitMsg(main, 'base');
  const ticket = `${main}-t-1`;
  gitRun(main, 'worktree', 'add', '-q', '-b', 't/T-1', ticket, 'main');
  commitMsg(ticket, 'claim: T-1', undefined, true);
  return { main, ticket, task: (n) => `${main}-t-1+t${n}` };
}

const change = (dir: string, file: string, text: string, subject: string): string => {
  writeFiles(dir, { [file]: text });
  return commitMsg(dir, subject);
};

const open = (b: Box, n: number) => run(['worktree', 'task', 'open', 'T-1', String(n)], b.ticket);
const merge = (b: Box, n: number) => run(['worktree', 'task', 'merge', 'T-1', String(n)], b.ticket);

/** The digest `accord trust` shows for `build.regenerate`, read in the ticket checkout. */
async function regenerateDigest(b: Box): Promise<string | undefined> {
  const shown = await run(['trust'], b.ticket);
  expect(shown.code).toBe(0);
  return /build\.regenerate@([0-9a-f]{16})/.exec(shown.out)?.[1];
}

it('risk:security a generated-only conflict prints the regenerate command only when accord trust allowed that command text, and a changed command text is refused again (12-ac-1, D-03)', async () => {
  const b = sandbox({
    config: CONFIG + 'generated:\n  - gen/\nbuild:\n  regenerate: node scripts/regen.mjs\n',
    files: { 'gen/out.txt': 'gen\n', 'scripts/regen.mjs': '// regen\n', 'src/x.ts': 'x\n' },
  });
  for (const n of [2, 3, 4]) expect((await open(b, n)).code).toBe(0);
  change(b.task(2), 'gen/out.txt', 'two\n', 'task 2');
  change(b.task(3), 'gen/out.txt', 'three\n', 'task 3');
  change(b.task(4), 'src/x.ts', 'four\n', 'task 4');
  change(b.ticket, 'src/x.ts', 'ticket\n', 'ticket change');
  expect((await merge(b, 2)).code).toBe(0);

  const refused = await merge(b, 3);
  expect(refused.code).toBe(1);
  expect(refused.out.startsWith(`conflict: task 3 in ${b.task(3)}\ngenerated: gen/out.txt\nregenerate refused: build.regenerate "node scripts/regen.mjs" has not been allowed`)).toBe(true);
  expect(refused.out).toContain('accord trust');
  expect(refused.out).not.toMatch(/^regenerate: /m);

  const digest = await regenerateDigest(b);
  expect(digest).toBeDefined();
  const allowed = await run(['trust', `build.regenerate@${digest}`], b.ticket);
  expect(allowed.err).toBe('');
  expect(allowed.code).toBe(0);
  const printed = `conflict: task 3 in ${b.task(3)}\ngenerated: gen/out.txt\nregenerate: node scripts/regen.mjs\n`;
  const first = await merge(b, 3);
  expect(first.code).toBe(1);
  expect(first.out).toBe(printed);

  // a change to the script file the command runs, committed in the ticket checkout, leaves the allow standing: it binds the command text (the accepted gap)
  change(b.ticket, 'scripts/regen.mjs', '// changed\n', 'regen changed');
  expect((await merge(b, 3)).out).toBe(printed);

  // a changed command text in accord/config.yml of the ticket checkout is not the command that was allowed
  change(b.ticket, 'accord/config.yml', CONFIG + 'generated:\n  - gen/\nbuild:\n  regenerate: node scripts/other.mjs\n', 'regenerate command changed');
  const changed = await merge(b, 3);
  expect(changed.out).toContain('regenerate refused: build.regenerate "node scripts/other.mjs" is not the command that was allowed');
  expect(changed.out).toContain('accord trust');
  expect(changed.out).not.toMatch(/^regenerate: /m);

  // a hand-written conflict prints no regenerate line at all
  const hand = await merge(b, 4);
  expect(hand.out).toBe(`conflict: task 4 in ${b.task(4)}\nhand-written: src/x.ts\n`);
}, 180_000);

it('risk:security an allow made in the ticket checkout is printed mid-rebase, an older record file neither grants nor removes it, and accord trust --revoke withdraws it (12-ac-1, D-02, D-03)', async () => {
  const b = sandbox({
    config: CONFIG + 'generated:\n  - gen/\nbuild:\n  regenerate: node regen.mjs\n',
    files: { 'gen/out.txt': 'gen\n', 'regen.mjs': '// regen\n' },
  });
  for (const n of [2, 3]) expect((await open(b, n)).code).toBe(0);
  change(b.task(2), 'gen/out.txt', 'two\n', 'task 2');
  change(b.task(3), 'gen/out.txt', 'three\n', 'task 3');
  expect((await merge(b, 2)).code).toBe(0);

  // a version 2 record an older accord wrote, naming this command, grants nothing
  const common = join(b.main, '.git');
  const older = join(common, 'accord-trust-build.json');
  const olderRecord = (allows: unknown[]): Record<string, string> => ({ 'accord-trust-build.json': JSON.stringify({ version: 2, allows }, null, 2) + '\n' });
  writeFiles(common, olderRecord([{ kind: 'build.regenerate', command: 'node regen.mjs', digest: 'sha256:' + '0'.repeat(64), allowedAt: '2026-11-01T00:00:00.000Z' }]));
  const unallowed = await merge(b, 3);
  expect(unallowed.code).toBe(1);
  expect(unallowed.out).toContain('regenerate refused: build.regenerate "node regen.mjs" has not been allowed');

  const shown = await run(['trust'], b.ticket);
  expect(shown.out).toContain('build.regenerate "node regen.mjs"');
  const digest = /build\.regenerate@([0-9a-f]{16})/.exec(shown.out)?.[1];
  expect(digest).toBeDefined();
  expect((await run(['trust', `build.regenerate@${digest}`], b.ticket)).code).toBe(0);
  expect(existsSync(join(common, 'accord-trust-v3.json'))).toBe(true);
  const printed = await merge(b, 3);
  expect(printed.code).toBe(1);
  expect(printed.out).toBe(`conflict: task 3 in ${b.task(3)}\ngenerated: gen/out.txt\nregenerate: node regen.mjs\n`);

  // an older accord rewriting or removing its own record file leaves the allow as it is
  writeFiles(common, olderRecord([]));
  expect((await merge(b, 3)).out).toBe(printed.out);
  cleanup(older);
  expect((await merge(b, 3)).out).toBe(printed.out);

  // accord trust --revoke withdraws it
  expect((await run(['trust', '--revoke'], b.ticket)).out).toContain('build.regenerate');
  expect((await merge(b, 3)).out).toContain('regenerate refused:');
}, 180_000);

it('risk:security a task that changed only the allowed regenerate script still gets regenerate printed, since an allow binds the command text (12-ac-1, D-01 accepted gap)', async () => {
  const b = sandbox({
    config: CONFIG + 'generated:\n  - gen/\nbuild:\n  regenerate: node tools/regen.mjs\n',
    files: { 'gen/out.txt': 'gen\n', 'tools/regen.mjs': '// regen\n' },
  });
  for (const n of [2, 3]) expect((await open(b, n)).code).toBe(0);
  change(b.task(2), 'gen/out.txt', 'two\n', 'task 2');
  change(b.task(3), 'tools/regen.mjs', '// changed by task 3\n', 'task 3 script');
  change(b.task(3), 'gen/out.txt', 'three\n', 'task 3');
  expect((await merge(b, 2)).code).toBe(0);
  const digest = await regenerateDigest(b);
  expect((await run(['trust', `build.regenerate@${digest}`], b.ticket)).code).toBe(0);
  const m = await merge(b, 3);
  expect(m.code).toBe(1);
  expect(m.out).toBe(`conflict: task 3 in ${b.task(3)}\ngenerated: gen/out.txt\nregenerate: node tools/regen.mjs\n`);
}, 180_000);
