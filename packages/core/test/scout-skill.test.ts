// Phase 9 plan 06 (D-02, D-04, 9-ac-2, 9-ac-9): the shipped scout reference and the onboarding scan tell the session to dispatch exactly what `accord scout check` printed,
// with no fixed repair count; docs/design.md states the ladder and its parity exception; this repository's scout starts at AGENT_DEFAULTS. The text is read with whitespace
// collapsed, so a phrase wrapped across two lines is still found. Every rendered copy is derived from `skillTargets` for each runtime, never from a path list of its own.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { agentTargets, AGENT_DEFAULTS, loadConfig, renderSkill, skillTargets } from '../src/index.js';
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
      expect(step, from + ' says what an attempts not kept line means (WR-01)').toContain('an `attempts not kept:` line before it means the count is lost');
    }
    expect(new Set(steps.map((s) => s.step)).size, 'step 2 is byte-identical across the four runtimes and the source').toBe(1);
  });

  it('risk:regression every copy of onboard/scan.md step 3 follows the printed line, keeps the corrected reply in its file and names no repair count (9-ac-9, D-04)', () => {
    const steps = copies('/accord-onboard/scan.md', 'onboard/scan.md' as SkillKey).map((c) => ({ from: c.from, step: between(c.text, '3. **Check.**', '4. **Counts.**', c.from) }));
    for (const { from, step } of steps) {
      expect(step, from + ' dispatches what the check printed').toContain('dispatch exactly what');
      expect(step, from + ' stops at the ask line').toContain('ask the owner:');
      expect(step, from + ' says what an attempts not kept line means (WR-01)').toContain('an `attempts not kept:` line before it means the count is lost');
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

const root = fileURLToPath(new URL('../../../', import.meta.url));
const repoFile = (path: string): string => readFileSync(root + path, 'utf8');
type MustStay = { item: string; file: string; phrase?: string };
const pinned = (JSON.parse(repoFile('scripts/must-stay.json')) as MustStay[]).filter((e) => e.file === 'packages/core/skills/shared/scout.md' && typeof e.phrase === 'string');

describe('the scout reference saves the report and its attempts, and the design states the ladder (9-ac-9, D-01, D-04, D-08)', () => {
  it('risk:regression every copy of shared/scout.md keeps each file of its own, the skipped line and the save with its records, and every pinned phrase (9-ac-9, D-04, D-08)', () => {
    expect(pinned.length, 'scripts/must-stay.json pins two phrases of shared/scout.md').toBe(2);
    for (const c of copies('/accord/scout.md', 'shared/scout.md' as SkillKey)) {
      const one = between(c.text, '1. **Check.**', '2. **Exit 1.**', c.from);
      expect(one, c.from + ' step 1 gives each new scout a file of its own').toContain('Write each new scout\'s reply, verbatim, to a file of its own');
      expect(one, c.from + ' step 1 says why').toContain("since the check counts a scout's repairs by that file");
      const three = between(c.text, '3. **Skipped.**', '4. **Save.**', c.from);
      expect(three, c.from + ' step 3 keeps the rule').toContain('Never write it to get past the check.');
      expect(three, c.from + ' step 3 saves an accepted report with step 4').toContain("saved with step 4's command");
      const four = between(c.text, '4. **Save.**', '5. **Approval.**', c.from);
      expect(four, c.from + ' step 4 commits the attempts').toContain('accord/tickets/<id>/scout-runs/');
      for (const e of pinned) expect(c.text, c.from + ' keeps ' + e.item).toContain(flat(e.phrase ?? ''));
    }
  });

  const design = flat(repoFile('docs/design.md'));
  const ladder = ((): string => {
    const a = design.indexOf('**Scout ladder and records.**');
    expect(a, 'docs/design.md has the Scout ladder and records paragraph').toBeGreaterThanOrEqual(0);
    expect(design.indexOf('**Scout ladder and records.**', a + 1), 'only one such paragraph').toBe(-1);
    const b = design.indexOf(' **', a + 10);
    return design.slice(a, b < 0 ? undefined : b);
  })();

  it('risk:regression docs/design.md states the four rungs in order, the start, the rule above it and the uncounted candidate pass (9-ac-9, D-01, D-02, D-07)', () => {
    const at = ['haiku low', 'haiku high', 'sonnet medium', 'opus medium'].map((r) => ladder.indexOf(r));
    expect(at.every((n) => n >= 0), 'all four rungs named: ' + at.join(',')).toBe(true);
    expect([...at].sort((x, y) => x - y), 'in the order of the ladder').toEqual(at);
    for (const phrase of [
      '`models.scout`',
      'rank',
      'at most 3',
      'counted by the CLI',
      '24 hours',
      '30 days',
      'at most 12',
      'one `## Wiring` line per candidate',
      'own budget',
      'does not count toward the 30-line cap',
      'never enforces',
      'uncounted',
      'never for a saved report',
    ]) expect(ladder, 'the paragraph holds ' + phrase).toContain(phrase);
  });

  it('risk:regression docs/design.md states the records, what is not recorded, the scoring truth and its rebase limit, and the suggestions rule (9-ac-9, D-08, D-09, D-10, D-11)', () => {
    for (const phrase of [
      'accord/tickets/<id>/scout-runs/<NNN>-<hash8>.json',
      '`--save`',
      'a ladder abandoned before a save',
      '`accord approve`',
      'the epic scout',
      'the onboarding scan',
      'recall',
      'computed from git',
      'never written at `gate done`',
      'merged by rebase',
      '`accord dashboard --suggestions`',
      'the last 5 scored tickets',
      'at least 4 of the 5',
      'at most 2 of the 5',
      'only on the owner\'s yes',
      '`<name>:<path>`',
    ]) expect(ladder, 'the paragraph holds ' + phrase).toContain(phrase);
  });

  it('risk:regression docs/design.md declares the parity exception, the rung that changes nothing and the two overrides (9-ac-9, D-01)', () => {
    const exception = ladder.slice(ladder.indexOf('Parity exception'));
    expect(exception.length, 'the paragraph holds a Parity exception').toBeLessThan(ladder.length);
    for (const phrase of [
      'Claude Code only',
      'on Cursor, Codex and Copilot the dispatch repeats the configured model',
      'Haiku 4.5',
      'Amazon Bedrock',
      'Google Cloud',
      'Microsoft Foundry',
      'changes nothing and is still taken',
      'v2.1.292',
      '`CLAUDE_CODE_SUBAGENT_MODEL_FORCE`',
      '`CLAUDE_CODE_EFFORT_LEVEL`',
    ]) expect(exception, 'the exception holds ' + phrase).toContain(phrase);
  });

  it('risk:regression the scout row of the Routing table and the CLI list name haiku low with round r3 and the ladder, and the README rows name the flag and the wiring answers (9-ac-9, D-02)', () => {
    const row = design.split('\n').join(' ').match(/\| `scout` \| `accord-scout` \| haiku, low \|[^|]*\|/)?.[0] ?? '';
    expect(row, 'the scout row exists').not.toBe('');
    for (const phrase of ['6 of 8', 'haiku high', 'sonnet medium', 'opus medium']) expect(row, 'the scout row holds ' + phrase).toContain(phrase);
    expect(design, 'the CLI list names the ladder line of scout check').toMatch(/accord scout check <file> --ticket <id> --save \[--into <path>\] # [^`]*ladder/);
    expect(design, 'the CLI list names --suggestions').toMatch(/accord dashboard \[--json\] \[--suggestions\] #/);
    const readme = repoFile('README.md');
    expect(readme.split('\n').filter((l) => l.startsWith('| `accord dashboard [--json] [--suggestions]`')), 'one dashboard row with the flag').toHaveLength(1);
    expect(readme, 'the dashboard row says what the flag adds and who passes it').toContain('`--suggestions` adds scout suggestions from the last tickets\' run records, text only; `/accord` passes it, the pane never does');
    const scoutRow = readme.split('\n').find((l) => l.startsWith('| `accord scout check <file>')) ?? '';
    expect(scoutRow, 'the scout check row ends with the next dispatch up the ladder').toContain('next dispatch up the ladder');
    expect(scoutRow, 'the scout check row says wiring candidates are answered under ## Wiring').toContain('`## Wiring`');
  });
});

describe("this repository's scout starts at the shipped default (9-ac-2, D-02)", () => {
  it('risk:regression accord/config.yml has no scout entry under models, keeps executor and planner, and records the Decision (9-ac-2, D-02)', () => {
    const text = repoFile('accord/config.yml');
    const { config, findings } = loadConfig('accord/config.yml', text);
    expect(findings, 'the config parses clean').toEqual([]);
    expect(config?.models, 'models keeps executor and planner').toMatchObject({ executor: expect.anything(), planner: expect.anything() });
    expect(Object.keys(config?.models ?? {}), 'no scout key under models').not.toContain('scout');
    expect(text, 'a comment records the Decision').toMatch(/# Phase 9 D-02 reverses ST-LN-47 D-02[^\n]*6 of 8/);
    expect(text, 'the ST-LN-47 comment is gone').not.toContain('ST-LN-47 D-02: the scout moves to sonnet');
  });

  it('risk:regression the rendered .claude/agents/accord-scout.md names the default model and effort (9-ac-2, D-02)', () => {
    const rendered = repoFile('.claude/agents/accord-scout.md');
    expect(rendered).toContain('model: "' + AGENT_DEFAULTS.scout.model + '"');
    expect(rendered).toContain('effort: "' + AGENT_DEFAULTS.scout.effort + '"');
    expect(AGENT_DEFAULTS.scout, 'the shipped default is haiku, low').toEqual({ model: 'haiku', effort: 'low' });
    const { config } = loadConfig('accord/config.yml', repoFile('accord/config.yml'));
    const file = agentTargets(config as NonNullable<typeof config>).find((f) => f.path === '.claude/agents/accord-scout.md');
    expect(file?.text, 'the render of this repository config is the tracked file').toBe(rendered);
  });
});
