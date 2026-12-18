// GitHub #549: the intent stage asks, when the scenarios are written, which of them describe what a user sees and whether that screen is in this repository or in another one that
// `repos:` names. A scenario a user sees is tagged `@ui`; a screen here sets `ui: true`, a screen elsewhere sets `ui_repo: <name>` and keeps `ui: false`, so a ticket whose screen is in
// another repository never enters the UI build path. The type-change copy list of ids.md names `ui_repo` right after `ui`. Asserted over the RENDERED text of every tool a runtime loads.
import { expect, it } from 'vitest';
import { skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { DONE_RULES, READY_RULES } from '../src/gate/rules.js';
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

interface Rendered {
  label: string;
  text: string;
}

/** The rendered text of every intent stage file of every runtime, one per skill directory a runtime loads. */
function renderedIntent(): Rendered[] {
  return RUNTIMES.flatMap((runtime) => {
    const targets = skillTargets(config(runtime));
    return skillDirs(config(runtime)).map((dir) => {
      const path = stagePath('intent', undefined, dir);
      return { label: `${runtime}: ${path}`, text: targets.find((t) => t.path === path)?.text ?? '' };
    });
  });
}

/** Every rendered ids.md of every runtime: one per skill directory that carries it. */
function renderedIds(): Rendered[] {
  return RUNTIMES.flatMap((runtime) =>
    skillTargets(config(runtime))
      .filter((t) => t.path.endsWith('/ids.md'))
      .map((t) => ({ label: `${runtime}: ${t.path}`, text: t.text })),
  );
}

it('risk:regression every runtime renders the intent question about where a user sees a screen, inside step 6, with the step 5 and 6 headings unchanged (GitHub #549)', () => {
  const bad: string[] = [];
  const files = renderedIntent();
  if (files.length === 0) bad.push('intent.md is not rendered');
  for (const f of files) {
    if (f.text === '') {
      bad.push(`${f.label}: not rendered`);
      continue;
    }
    const step6 = f.text.indexOf('6. **Write the ticket**');
    const step7 = f.text.indexOf('7. **Write back**');
    if (!f.text.includes('5. **One question per message**')) bad.push(`${f.label}: the step 5 heading changed`);
    if (step6 < 0 || step7 < step6) {
      bad.push(`${f.label}: the step 6 or step 7 heading is missing`);
      continue;
    }
    const inside = flat(f.text.slice(step6, step7));
    const missing = lacks(inside, ['what a user sees', 'in this repository', '`repos:`', '`@ui`', '`ui: true`', '`ui_repo: <name>`', 'keep `ui: false`']);
    if (missing.length > 0) bad.push(`${f.label}: step 6 lacks ${missing.join(', ')}`);
  }
  expect(bad).toEqual([]);
});

it('risk:regression the rendered intent text names no rule id, no warning and no capitalised Ready or Done (GitHub #549)', () => {
  const ids = [...new Set([...READY_RULES, ...DONE_RULES].map((r) => r.id))];
  // The two discuss rules are the intent stage's own signal and were named before this paragraph; the new paragraph names none.
  const allowed = new Set(['gate.discuss-missing', 'gate.discuss-unmapped']);
  const bad: string[] = [];
  for (const f of renderedIntent()) {
    const step6 = f.text.indexOf('6. **Write the ticket**');
    const step7 = f.text.indexOf('7. **Write back**');
    const paragraph = step6 < 0 || step7 < step6 ? '' : f.text.slice(step6, step7);
    if (paragraph === '') bad.push(`${f.label}: step 6 not found`);
    for (const id of ids) if (!allowed.has(id) && f.text.includes(id)) bad.push(`${f.label}: names ${id}`);
    if (/\bwarnings?\b/i.test(f.text)) bad.push(`${f.label}: names a warning`);
    if (/\b(?:Ready|Done)\b(?! when\b)/.test(f.text)) bad.push(`${f.label}: names a gate verdict`);
  }
  expect(bad).toEqual([]);
});

it('risk:regression every rendered ids.md lists ui_repo in the type-change copy list right after ui (GitHub #549, D-04)', () => {
  const files = renderedIds();
  // accord, accord-debug, accord-resolve-pr and accord-upgrade carry one ids.md each, in every runtime that loads skills.
  expect(files.length).toBeGreaterThanOrEqual(4);
  const bad = files.filter((f) => !flat(f.text).includes('`title`, `ui`, `ui_repo`, `design`,')).map((f) => f.label);
  expect(bad).toEqual([]);
});
