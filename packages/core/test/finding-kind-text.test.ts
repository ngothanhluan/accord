// The reviewer, the review record skill and lane S teach the kind mark `accord record round` checks. The ids a reviewer reads are the ids of FINDING_KINDS, the ui and smell ids number the bullets
// of their two lens templates, and the marks of the record format name the kind. Asserted over the RENDERED text.
import { expect, it } from 'vitest';
import { FINDING_KINDS, agentTargets, skillTargets, templates, withoutMarker } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config = (ui?: AccordConfig['ui']): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev', 'designer'],
  runtimes: ['claude'],
  ...(ui === undefined ? {} : { ui }),
});

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
const bodyOf = (text: string): string => withoutMarker(text).split('\n---\n').slice(1).join('\n---\n');

/** The three renders of the reviewer definition: the plain reviewer, the UI reviewer (when `ui.review` is set) and the final reviewer. */
const reviewers = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const f of agentTargets(config({ review: 'impeccable' }))) {
    if (/\/accord-(reviewer|reviewer-ui|final-reviewer)\.md$/.test(f.path)) out[f.path] = f.text;
  }
  return out;
};

/** The paragraph that opens with the Kinds line, up to the next blank line. */
const kindsBlock = (text: string): string => {
  const lines = bodyOf(text).split('\n');
  const start = lines.findIndex((l) => l.startsWith('Kinds (from ruleset 0.30.0, one per Must or Should):'));
  if (start < 0) return '';
  let end = start + 1;
  while (end < lines.length && lines[end].trim() !== '') end += 1;
  return lines.slice(start, end).join('\n');
};

/** The rendered text of the skill file whose path ends in `path`, for the claude runtime. */
const skill = (path: string): string => skillTargets(config()).find((f) => f.path.endsWith(path))?.text ?? '';

const bullets = (template: string): string[] => template.split('\n').filter((l) => l.startsWith('- '));

it('risk:regression the rendered reviewer, UI reviewer and final reviewer each hold a Kinds block whose backticked ids equal FINDING_KINDS exactly (12-ac-10, D-13, D-19)', () => {
  const all = reviewers();
  expect(Object.keys(all).sort()).toEqual(['.claude/agents/accord-final-reviewer.md', '.claude/agents/accord-reviewer-ui.md', '.claude/agents/accord-reviewer.md']);
  for (const [path, text] of Object.entries(all)) {
    const block = kindsBlock(text);
    expect(block, path + ' has no Kinds block').not.toBe('');
    const ids = [...block.matchAll(/`([a-z0-9:-]+)`/g)].map((m) => m[1]);
    expect(new Set(ids).size, path + ' repeats an id').toBe(ids.length);
    expect(ids.length, path + ' id count').toBe(FINDING_KINDS.length);
    expect([...ids].sort(), path + ' ids').toEqual([...FINDING_KINDS].sort());
    // the list promises "the order the reviewer's checklists name them", so the block names them in the list's order
    expect(ids, path + ' id order').toEqual([...FINDING_KINDS]);
    // grouped by intent, quality, integration, ui and smell, one list item per group, in that order
    const items = block.split('\n').filter((l) => l.startsWith('- '));
    expect(items.map((l) => /`(\w+):/.exec(l)?.[1]), path + ' groups').toEqual(['intent', 'quality', 'integration', 'ui', 'smell']);
  }
});

it('risk:regression the ui ids number the bullets of lens-ui.md and the smell ids the item bullets of lens-smell.md, whose last bullet is a rule (12-ac-10, D-19)', () => {
  const ui = bullets(templates['lens-ui.md']);
  const smell = bullets(templates['lens-smell.md']);
  expect(ui.length).toBe(5);
  expect(smell.length).toBe(12);
  expect(smell[smell.length - 1]).toMatch(/^- Every finding names its failing case or cost/);
  expect(FINDING_KINDS.filter((k) => k.startsWith('ui:')).length, 'ui ids').toBe(ui.length);
  expect(FINDING_KINDS.filter((k) => k.startsWith('smell:')).length, 'smell ids').toBe(smell.length - 1);
});

it('risk:regression the reviewer says each Must and Should carries kind: <id> from ruleset 0.30.0 and names slop:<kind>, other, lens:<name>, the risk mark and that a new id is a change to accord (12-ac-10, D-13, D-19, D-20)', () => {
  for (const [path, text] of Object.entries(reviewers())) {
    const body = bodyOf(text);
    const line = flat(body.split('\n').find((l) => l.startsWith('- From ruleset 0.30.0 each Must and Should ends its block with `kind: <id>`')) ?? '');
    expect(line, path + ' has no kind bullet').not.toBe('');
    expect(
      lacks(line, [
        '`kind: <id>`',
        '`slop:<kind>`',
        '`## Slop`',
        '`other`',
        'never force an id',
        '`lens:<name>`',
        'a finding with a `risk:` mark carries a kind as well',
        'a new id is a change to accord, never one you make up',
      ]),
    ).toEqual([]);
    // the Findings bullet the rule cover quotes is unchanged and the kind rule is a bullet of its own
    expect(flat(body)).toContain('the lens it comes from, one file and line, or `none` when it has no file, and a concrete failing case');
    expect(line).not.toContain('the lens it comes from');
  }
});

it('risk:regression the reply template shows kind: <id> under rests on: (12-ac-10, D-13)', () => {
  for (const [path, text] of Object.entries(reviewers())) {
    const fence = /```\n([\s\S]*?)\n```/.exec(bodyOf(text))?.[1] ?? '';
    const lines = fence.split('\n');
    const at = lines.findIndex((l) => l.startsWith('   rests on:'));
    expect(at, path + ' reply template has no rests on line').toBeGreaterThan(0);
    expect(lines[at + 1], path).toBe('   kind: <id from Kinds>');
  }
});

it('risk:regression the quality lens correctness item keeps its words and points to the quality defect-class kinds of the Kinds block (12-ac-10, D-19)', () => {
  for (const [path, text] of Object.entries(reviewers())) {
    const item = bodyOf(text).split('\n').find((l) => l.startsWith('- Correctness and safety')) ?? '';
    expect(item, path + ' lost the correctness item').not.toBe('');
    expect(item, path).toBe('- Correctness and safety: a finding here takes one of the quality defect-class kinds of the Kinds block below.');
    expect(item).not.toMatch(/`/);
  }
});

it('risk:regression the review record skill names the kind mark among the marks of a version 2 finding, written by accord record round from the reviewer kind line (12-ac-10, D-13)', () => {
  const text = flat(skill('/review-record.md'));
  expect(text.length, 'review-record.md is missing from the render output').toBeGreaterThan(0);
  expect(lacks(text, [' — kind: <id>', 'From ruleset 0.30.0', "from the reviewer's `kind:` line", '`lens:<name>` written by accord for a team lens', "refuse a Must or Should with no kind or a kind not on the reviewer's Kinds list"])).toEqual([]);
});

it('risk:regression lane S says a Must or Should of a ticket claimed at 0.30.0 or later carries kind: <id>, which accord record round refuses without (12-ac-10, D-13)', () => {
  const text = flat(skill('/lane-s.md'));
  expect(text.length, 'lane-s.md is missing from the render output').toBeGreaterThan(0);
  expect(lacks(text, ['a quote of at least three words. From ruleset 0.30.0 a Must or Should of a ticket claimed at 0.30.0 or later also carries ` — kind: <id>`', '`accord record round` refuses one without it'])).toEqual([]);
});
