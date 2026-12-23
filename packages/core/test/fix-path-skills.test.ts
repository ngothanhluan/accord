// Phase 8.5 D-02, D-13, D-19 (8.5-ac-8): no skill assembles a fix brief by hand; every fix path names `accord brief <id> --fix`. Started in 08.5-04 with the review stage (the review fix, the
// same-round re-dispatch with its failing output, the final review fix) and widened to every other fix path in 08.5-05. Asserted over the RENDERED skills of every runtime, whitespace runs read as one space.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { stagePath } from './helpers/stage-files.js';

const config = { accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude', 'codex', 'cursor', 'copilot'] } as AccordConfig;
const everyFile = new Map(skillTargets(config).map((f) => [f.path, f.text.replace(/\s+/g, ' ')]));

const everyAgent = agentTargets(config);
const BRIEF = 'accord brief <id> --fix';
/** The text of `text` from `from` up to `to` (end when `to` is absent); empty when `from` is missing, so a missing anchor fails its test. */
const between = (text: string, from: string, to?: string): string => {
  const start = text.indexOf(from);
  if (start < 0) return '';
  const end = to === undefined ? -1 : text.indexOf(to, start);
  return end < 0 ? text.slice(start) : text.slice(start, end);
};

it('risk:regression the review stage builds every fix brief with accord brief --fix (8.5-ac-8 D-02 D-13)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(config)) {
    const path = stagePath('review', undefined, dir);
    const skill = everyFile.get(path) ?? '';
    if (skill === '') {
      bad.push(path + ' is missing');
      continue;
    }
    const step4 = between(skill, '4. **Classify.**', '5. **Converged**');
    const fix = between(step4, 'Fix every Must and Should marked `patch`', 'When it reports');
    const redispatch = between(step4, 'When it reports', 'Rulings, plan gaps, intent gaps and Nice findings');
    const final = between(skill, '7. **Final review.**', '8. **Record.**');
    for (const [name, part] of [
      ['step 4 fix bullet', fix],
      ['step 4 re-dispatch bullet', redispatch],
      ['step 7 final review fix', final],
    ] as const) {
      if (!part.includes(BRIEF)) bad.push(`${path} ${name} lacks: ${BRIEF}`);
    }
    // D-13: the failing output goes into the findings file, and the brief is built again from it
    if (!redispatch.includes('findings file')) bad.push(path + ' step 4 re-dispatch bullet lacks: findings file');
    if (!redispatch.includes('saved whole to its own file outside the working tree')) bad.push(path + ' step 4 re-dispatch bullet lacks the file for output too long for the line checks');
    for (const gone of ['copy the ticket file byte for byte', 'Write a brief file', 'the same brief plus the failing output']) {
      if (skill.includes(gone)) bad.push(`${path} still holds: ${gone}`);
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression the review record states the fix-report refusal and its cut-off (D-19 8.5-ac-7)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(config)) {
    const path = stagePath('review', 'record', dir);
    const record = everyFile.get(path) ?? '';
    const anchor = '`accord round` and `accord gate done` refuse a fixed finding with no `checked:` mark';
    if (!record.includes(anchor)) {
      bad.push(`${path} lacks the 0.6.0 refusals paragraph`);
      continue;
    }
    const after = record.slice(record.indexOf(anchor));
    const sentence = after.split(/(?<=\.) /).find((s) => s.includes('executor fix report')) ?? '';
    for (const p of ['`accord round`', 'executor fix report', '0.13.0', 'lane S']) {
      if (!sentence.includes(p)) bad.push(`${path}: the sentence naming the executor fix report lacks ${p}`);
    }
    if (!after.includes('another machine')) bad.push(`${path} does not say a fix made on another machine is run again`);
  }
  expect(bad).toEqual([]);
});

// 08.5-05: the other fix paths. Debug step 4, the failure variant's step 3, resolve-pr step 5 and the comment run's two briefs build the fix brief with `accord brief --fix`.
it('risk:regression every fix path builds its brief with accord brief --fix (8.5-ac-8 D-02 R-7)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(config)) {
    const text = (rel: string): string => everyFile.get(`${dir}/${rel}`) ?? '';
    const debug = text('accord-debug/SKILL.md');
    const failure = text('accord-debug/failure.md');
    const resolve = text('accord-resolve-pr/SKILL.md');
    const comment = text('accord-debug/debug-comment.md');
    for (const [name, file] of [
      ['accord-debug/SKILL.md', debug],
      ['accord-debug/failure.md', failure],
      ['accord-resolve-pr/SKILL.md', resolve],
      ['accord-debug/debug-comment.md', comment],
    ] as const) {
      if (file === '') bad.push(`${dir}/${name} is missing`);
    }
    const debugFix = between(debug, '4. **Fix.**', '5. **Check.**');
    if (!debugFix.includes(BRIEF)) bad.push(`${dir} debug step 4 lacks: ${BRIEF}`);
    if (!debugFix.includes('findings file')) bad.push(`${dir} debug step 4 lacks: findings file`);
    if (!debugFix.includes('--out fix-brief.md')) bad.push(`${dir} debug step 4 lacks: --out fix-brief.md`);
    if (!debugFix.includes('Dispatch a fresh `accord-executor` with the path its `file:` line prints.')) bad.push(`${dir} debug step 4 lacks the dispatch with the printed path`);
    const failureStep3 = between(failure, '3. A failure only another operating system shows', '4. After the fix');
    if (!failureStep3.includes(BRIEF)) bad.push(`${dir} failure step 3 lacks: ${BRIEF}`);
    if (!failureStep3.includes('findings file')) bad.push(`${dir} failure step 3 lacks: findings file`);
    if (!failureStep3.includes('saved whole to its own file outside the working tree')) bad.push(`${dir} failure step 3 lacks the file for a log too long for the line checks`);
    if (!failureStep3.includes('the reproduction test is skipped on this operating system')) bad.push(`${dir} failure step 3 lost the skipped reproduction test note`);
    const resolveFix = between(resolve, '5. **Fix.**', '6. **Reply.**');
    if (!resolveFix.includes(BRIEF)) bad.push(`${dir} resolve-pr step 5 lacks: ${BRIEF}`);
    const testOnly = between(comment, '**Test only.**', '**Hand back.**');
    for (const p of ['--fix', '--test-only', '--out test-only-brief.md', 'ends with the line']) if (!testOnly.includes(p)) bad.push(`${dir} debug-comment.md Test only paragraph lacks: ${p}`);
    const holds = between(comment, '**Holds.**', '**No fix.**');
    if (!holds.includes('--fix')) bad.push(`${dir} debug-comment.md Holds paragraph lacks: --fix`);
    if (holds.includes('--test-only')) bad.push(`${dir} debug-comment.md Holds paragraph holds: --test-only`);
  }
  expect(bad).toEqual([]);
});

it('risk:regression no skill tells the session to write a brief by hand (8.5-ac-8 D-02 D-13 D-23)', () => {
  const bad: string[] = [];
  const gone = ['copy the ticket file byte for byte', 'Write a brief file', 'write the brief as step 4 says', 'the same brief plus the failing output', 'as the last line of the brief'];
  for (const [path, text] of everyFile) {
    for (const g of gone) if (text.includes(g)) bad.push(`${path} still holds: ${g}`);
  }
  for (const dir of skillDirs(config)) {
    // the failing-output paths put the output into the findings file
    const failure = everyFile.get(`${dir}/accord-debug/failure.md`) ?? '';
    if (!between(failure, '3. A failure only another operating system shows', '4. After the fix').includes('findings file')) bad.push(`${dir} failure step 3 lacks: findings file`);
    // the build stage's task briefs are written with --out
    for (const [path, anchor] of [
      [stagePath('build', undefined, dir), 'accord brief <id> <n> --out'],
      [stagePath('build', 'waves', dir), 'accord brief <id> <n> --out'],
      [stagePath('build', 'no-plan', dir), 'accord brief <id> 1 --out'],
    ] as const) {
      const text = everyFile.get(path) ?? '';
      if (!text.includes(anchor)) bad.push(`${path} lacks: ${anchor}`);
    }
  }
  expect(bad).toEqual([]);
});

// Phase 10 plan 25 (10-ac-22, 999.60, D-14): the review record names the call for each round, answer and verdict, says when `--head` is needed and that `--lens` writes each finding's lens, and teaches no record grammar the verbs now write.
it('risk:regression the review record names accord record for each round, answer and verdict, the --head rule and the lens mark, and states no record grammar by hand (10-ac-22, 999.60, D-14)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(config)) {
    const path = stagePath('review', 'record', dir);
    const record = everyFile.get(path) ?? '';
    if (record === '') {
      bad.push(path + ' is missing');
      continue;
    }
    for (const p of [
      '`accord record round`',
      '`accord record mark`',
      '`accord record verdict`',
      '`--head <sha>` names the `Head: <sha>` the package printed',
      'a commit that only marks a finding came after the package',
      'so each finding carries the lens it came from',
    ]) {
      if (!record.includes(p)) bad.push(`${path} lacks: ${p}`);
    }
    for (const gone of ['Its first line is `Round record: 2`', 'A finding line starts with its severity word', 'Each finding carries its severity', 'the grammar below is what those verbs write']) {
      if (record.includes(gone)) bad.push(`${path} still holds the grammar: ${gone}`);
    }
    if (record.includes('```')) bad.push(`${path} still holds a fenced grammar block`);
  }
  expect(bad).toEqual([]);
});

// Phase 10 plan 28 (10-ac-16, D-14; audit D D1 to D5, T-10-61): the debug skill leaves the debugging method to the debugger and says the main session never edits product code once; the fix still goes once through a fresh executor that starts with the failing test, and the debugger keeps its fix-once rule.
it('risk:regression the debug skill leaves the method to the debugger, says the main session never edits code once and keeps the fix once through a fresh executor (10-ac-16, D-14, T-10-61)', () => {
  const bad: string[] = [];
  const agent = (everyAgent.find((f) => f.path === '.claude/agents/accord-debugger.md')?.text ?? '').replace(/\s+/g, ' ');
  if (agent === '') bad.push('accord-debugger.md is not rendered');
  for (const dir of skillDirs(config)) {
    const skill = everyFile.get(`${dir}/accord-debug/SKILL.md`) ?? '';
    const free = everyFile.get(`${dir}/accord-debug/debug-free.md`) ?? '';
    if (skill === '' || free === '') {
      bad.push(`${dir}/accord-debug is missing a file`);
      continue;
    }
    for (const p of [
      'No fix before a root cause.',
      'The main session never edits product code: the fix goes through the executor path of the build stage of `/accord`.',
      'The executor starts with that failing reproduction test, greps every caller of what it changes, and fixes the root cause once in shared code, never at each caller.',
      'Dispatch a fresh `accord-executor` with the path its `file:` line prints.',
      'After three failed fixes, stop: never a fourth.',
      'Write the architectural question in `debug.md` and ask the owner, with what was tried.',
      'Anything touching intent, a veto, an acceptance criterion, or a public interface stops the run and asks the owner.',
    ]) {
      if (!skill.includes(p)) bad.push(`${dir} debug SKILL.md lacks: ${p}`);
    }
    // the method is the debugger's (agents.test.ts pins it there), the other lines are the ruleset's or step 4's
    for (const gone of ['one hypothesis is always that the test or measurement itself is wrong', 'the first test is the cheapest probe', '"It\'s probably X"', 'means the architecture is wrong', 'The main session orchestrates and never edits product code.']) {
      if (skill.replace(/\s+/g, ' ').includes(gone)) bad.push(`${dir} debug SKILL.md still holds: ${gone}`);
    }
    // debug-free: the state file is made by `accord debug path` alone, said once; step 3 holds the no-commit rule
    const freeFlat = free.replace(/\s+/g, ' ');
    if (freeFlat.includes('never create or change the file by hand')) bad.push(`${dir} debug-free.md step 1 still says the state file is never made by hand: the Rules say it`);
    if (freeFlat.includes('nothing is committed, and this route fixes nothing')) bad.push(`${dir} debug-free.md still says nothing is committed in its opening: step 3 says it`);
    for (const p of ['fixes nothing', 'Only `accord debug path` creates it; never create or move it by hand, and change it only as the steps above say.', 'commit nothing and write nothing in the repository']) {
      if (!freeFlat.includes(p)) bad.push(`${dir} debug-free.md lacks: ${p}`);
    }
  }
  for (const p of [
    'One hypothesis is always that the test or measurement itself is wrong.',
    'Run first the cheapest probe that separates the top two.',
    'grep every caller of the code at fault: the root cause is fixed once, in the code every caller routes through.',
    'never guess',
    'You never edit product code, tests, the ticket, or the ledger, never propose a fix beyond the reproduction test, and never dispatch another agent.',
  ]) {
    if (!agent.toLowerCase().includes(p.toLowerCase())) bad.push(`the debugger lacks: ${p}`);
  }
  for (const gone of ['Read the error completely', 'Trace a bad value back', 'I do not understand X', 'Check what changed']) {
    if (agent.includes(gone)) bad.push(`the debugger still holds: ${gone}`);
  }
  expect(bad).toEqual([]);
});
