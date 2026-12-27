// Phase 15 plan 13 (D-03, D-09, D-11, SC-2): the planner cuts slices by the review budget under every review mode, and the plan stage asks the owner on more than three.
// Asserted over the RENDERED text of every tool a runtime loads (skillTargets and agentTargets), not the source files.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { stagePath } from './helpers/stage-files.js';

const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));

/** Every rendered file of the plan stage (`child` undefined: the stage file), one per skill directory a runtime loads. */
function rendered(child?: string): Array<{ label: string; text: string }> {
  return RUNTIMES.flatMap((runtime) => {
    const targets = skillTargets(config(runtime));
    return skillDirs(config(runtime)).map((dir) => {
      const path = stagePath('plan', child, dir);
      return { label: `${runtime}: ${path}`, text: flat(targets.find((t) => t.path === path)?.text ?? '') };
    });
  });
}

const planners = (): Array<{ label: string; text: string }> =>
  RUNTIMES.flatMap((runtime) =>
    agentTargets(config(runtime))
      .filter((f) => f.path.endsWith('/accord-planner.md'))
      .map((f) => ({ label: `${runtime}: ${f.path}`, text: flat(f.text) })),
  );

it('risk:regression plan.md step 3 is one pointer to plan-slices.md and no longer a prose step for review: human only (D-09)', () => {
  const bad: string[] = [];
  for (const f of rendered()) {
    if (f.text === '') {
      bad.push(f.label + ' is missing');
      continue;
    }
    const step3 = f.text.slice(f.text.indexOf('3. **Slices.**'), f.text.indexOf('4. **Gate.**'));
    if (!step3.includes('./plan-slices.md')) bad.push(f.label + ' step 3 names no ./plan-slices.md');
    if (step3.includes('review: human')) bad.push(f.label + ' step 3 still holds review: human');
    if (f.text.includes('it is one branch, no slices')) bad.push(f.label + ' still says outcome is one branch, no slices');
    if (f.text.split('./plan-slices.md').length !== 2) bad.push(f.label + ' names ./plan-slices.md other than once');
  }
  expect(bad).toEqual([]);
});

it('risk:regression slices are cut only past review.slice_lines, under every review mode, in the section format gate plan reads (D-09)', () => {
  const bad: string[] = [];
  for (const f of rendered('slices')) {
    if (f.text === '') {
      bad.push(f.label + ' is missing');
      continue;
    }
    // Phase 10 plan 24 (audit B #32): the cutting rules live in planner.md (pinned below) and in the gate's slice rules (gate.slice-tasks, gate.slice-ac-missing, gate.slice-ac-uncovered, gate.slice-order),
    // so this file keeps the budget, the gate run and the two warnings.
    for (const p of lacks(f.text, [
      'only past the budget `review.slice_lines` in `accord/config.yml` (default 1000 lines, added plus deleted)',
      'under every `review:` mode, `outcome` included',
      'Run `accord gate plan <id>` and fix what it prints as for any plan error',
      '`gate.slice-tasks`, `gate.slice-ac-missing`, `gate.slice-ac-uncovered`, `gate.slice-order` or `gate.repo-slices`',
    ]))
      bad.push(f.label + ' lacks: ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:regression the planner agent cuts slices by review.slice_lines under every review mode and no longer by review mode human (D-09)', () => {
  const bad: string[] = [];
  const files = planners();
  if (files.length === 0) bad.push('no planner is rendered');
  for (const f of files) {
    for (const p of lacks(f.text, [
      '`review.slice_lines`',
      'under every review mode, `outcome` included',
      '`## Slice <n>: <title>`',
      '`tasks: 1, 2`',
      '`covers: @ac-1, D-02`',
      '`estimate: code 300, test 600, docs 150`',
      'Within the budget, write no slice section',
    ]))
      bad.push(f.label + ' lacks: ' + p);
    if (f.text.includes('Under review mode `human`')) bad.push(f.label + ' still says Under review mode `human`');
    if (f.text.includes('Under `outcome`, one branch and no slices')) bad.push(f.label + ' still says outcome has no slices');
  }
  expect(bad).toEqual([]);
});

it('risk:regression each slice leaves the default branch working with no feature flag, and the tasks stay in one slice when no such cut exists (D-11)', () => {
  const bad: string[] = [];
  // Phase 10 plan 24 (audit B #32): the planner is the one home of the cutting rules
  for (const f of planners()) {
    for (const p of lacks(f.text, ['leaves the default branch working once', 'with no feature flag', 'the tasks stay in one slice'])) bad.push(f.label + ' lacks: ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:regression on gate.slice-many the session asks the owner whether to make the ticket an epic, and gate.slice-large stops nothing (D-03)', () => {
  const bad: string[] = [];
  for (const f of rendered('slices')) {
    for (const p of lacks(f.text, [
      '`gate.slice-many`',
      'more than three slices',
      'ask the owner as `./ask.md` says whether to make the ticket an epic',
      'the owner decides',
      '`gate.slice-large`',
      'read the split it shows; it stops nothing',
    ]))
      bad.push(f.label + ' lacks: ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:regression the rendered plan stage stays within 5980 bytes and 120 lines after the slice pointer (D-09)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const targets = skillTargets(config(runtime));
    for (const dir of skillDirs(config(runtime))) {
      const raw = targets.find((t) => t.path === stagePath('plan', undefined, dir))?.text ?? '';
      const bytes = new TextEncoder().encode(raw).length;
      if (raw === '' || bytes > 5980) bad.push(`${runtime}: ${dir} plan stage is ${bytes} bytes`);
      if (raw.split('\n').length > 120) bad.push(`${runtime}: ${dir} plan stage is over 120 lines`);
    }
  }
  expect(bad).toEqual([]);
});

// Phase 10 plan 24 (10-ac-16, D-14, D-15; audit B #12, #13, #15, #32): the planner holds one section per mode, names the gate that refuses each plan rule in place of restating it, copies no
// critic checklist and restates no convention; plan-slices.md keeps the main session's part (the two gate warnings), and the plan summary names no next stage file.
it('risk:regression the planner names the gate of each plan rule and copies no critic checklist, and the slice and summary files keep only their own part (10-ac-16, D-14)', () => {
  const bad: string[] = [];
  const files = planners();
  if (files.length === 0) bad.push('no planner is rendered');
  for (const f of files) {
    for (const p of lacks(f.text, ['## Mode plan', '## Mode revision', '## Mode direction', 'Never restate `conventions.md` or the build and test commands']))
      bad.push(f.label + ' lacks: ' + p);
    if (f.text.includes('discuss')) bad.push(f.label + ' still names the discuss stage');
    const ids = f.text.match(/`gate\.(?:plan|task|slice|repo)-[a-z-]+`/g) ?? [];
    if (new Set(ids).size < 12) bad.push(f.label + ' names ' + new Set(ids).size + ' gate ids, fewer than 12');
    if (f.text.includes("Before you reply, run these checks of the critic's plan mode")) bad.push(f.label + ' still copies the critic checklist');
    for (const p of lacks(f.text, [
      'every added layer names the criterion or constraint that requires it, or you drop it',
      'never cut validation at trust boundaries, data-loss handling, security, accessibility, or anything asked for',
    ]))
      bad.push(f.label + ' lost the ladder rule: ' + p);
  }
  for (const f of rendered('slices')) {
    if (f.text.includes('estimate: code 300, test 600, docs 150')) bad.push(f.label + ' still holds the slice section example the planner and the gate own');
    for (const p of lacks(f.text, ['`gate.slice-many`', '`gate.slice-large`'])) bad.push(f.label + ' lacks: ' + p);
  }
  for (const f of rendered('summary')) {
    if (f.text.includes('./build.md')) bad.push(f.label + ' names the next stage file');
  }
  expect(bad).toEqual([]);
});
