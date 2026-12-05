// Phase 10.1.1 plan 07 (D-15, D-17, D-19; GitHub #465): the agent half of design first, asserted over the RENDERED text of every tool a runtime loads, not the source files.
// The planner drafts the three labelled approach lines, approach step 2 writes the chosen option's three lines into the ticket, the critic checks them (D-15, D-17);
// the audit proposes layer and pattern lines (D-17); the executor and verify run the architecture command (D-19), the verify rule living in verify-architecture.md.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets, withoutMarker } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { besidePath } from './helpers/stage-files.js';

const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev', 'designer'],
  runtimes: [runtime],
});

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');
const lineCount = (text: string): number => text.split('\n').length;
const bodyOf = (text: string): string => withoutMarker(text).split('\n---\n').slice(1).join('\n---\n');

/** The text of `text` from the first occurrence of `from` to the next occurrence of `to` (or the end). */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  if (start < 0) return '';
  const end = text.indexOf(to, start + from.length);
  return end < 0 ? text.slice(start) : text.slice(start, end);
}

interface Rendered {
  label: string;
  text: string;
  raw: string;
  paths: ReadonlySet<string>;
  dir: string;
}

/** Every rendered `file` beside the accord stages (`<dir>/accord/<file>`), one per skill directory a runtime loads. */
function rendered(file: string): Rendered[] {
  return RUNTIMES.flatMap((runtime) => {
    const targets = skillTargets(config(runtime));
    const paths = new Set(targets.map((t) => t.path));
    return skillDirs(config(runtime)).map((dir) => {
      const path = besidePath('approach', file, dir);
      const raw = targets.find((t) => t.path === path)?.text ?? '';
      return { label: `${runtime}: ${path}`, text: flat(raw), raw, paths, dir };
    });
  });
}

/** The rendered `.claude` agent `role`, the only runtime new work is proven in (Claude Code first). */
const agent = (role: string): string => agentTargets(config('claude')).find((f) => f.path === `.claude/agents/accord-${role}.md`)?.text ?? '';

const LABELS = ['`- Layers and ports:`', '`- Follows:`', '`- New pattern:`'] as const;
const BARE_LABELS = ['Layers and ports:', 'Follows:', 'New pattern:'] as const;

it('risk:regression approach step 2 writes the chosen option\'s three labelled lines into ## Approach and step 4 keeps them (D-15)', () => {
  const bad: string[] = [];
  const files = rendered('approach.md');
  if (files.length === 0) bad.push('approach.md is not rendered');
  for (const f of files) {
    if (f.text === '') {
      bad.push(f.label + ' is missing');
      continue;
    }
    const step2 = between(f.text, '2. **Options.**', '3. **Critique.**');
    for (const p of lacks(step2, LABELS)) bad.push(f.label + ' step 2 lacks: ' + p);
    for (const p of lacks(step2, ['never its reasons, its risk line, the other options or the `Recommended` line'])) bad.push(f.label + ' step 2 lacks: ' + p);
    const step4 = between(f.text, '4. **Write `## Approach`**', '5. **The owner');
    for (const p of lacks(step4, [...LABELS, 'none — <reason>', '`accord gate ready`'])) bad.push(f.label + ' step 4 lacks: ' + p);
    if (bytes(f.raw) > 6000) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 6000');
  }
  expect(bad).toEqual([]);
});

it('risk:regression the planner in direction mode drafts the three lines from code, conventions, then a principle beside a need, and drops a pattern that names no need (D-15, D-17)', () => {
  const text = agent('planner');
  expect(text.length, 'accord-planner.md is missing from the render output').toBeGreaterThan(0);
  const mode = flat(between(text, '## Mode direction', '## Mode discuss'));
  const bad = lacks(mode, [...LABELS, 'none — <reason>', 'scout.md', 'conventions', 'SOLID', 'only beside a concrete need', 'names no need', 'you drop it']);
  expect(bad).toEqual([]);
  // the source order of the three sources: the code first, then the team's conventions, then a general principle
  expect(mode.indexOf('scout.md')).toBeLessThan(mode.indexOf('conventions'));
  expect(mode.indexOf('conventions')).toBeLessThan(mode.indexOf('SOLID'));
  expect(lineCount(bodyOf(text)), 'planner body lines').toBeLessThanOrEqual(60);
});

it('risk:regression the critic in approach mode checks the three lines and reports an empty line, a Follows file that does not exist and a pattern that names no need (D-15, D-17)', () => {
  const text = agent('critic');
  expect(text.length, 'accord-critic.md is missing from the render output').toBeGreaterThan(0);
  const mode = flat(between(text, 'Mode `approach`:', 'Mode `plan`:'));
  const bad = lacks(mode, [...BARE_LABELS, 'missing or empty', 'does not exist', 'one-implementation abstraction', 'concrete defect', 'never alone', 'Should']);
  expect(bad).toEqual([]);
  expect(lineCount(bodyOf(text)), 'critic body lines').toBeLessThanOrEqual(67);
});


it('risk:regression no rendered planner text tells it to write the architecture command on a verify line (D-19)', () => {
  const text = flat(agent('planner'));
  expect(text).not.toMatch(/architecture command[^.]*verify:/i);
  expect(text).not.toMatch(/tests\.architecture/);
});
