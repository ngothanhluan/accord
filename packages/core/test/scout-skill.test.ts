// Phase 9 plan 06 (D-02, D-04, 9-ac-2, 9-ac-9): the shipped scout reference and the onboarding scan tell the session to dispatch exactly what `accord scout check` printed,
// with no fixed repair count; docs/design.md states the ladder and its parity exception; this repository's scout starts at AGENT_DEFAULTS. The text is read with whitespace
// collapsed, so a phrase wrapped across two lines is still found. Every rendered copy is derived from `skillTargets` for each runtime, never from a path list of its own.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderSkill, skillTargets } from '../src/index.js';
import type { AccordConfig, SkillFile, SkillKey } from '../src/index.js';

const skillsDir = fileURLToPath(new URL('../skills/', import.meta.url));
const flat = (text: string): string => text.replace(/\s+/g, ' ');
const source = (path: string): string => readFileSync(skillsDir + path, 'utf8');

const config = (runtimes: AccordConfig['runtimes']): AccordConfig => ({
  accord: '0.5.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes,
});

const RUNTIMES = ['claude', 'codex', 'cursor', 'copilot'] as const;
const at = (files: SkillFile[], suffix: string): string => files.find((f) => f.path.endsWith(suffix))?.text ?? '';

/** The text of one skill file in the render of every runtime, and the source itself, each with whitespace collapsed. */
function copies(suffix: string, key: SkillKey): Array<{ from: string; text: string }> {
  const out = [{ from: 'source ' + key, text: flat(source(key)) }];
  for (const rt of RUNTIMES) {
    const text = at(skillTargets(config([rt])), suffix);
    expect(text.length, rt + ' renders ' + suffix).toBeGreaterThan(0);
    out.push({ from: rt + ' ' + suffix, text: flat(text) });
  }
  return out;
}

/** The text from `from` up to the next `to`, which both must be present. */
function between(text: string, from: string, to: string, who: string): string {
  const a = text.indexOf(from);
  expect(a, who + ' lacks ' + from).toBeGreaterThanOrEqual(0);
  const b = text.indexOf(to, a);
  expect(b, who + ' lacks ' + to + ' after ' + from).toBeGreaterThan(a);
  return text.slice(a, b);
}

describe('the scout reference dispatches what the check printed (9-ac-9, D-04)', () => {
  it('risk:regression every copy of shared/scout.md step 2 dispatches exactly what the last printed line says and names no repair count (9-ac-9, D-04)', () => {
    const steps = copies('/accord/scout.md', 'shared/scout.md' as SkillKey).map((c) => ({ from: c.from, step: between(c.text, '2. **Exit 1.**', '3. **Skipped.**', c.from) }));
    for (const { from, step } of steps) {
      expect(step, from + ' dispatches what the check printed').toContain('dispatch exactly what');
      for (const start of ['retry', 'candidates:', 'ask the owner:']) expect(step, from + ' names the line start ' + start).toContain(start);
      expect(step, from + ' gives the same input file').toContain('the same input file the first dispatch had');
      expect(step, from + ' names no fixed number of repairs').not.toMatch(/\bonce\b/);
      expect(step, from + ' counts no second failure').not.toContain('exits 1 again');
    }
    expect(new Set(steps.map((s) => s.step)).size, 'step 2 is byte-identical across the four runtimes and the source').toBe(1);
  });

  it('risk:regression every copy of onboard/scan.md step 3 follows the printed line, keeps the corrected reply in its file and names no repair count (9-ac-9, D-04)', () => {
    const steps = copies('/accord-onboard/scan.md', 'onboard/scan.md' as SkillKey).map((c) => ({ from: c.from, step: between(c.text, '3. **Check.**', '4. **Counts.**', c.from) }));
    for (const { from, step } of steps) {
      expect(step, from + ' dispatches what the check printed').toContain('dispatch exactly what');
      expect(step, from + ' stops at the ask line').toContain('ask the owner:');
      expect(step, from + ' puts the corrected reply in the same file').toContain('in the same file');
      expect(step, from + ' keeps the checked-facts rule').toContain('Use only the facts whose `path:line` the check passed');
      expect(step, from + ' names no fixed number of repairs').not.toMatch(/\bonce\b/);
    }
    expect(new Set(steps.map((s) => s.step)).size, 'step 3 is byte-identical across the four runtimes and the source').toBe(1);
  });

  it('risk:regression the generated skills module renders the same step 2 and step 3 as the source files (9-ac-9)', () => {
    expect(flat(renderSkill('shared/scout.md' as SkillKey))).toContain('dispatch exactly what');
    expect(flat(renderSkill('onboard/scan.md' as SkillKey))).toContain('dispatch exactly what');
  });
});
