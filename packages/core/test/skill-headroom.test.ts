// Keeps room under the 6000-byte rendered cap in the three busiest skill files (accord/SKILL.md, review.md, verify.md). Each was within a few bytes of the cap, so the next sentence anyone
// added failed the build; the owner chose to move text into sibling files so that a later sentence has room. The bound here is 5700 bytes, about 300 under the cap, on the file as
// the claude runtime renders it. The older, looser byte bounds in other tests stay as they are: each still passes on a smaller file.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const HEADROOM_BYTES = 5700;

const config: AccordConfig = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: ['claude'],
};

const targets = skillTargets(config);
const rendered = (file: string): string => targets.find((t) => t.path === `.claude/skills/accord/${file}`)?.text ?? '';
const source = (file: string): string => readFileSync(fileURLToPath(new URL(`../skills/accord/${file}`, import.meta.url)), 'utf8');
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

it('risk:regression the rendered accord/SKILL.md stays at most 5700 bytes, so a later sibling name fits under the cap (D-08)', () => {
  const text = rendered('SKILL.md');
  expect(text, 'accord/SKILL.md is not rendered').not.toBe('');
  expect(bytes(text)).toBeLessThanOrEqual(HEADROOM_BYTES);
});

it('risk:regression the lane routes live in the lane-routes sibling, loaded and named from accord/SKILL.md, and are gone from SKILL.md (D-08)', () => {
  const skill = rendered('SKILL.md');
  const sibling = rendered('lane-routes.md');
  expect(sibling, 'lane-routes.md is not rendered').not.toBe('');
  expect(source('lane-routes.md').startsWith('---\nkind: reference\n---\n')).toBe(true);
  expect(source('SKILL.md')).toMatch(/^loads: \[.*accord\/lane-routes\.md.*\]$/m);
  expect(sibling).toContain('## A lane: `./continue.md` and the change route');
  expect(sibling).toContain('A ticket without `lane:` follows the 0.1.0 contract. Offer to add `lane: M` and the lane headings; do it only on a yes.');
  expect(skill).not.toContain('## A lane: `./continue.md` and the change route');
  expect(skill).not.toContain('A ticket without `lane:` follows the 0.1.0 contract');
  for (const name of ['lane-routes', 'lane', 'scout', 'finish', 'pr-wait']) expect(skill, `SKILL.md does not name ./${name}.md`).toContain(`./${name}.md`);
});

it('risk:regression the rendered accord/review.md stays at most 5700 bytes, so the next review sentence fits under the cap (D-08)', () => {
  const text = rendered('review.md');
  expect(text, 'accord/review.md is not rendered').not.toBe('');
  expect(bytes(text)).toBeLessThanOrEqual(HEADROOM_BYTES);
});

it('risk:regression the review classify routing lives in the review-classify sibling, loaded and named from accord/SKILL.md, and is gone from review.md (D-08)', () => {
  const stage = rendered('review.md');
  const skill = rendered('SKILL.md');
  const sibling = rendered('review-classify.md');
  expect(sibling, 'review-classify.md is not rendered').not.toBe('');
  expect(source('review-classify.md').startsWith('---\nkind: reference\n---\n')).toBe(true);
  expect(source('SKILL.md')).toMatch(/^loads: \[.*accord\/review-classify\.md.*\]$/m);
  expect(skill).toContain('./review-classify.md');
  expect(stage).toContain('./review-classify.md');
  for (const moved of [
    'Copy every Ruling in its report',
    'A plan gap goes back to `./plan.md` as a re-plan, where the critic runs again; with the plan stage off, stop and ask the owner.',
    'An intent gap stops the run and asks the owner.',
    'From ruleset 0.24.0 no Nice goes to the ledger; an earlier `ruleset:` line, or none, keeps it under `## Deferred`, not fixed.',
  ]) {
    expect(sibling, `review-classify.md lacks: ${moved}`).toContain(moved);
    expect(stage, `review.md still holds: ${moved}`).not.toContain(moved);
  }
});

it('risk:regression the rendered accord/verify.md stays at most 5700 bytes, so the next verify sentence fits under the cap (D-08)', () => {
  const text = rendered('verify.md');
  expect(text, 'accord/verify.md is not rendered').not.toBe('');
  expect(bytes(text)).toBeLessThanOrEqual(HEADROOM_BYTES);
});

it('risk:regression the owner report bullets live in the verify-report sibling, loaded and named from accord/SKILL.md, and are gone from verify.md (D-08)', () => {
  const stage = rendered('verify.md');
  const skill = rendered('SKILL.md');
  const sibling = rendered('verify-report.md');
  expect(sibling, 'verify-report.md is not rendered').not.toBe('');
  expect(source('verify-report.md').startsWith('---\nkind: reference\n---\n')).toBe(true);
  expect(source('SKILL.md')).toMatch(/^loads: \[.*accord\/verify-report\.md.*\]$/m);
  expect(skill).toContain('./verify-report.md');
  expect(stage).toContain('./verify-report.md');
  expect(bytes(skill)).toBeLessThanOrEqual(HEADROOM_BYTES);
  for (const moved of [
    '- one line per criterion: pass or fail, with its evidence (the test and its output; `@ui`: tier, `./verify-ui.md`);',
    '- each `Gap:` line of `## Intent`;',
    "- CI: each check's result, or CI not checked and why;",
    '- three to five two-minute "try this" steps;',
    '- the five Rulings of `## Rulings` with the highest cost if wrong, and the count of the rest;',
    "- the Must and Should items `accord deferred <id>` prints, then follow `./verify-deferred.md` after the owner's step-5 answer;",
    '- every `accepted:` and `warn:` line `accord round <id>` prints;',
    '- what was not checked, including every criterion the verifier recorded as `blocked`, every check CI did not check, and every test `accord tests skipped` printed, by name, with the operating system it names;',
    '- slow tests: the slowest cases, with times.',
  ]) {
    expect(sibling, `verify-report.md lacks: ${moved}`).toContain(moved);
    expect(stage, `verify.md still holds: ${moved}`).not.toContain(moved);
  }
});

it('risk:regression review.md asks the fix report for the qualified `places checked: <r>.<n>:` line, never the bare number a fix report refuses, and stays within the bound (R4)', () => {
  const stage = rendered('review.md');
  expect(stage, 'accord/review.md is not rendered').not.toBe('');
  const flat = stage.replace(/\s+/g, ' ');
  expect(flat).toContain('`places checked: <r>.<n>: <path>[:<line>], …`');
  expect(flat).toContain('`<r>.<n> cycle <c>` from cycle 2');
  expect(flat).not.toContain('`places checked: <n>:');
  expect(bytes(stage)).toBeLessThanOrEqual(HEADROOM_BYTES);
});

it('risk:regression review-record.md names the executor\'s qualified `places checked: <r>.<n>:` line, as review.md does, never the bare `places checked: <n>:` a fix report refuses (R4)', () => {
  const rec = rendered('review-record.md');
  expect(rec, 'accord/review-record.md is not rendered').not.toBe('');
  const flat = rec.replace(/\s+/g, ' ');
  expect(flat).toContain("the executor's `places checked: <r>.<n>: …` line (`<r>.<n> cycle <c>` from cycle 2)");
  expect(flat).not.toContain('`places checked: <n>:');
});
