// Phase 10 plan 15 (D-13, D-14, D-15; 10-ac-5r, 10-ac-6r, 10-ac-24, 10-ac-17, 10-ac-25, 10-ac-2r): the build half's prose (the executor, build, its waves and no-plan files, the shared scout file) follows the rules of release A,
// asserted over the RENDERED text of every tool a runtime loads (skillTargets and agentTargets), never the source files. Every changed rule line that has an old form keeps it for a ticket with an earlier `ruleset:` line,
// either as a step keyed on what the CLI prints or as a house-form branch; the branch cases pin both halves.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { besidePath, stagePath } from './helpers/stage-files.js';

const all: AccordConfig = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: ['claude', 'codex', 'cursor', 'copilot'],
};

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const rendered = new Map(skillTargets(all).map((f) => [f.path, f.text]));
const executors = agentTargets(all).filter((f) => f.path.endsWith('/accord-executor.md'));
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** The text from `from` up to `to` (or the end when `to` is absent); empty when `from` is absent. */
const section = (text: string, from: string, to: string): string => {
  const at = text.indexOf(from);
  if (at < 0) return '';
  const end = text.indexOf(to, at + from.length);
  return end < 0 ? text.slice(at) : text.slice(at, end);
};
/** One skill file's rendered text in every directory a runtime loads (.claude/skills for Claude Code, .agents/skills for the other three), each failure prefixed with its path. */
const eachFile = (path: (dir: string) => string, check: (text: string) => string[]): string[] =>
  skillDirs(all).flatMap((dir) => {
    const p = path(dir);
    const text = rendered.get(p);
    return text === undefined ? [p + ' is missing'] : check(flat(text)).map((m) => p + ' ' + m);
  });

it('risk:regression from ruleset 0.24.0 the executor writes one failing test per criterion of the red-first task, each with a red reason, or reports a manual criterion, and an older ticket keeps its tests-first rule (10-ac-5r, 10-ac-6r, D-13)', () => {
  expect(executors.length, 'accord-executor is rendered').toBeGreaterThan(0);
  for (const f of executors) {
    expect(
      lacks(flat(f.text), [
        // the new half
        "From ruleset 0.24.0, when your task is the plan's red-first task (the first task of the plan or of its slice), write one failing test per criterion of your scope",
        "each named by the id its `verify:` line maps to that criterion `(@ac-n)`, the id `accord task-done` writes as the criterion's `@test:` tag",
        'give each its own `red reason:` line',
        'a criterion your task lists as `manual: @ac-<n> — <reason>` gets no test and is reported on a `manual:` line',
        // the old half, kept for a ticket with an earlier `ruleset:` line (form 2 of the Legacy rule)
        'A ticket with an earlier `ruleset:` line, or none, has no red-first task: each of its tasks writes its tests first and makes them pass, as before.',
      ]),
      f.path,
    ).toEqual([]);
  }
});

it('risk:security the executor still never weakens a criterion test after showing it fail, and a red test that seems wrong is BLOCKED (10-ac-6r, T-10-57)', () => {
  for (const f of executors) {
    expect(lacks(flat(f.text), ['you never weaken a criterion test after showing it fail', 'A test that seems wrong is `BLOCKED` with the reason']), f.path).toEqual([]);
  }
});

it('risk:regression the executor runs the task\'s tests once more after its last commit, so the report task-done reads is newer, and the failing line of a red-first task names its run (10-ac-24, D-14)', () => {
  for (const f of executors) {
    expect(
      lacks(flat(f.text), [
        "After your last commit, run the task's tests once more, so the test report `accord task-done` reads is newer than that commit; a red-first task has no passing run, so its `failing:` line names it",
      ]),
      f.path,
    ).toEqual([]);
  }
});

it('risk:regression build runs accord task-done on the executor\'s report with no test run of its own, and runs the tests again only on the stale refusal, keyed on what the CLI prints (10-ac-24, D-14)', () => {
  expect(
    eachFile(
      (dir) => stagePath('build', undefined, dir),
      (text) => {
        const step3 = section(text, '3. **Record.**', '4. **Blocked.**');
        return [
          ...lacks(step3, [
            "3. **Record.** When it reports, run `accord task-done <id> <n>`: it reads the test report of the executor's run after its last commit, so run no tests first.",
            // the stale refusal, keyed on the words both of the CLI's texts hold: `was written before the last commit <sha> of the task: ...` from ruleset 0.24.0 and `was written before the last commit; run the tests again`
            // for a ticket with an earlier `ruleset:` line (packages/cli/src/commands/task-done.ts staleReport), so one bullet runs the tests and task-done again for both
            'It refuses because no test report is loaded or the `tests.report` file was written before the last commit: run the test command its brief printed, else the test files the executor reported,',
            'and `accord task-done <id> <n>` again',
            '`tests.affected` does not write that file: when it refuses again, tell the owner; do not loop',
            // the other refusals keep their routes
            'It refuses because a `verify:` case failed or is missing: dispatch a fresh executor with the same brief plus the reasons it printed.',
          ]),
          ...(step3.includes('test command its brief printed yourself') ? ['still tells the session to run the test command first'] : []),
        ];
      },
    ),
  ).toEqual([]);
});

it('risk:regression build and build-no-plan end on the anchor\'s Stage file line and name no next stage file (10-ac-2r, D-13)', () => {
  expect(
    eachFile(
      (dir) => stagePath('build', undefined, dir),
      (text) => {
        const step8 = section(text, '8. When every task has a ledger line', '## Rules');
        return [
          ...lacks(step8, ['8. When every task has a ledger line, run `accord anchor <id>` and read the file its `Stage file:` line names.', 'follow `./slices.md` in its place', 'A task of another repository is built as `./repos.md` says.']),
          ...['./review.md', './verify.md', './review-security.md'].filter((n) => step8.includes(n)).map((n) => 'step 8 still names ' + n),
        ];
      },
    ),
  ).toEqual([]);
  expect(
    eachFile(
      (dir) => stagePath('build', 'no-plan', dir),
      (text) => {
        const last = text.slice(text.lastIndexOf('6. '));
        return [...lacks(last, ['6. Run `accord anchor <id>` and read the file its `Stage file:` line names.']), ...['./review.md', './verify.md', './review-security.md'].filter((n) => last.includes(n)).map((n) => 'step 6 still names ' + n)];
      },
    ),
  ).toEqual([]);
});

it('risk:regression build-no-plan runs no test command of its own first and keeps the fallback run on the stale refusal, with the command its brief printed (10-ac-24, D-14)', () => {
  expect(
    eachFile(
      (dir) => stagePath('build', 'no-plan', dir),
      (text) => {
        const step2 = section(text, '2. When it reports', '3. Read from');
        return [
          ...lacks(step2, [
            "2. When it reports, run no test command yourself: step 3's `accord task-done` reads the test report of its own run after its last commit.",
            'When it refuses that report as written before the last commit, run the test command the brief printed (`tests.affected`, or `tests.full` when the brief says no `tests.affected` is set; with neither, the test files the executor reports it wrote or changed), then step 3 again.',
          ]),
          ...(step2.includes('printed yourself') ? ['still runs the test command first'] : []),
        ];
      },
    ),
  ).toEqual([]);
});

it('risk:regression build-waves and build-no-plan dispatch the executor as step 2 of build.md says at every dispatch, so a ui: true ticket gets the UI executor, and only build.md states the agent rule (10-ac-17, 10-ac-16)', () => {
  // Phase 10 plan 24 (audit C #19): build.md is the one home of the dispatch sentence (the brief's `agent:` line, else `accord-executor`); the other two files point to it at each dispatch.
  const waves = eachFile(
    (dir) => stagePath('build', 'waves', dir),
    (text) => [
      ...lacks(text, [
        '3. **Dispatch.** Dispatch a fresh executor for each task of the batch, as step 2 of `./build.md` says, with the path its `file:` line prints, only',
        'dispatch a fresh executor as step 2 of `./build.md` says, with the brief plus the conflict',
        'Dispatch a fresh executor as step 2 of `./build.md` says, with the brief plus the blocked report',
      ]),
      ...(text.includes('`accord-executor`') ? ['still names `accord-executor` at a dispatch'] : []),
      ...(text.includes('`agent:` line') ? ['states the agent rule that build.md owns'] : []),
    ],
  );
  const noPlan = eachFile(
    (dir) => stagePath('build', 'no-plan', dir),
    (text) => [
      ...lacks(text, ['dispatch one fresh executor as step 2 of `./build.md` says, with the path its `file:` line prints, only']),
      ...(text.includes('`accord-executor`') ? ['still names `accord-executor` at a dispatch'] : []),
      ...(text.includes('`agent:` line') ? ['states the agent rule that build.md owns'] : []),
    ],
  );
  expect([...waves, ...noPlan]).toEqual([]);
});

it('risk:regression the shared scout file saves and pushes a checked report with accord scout check --save and keeps that a saved report is never replaced (10-ac-25, D-14)', () => {
  const bad = skillDirs(all).flatMap((dir) => {
    const path = besidePath('intent', 'scout.md', dir);
    const text = rendered.get(path);
    if (text === undefined) return [path + ' is missing'];
    const t = flat(text);
    const step4 = section(t, '4. **Save.**', '5. **Approval.**');
    const step5 = section(t, '5. **Approval.**', '6. **Read.**');
    return [
      ...lacks(step4, [
        '4. **Save.** Save a checked report with `accord scout check "<file>" --ticket <id> --save`, which copies it to `accord/tickets/<id>/scout.md`, commits that path and pushes the branch, and never replaces a saved report:',
        'the reply to another question never replaces a saved report or its `## New files`',
        'before you follow the `enter:` or `stop:` line it printed, adding `--into "<path>"`',
        'At intent step 2, when `accord/tickets/<id>/scout.md` does not exist, run it there',
        'run `accord worktree push <id>`',
      ]),
      ...lacks(step5, ['save it as step 4 says', "all before the owner's yes", 'pushed with `accord worktree push <id>` before the owner\'s yes']),
      ...['git -C "<path>" add', 'git -C "<path>" commit', 'copy the checked file', 'git -C "<path>" push'].filter((hand) => step4.includes(hand) || step5.includes(hand)).map((hand) => 'still teaches the hand step ' + hand),
    ].map((m) => path + ' ' + m);
  });
  expect(bad).toEqual([]);
});
