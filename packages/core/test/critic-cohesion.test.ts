// Phase 15 15-20 (D-04, SC-4): the critic, which reads the whole ticket once, asks whether the acceptance criteria serve one outcome or
// several that could ship separately. Asserted over the RENDERED agent file; whether the critic applies it is an agent-behaviour check.
import { expect, it } from 'vitest';
import { agentTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config = (): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: ['claude'],
});

const QUESTION = 'do the acceptance criteria serve one outcome for the person in the Intent, or several outcomes that could ship separately?';
const critic = (): string => agentTargets(config()).find((f) => f.path === '.claude/agents/accord-critic.md')?.text ?? '';
/** The lines of one mode block: from its `Mode` line to the next blank line. */
const block = (text: string, mode: string): string[] => {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith('Mode `' + mode + '`'));
  if (start < 0) return [];
  const end = lines.findIndex((l, i) => i > start && l.trim() === '');
  return lines.slice(start, end < 0 ? lines.length : end);
};
/** The one bullet that asks the question: Phase 10 plan 23 (audit B #41) states it once for `approach` mode and for `plan` mode with the approach stage off. */
const cohesion = (text: string | string[]): string[] => (Array.isArray(text) ? text : text.split('\n')).filter((l) => l.includes('several outcomes that could ship separately'));

it('risk:regression one sentence asks the one-outcome question in approach mode and in plan mode with the approach stage off, and proposes an epic for the owner to decide (D-04)', () => {
  const text = critic();
  expect(text.length, 'accord-critic.md is missing from the render output').toBeGreaterThan(0);
  const found = cohesion(text);
  expect(found).toHaveLength(1);
  const line = found[0] ?? '';
  expect(line).toContain(QUESTION);
  expect(line).toContain('In `approach` mode, and in `plan` mode with no lens only when `## Approach` is empty because the approach stage is off');
  expect(line).toContain('Should');
  expect(line).toContain('proposes an epic');
  expect(line).toContain('the owner decides');
  expect(line).toContain('many scenarios of one feature are one outcome');
  expect(line).toContain('In `plan` mode this is no check of the fixed list');
});

it('risk:regression the check sits in no mode block, the fixed plan list stays seven checks, and no number of criteria is a signal (D-04)', () => {
  const text = critic();
  for (const mode of ['approach', 'plan', 'diff', 'split']) expect(cohesion(block(text, mode)), mode).toEqual([]);
  // the fixed plan list stays seven "- Check" lines, mirrored by the planner and addressed by place for older tickets
  const plan = block(text, 'plan');
  expect(plan.filter((l) => l.startsWith('- Check'))).toHaveLength(7);
  expect(plan.slice(1)).toHaveLength(7);
  // a count of criteria or scenarios is never offered as the trigger
  const lines = cohesion(text).join(' ');
  expect(lines).not.toMatch(/\b(more than|over|at least|above|exceeds?)\s+(\w+\s+)?(criteria|scenarios|acceptance)/i);
  expect(lines).not.toMatch(/\b\d+\s+(criteria|scenarios)/i);
});

it('risk:regression the cohesion check adds no new agent (D-04)', () => {
  const paths = agentTargets(config()).map((f) => f.path);
  expect(paths.filter((p) => /cohesion|outcome/i.test(p))).toEqual([]);
});
