// Phase 12 G3 (12-ac-10, 12-ac-11, D-13, D-14, D-23): the audit skill gives the fix of each new gap and tells a cut scan as partial, the design record states the
// audit groups, the kind mark and the lint rule, and the release notes name them with the accepted risks. The helpers follow design-trust-text.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('../../../docs/design.md');
const releases = read('../../../CHANGELOG.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** The paragraph that opens with the bold name, up to the next blank line; empty when there is none. */
const paragraph = (name: string): string => {
  const start = design.indexOf(`**${name}.**`);
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return design.slice(start, end < 0 ? undefined : end);
};
/** The `## 0.30.0 — <date>` section of CHANGELOG.md, or `## Unreleased` before the release; empty when there is none. */
const unreleased = (): string => {
  let start = releases.indexOf('\n## 0.30.0 — ');
  if (start < 0) start = releases.indexOf('\n## Unreleased');
  if (start < 0) return '';
  const end = releases.indexOf('\n## ', start + 1);
  return releases.slice(start, end < 0 ? undefined : end);
};

const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: [runtime] });
const DIRS = { claude: '.claude/skills', cursor: '.agents/skills', codex: '.agents/skills', copilot: '.agents/skills' } as const;

it('risk:regression the rendered audit skill gives the fixes of the new gaps, each through /accord queue and only on the owner\'s yes, and stays within its caps (D-13, D-14)', () => {
  const bad: string[] = [];
  for (const runtime of ['claude', 'cursor', 'codex', 'copilot'] as const) {
    const raw = skillTargets(config(runtime)).find((f) => f.path === DIRS[runtime] + '/accord-audit/SKILL.md')?.text ?? '';
    if (raw === '') bad.push(runtime + ': accord-audit/SKILL.md is not rendered');
    const text = flat(raw);
    const at = text.indexOf('6. Give each code-quality and lesson gap its fix');
    const step = at < 0 ? '' : text.slice(at);
    for (const p of [
      '`file-too-long`',
      '`slop-hot-spot`',
      '`enforced-by-missing`',
      '`finding-kind-repeated`',
      '`/accord queue <idea>`',
      "only on the owner's yes",
      '`- <convention> — enforced by: <rule id or path>`',
      '`slop scan cut at <n> files`',
      'not of the whole tree',
    ])
      if (!step.includes(p)) bad.push(runtime + ' step 6 lacks: ' + p);
    if (Buffer.byteLength(raw, 'utf8') > 6000) bad.push(runtime + ' is over 6000 bytes');
    if (raw.split('\n').length > 120) bad.push(runtime + ' is over 120 lines');
  }
  expect(bad).toEqual([]);
});

it('risk:regression the design record states audit groups 4, 5 and 7, the kind mark of the record from 0.30.0 and the lint rule (D-13, D-14, D-20)', () => {
  const body = flat(design);
  expect(
    lacks(body, [
      '`rule-changed-after-merge`',
      'audit` group 7',
      'or a merge queue',
      'There is no `accord rules confirm` and no `accord rules show`',
      'the review budget of 3',
      '`file-too-long`',
      '`slop-hot-spot`',
      '`slop scan cut at <n> files`',
      '`enforced-by-missing`',
      '`lint.conventions-enforced-by`',
      '`finding-kind-repeated`',
      '`finding-kind-other`',
      'at most the top five',
      'time box of 10 seconds',
    ]),
  ).toEqual([]);
  const record = flat(paragraph('Record verb'));
  expect(record, 'docs/design.md has no **Record verb.** paragraph').not.toBe('');
  expect(lacks(record, ['` — kind: <id>`', 'FINDING_KINDS', '0.30.0', 'FINDING_KIND_FROM', 'no strictness level lowers it'])).toEqual([]);
});

it('risk:regression the release notes name the kind mark and its cut-off, both audit groups, the lint rule and the accepted risks (D-13, D-14, D-23)', () => {
  const notes = flat(unreleased());
  expect(notes, 'CHANGELOG.md has no ## Unreleased section').not.toBe('');
  expect(
    lacks(notes, [
      '` — kind: <id>`',
      'From 0.30.0',
      'a ticket in flight is not blocked',
      'no strictness level lowers that refusal',
      'a finding with no kind blocks its ticket until the line is fixed',
      '`file-too-long`',
      '`slop-hot-spot`',
      '`enforced-by-missing`',
      '`finding-kind-repeated`',
      '`lint.conventions-enforced-by`',
      'does not fail `accord lint` or CI until a team raises the rule',
      '`strictness.levels`',
    ]),
  ).toEqual([]);
});

it('risk:regression every rule id and gap id G3 added appears in the Unreleased section of the release notes (12-ac-10, 12-ac-11)', () => {
  const notes = unreleased();
  expect(notes, 'CHANGELOG.md has no ## Unreleased section').not.toBe('');
  const ids = ['lint.conventions-enforced-by', 'finding-kind-repeated', 'file-too-long', 'slop-hot-spot', 'enforced-by-missing'];
  expect(ids.filter((id) => !notes.includes(id))).toEqual([]);
});

/** The paragraph of `**Group 7.**` flattened, up to the next bold name; empty when the design record has none. */
const group7 = (): string => {
  const body = flat(design);
  const at = body.indexOf('**Group 7.**');
  if (at < 0) return '';
  const next = body.indexOf(' **', at + 12);
  return body.slice(at, next < 0 ? undefined : next);
};

// one case per gap id of group 7 (D-09a, D-14, D-15, D-18): the design record names it where the paragraph says what raises it
for (const id of ['product-empty', 'glossary-term-missing', 'glossary-code-missing', 'product-over-cap', 'rule-test-missing', 'candidate-ready', 'candidate-stale', 'rule-changed-after-merge']) {
  it(`risk:regression the design record names the group 7 gap \`${id}\``, () => {
    expect(group7(), 'docs/design.md has no **Group 7.** paragraph').not.toBe('');
    expect(group7()).toContain('`' + id + '`');
  });
}

it('risk:regression the group 7 paragraph says how the identifiers are found, that nothing is a lint or gate finding, the stale age and the main repository scope (D-09a, D-15, D-18)', () => {
  expect(lacks(group7(), ['one `git grep`', 'never a lint or gate finding', 'with no test report', '90 days', 'main repository', 'accord rules write', 'accord candidates write'])).toEqual([]);
});
