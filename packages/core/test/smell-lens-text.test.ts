// Phase 10.1.1 plan 09 (D-18): the review agents know the built-in `smell` lens plan 04 added. accord-reviewer's contract for lens `smell` is the checklist of `### Lens smell (built in)` in its package, each finding names
// its concrete failing case or cost, and a hit the package's `## Slop` already lists is not repeated; the review-lenses reference dispatches it as its package line says and keeps `## Slop`
// for the pattern-matched hits. Asserted over the RENDERED text.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, SMELL_LENS, skillTargets, withoutMarker } from '../src/index.js';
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
const bodyOf = (text: string): string => withoutMarker(text).split('\n---\n').slice(1).join('\n---\n');

/** The text of `text` from the first occurrence of `from` to the next occurrence of `to` (or the end). */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  if (start < 0) return '';
  const end = text.indexOf(to, start + from.length);
  return end < 0 ? text.slice(start) : text.slice(start, end);
}

/** The rendered `.claude` agent `role`, the only runtime new work is proven in (Claude Code first). */
const agent = (role: string): string => agentTargets(config('claude')).find((f) => f.path === `.claude/agents/accord-${role}.md`)?.text ?? '';

it('risk:regression accord-reviewer names lens smell, makes the package checklist its contract, asks for a concrete failing case or cost and does not repeat a ## Slop hit (D-18)', () => {
  const text = agent('reviewer');
  expect(text.length, 'accord-reviewer.md is missing from the render output').toBeGreaterThan(0);
  const body = bodyOf(text);
  const line = flat(body.split('\n').find((l) => l.startsWith('- Lens `smell`')) ?? '');
  expect(line, 'no lens smell line').not.toBe('');
  expect(lacks(line, ['`### Lens smell (built in)`', 'your contract', 'concrete failing case or cost', '`## Slop`', 'not repeated', '0.29.0'])).toEqual([]);
  // the lens list of the opening line still names every other lens
  expect(lacks(flat(text), ['Lens `ui`', 'Lens `intent`', 'Lens `quality`'])).toEqual([]);
  // the approach-risk answer paragraph (#521), the Safe alone paragraph and the slice-integration bullet (#523) add lines to the reviewer's body, so the cap is 78
  expect(body.split('\n').length, 'reviewer body lines').toBeLessThanOrEqual(78);
});

it('risk:regression the review-lenses reference sends the smell lens to accord-reviewer as its line says and keeps ## Slop for the pattern-matched hits (D-18)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const targets = skillTargets(config(runtime));
    for (const dir of skillDirs(config(runtime))) {
      const raw = targets.find((t) => t.path === besidePath('review', 'review-lenses.md', dir))?.text ?? '';
      const label = `${runtime}: ${dir}`;
      if (raw === '') {
        bad.push(label + ' review-lenses.md is missing');
        continue;
      }
      const text = flat(raw);
      const step1 = between(text, '1. **Dispatch.**', '2. **Record.**');
      for (const p of lacks(step1, ['built-in `smell` lens', '`accord-reviewer` with lens `smell`', '`### Lens smell (built in)`'])) bad.push(label + ' step 1 lacks: ' + p);
      const step3 = between(text, '3. **Its findings**', '4. **A refusal.**');
      for (const p of lacks(step3, ['`smell`', 'blocks like any built-in finding', '`## Slop`', 'pattern-matched hits'])) bad.push(label + ' step 3 lacks: ' + p);
      if (Buffer.byteLength(raw, 'utf8') > 6000) bad.push(label + ' review-lenses.md is over 6000 bytes');
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression the smell lens reads the glossary from the package block and is skipped where the package holds none, never by a path (14-07 R1 D-02)', () => {
  const line = flat(SMELL_LENS.body.split('\n').find((l) => l.startsWith('- A name that drifts from the glossary')) ?? '');
  expect(line, 'no glossary line in the smell lens').not.toBe('');
  expect(lacks(line, ['`## Glossary` block', 'skips this check', 'pull request review by the foreign reviewer'])).toEqual([]);
  // no path of the product folder and no instruction to read the working tree or an exported head
  for (const never of ['product/', 'working tree', 'exported head']) expect(line, never).not.toContain(never);
});
