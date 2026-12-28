// The prompt text half of enforcement first, asserted over the RENDERED text of every tool a runtime loads, not the source files.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skills, skillTargets, withoutMarker } from '../src/index.js';
import type { AccordConfig, SkillKey } from '../src/index.js';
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

it('risk:regression verify step 6 sends the offer of a lasting rule to ./verify-enforcement.md, inside 5980 bytes, and the accord skill loads the file in sorted place (12-ac-12, D-10)', () => {
  const bad: string[] = [];
  const files = rendered('verify.md');
  if (files.length === 0) bad.push('verify.md is not rendered');
  for (const f of files) {
    const step6 = between(f.text, '6. Run `accord gate done <id>`', '7. Report the finish');
    for (const p of lacks(step6, ['offer each Correction or Ruling that holds across tickets or across its epic, as `./verify-enforcement.md` says', 'Leave `verification.md` and the tick uncommitted until it passes;']))
      bad.push(f.label + ' step 6 lacks: ' + p);
    if (step6.includes('as `./ask.md` says')) bad.push(f.label + ' step 6 still points to ./ask.md');
    if (bytes(f.raw) > 5980) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 5980');
    if (!f.paths.has(`${f.dir}/accord/verify-enforcement.md`)) bad.push(f.label + ' has no verify-enforcement.md beside it');
  }
  // the loads list is frontmatter of the source skill, which the render drops: the generated skill source holds it
  const loads = /^loads: \[([^\]]*)\]/m.exec(skills['accord/SKILL.md' as SkillKey] ?? '')?.[1]?.split(', ') ?? [];
  if (!loads.includes('accord/verify-enforcement.md')) bad.push('the accord SKILL.md loads list lacks accord/verify-enforcement.md');
  const accordEntries = loads.filter((l) => l.startsWith('accord/'));
  if (accordEntries.join() !== [...accordEntries].sort().join()) bad.push('the accord/ entries of the loads list are not in sorted place');
  expect(bad).toEqual([]);
});

it('risk:regression verify-enforcement.md offers remove the cause, a gate or CI check, a lint rule, a test that scans the source and only then a prose line, writes `enforced by:` as the conventions file reads it, and queues a missing check without building it (12-ac-12, D-10)', () => {
  const bad: string[] = [];
  const files = rendered('verify-enforcement.md');
  if (files.length === 0) bad.push('verify-enforcement.md is not rendered');
  const ORDER = ['remove the cause', 'a gate or CI check', 'a lint rule', 'a test that scans the source', 'a prose line'];
  for (const f of files) {
    if (f.text === '') {
      bad.push(f.label + ' is missing');
      continue;
    }
    const at = ORDER.map((p) => f.text.toLowerCase().indexOf(p.toLowerCase()));
    ORDER.forEach((p, i) => {
      if (at[i] === -1) bad.push(f.label + ' lacks: ' + p);
    });
    if (at.every((n) => n >= 0) && at.join() !== [...at].sort((a, b) => a - b).join()) bad.push(f.label + ' names the enforcements out of order: ' + at.join());
    for (const p of lacks(f.text, ['as `./ask.md` says', '— enforced by: <rule id or path>', '— enforced by: prose', '/accord queue <idea>', "only on the owner's yes", 'Never build a check, change a linter config or turn a rule on at verify']))
      bad.push(f.label + ' lacks: ' + p);
    if (bytes(f.raw) > 6000) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 6000');
    // every ./<name>.md it names renders beside it
    for (const m of f.raw.matchAll(/\.\/([a-z][a-z-]*\.md)/g)) {
      const beside = `${f.dir}/accord/${m[1]}`;
      const shared = `${f.dir}/shared/${m[1]}`;
      if (!f.paths.has(beside) && !f.paths.has(shared)) bad.push(f.label + ' names ./' + m[1] + ' which is not rendered beside it');
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression the executor extends the test that covers a fix before it adds a new one, says nothing that refuses a change to a red-first test, and keeps its no-weakening line (12-ac-12, D-08)', () => {
  const text = agent('executor');
  expect(text.length, 'accord-executor.md is missing from the render output').toBeGreaterThan(0);
  const body = flat(bodyOf(text));
  expect(lacks(body, ['extend the existing test that covers the code you change before you add a new test', 'you never weaken a criterion test after showing it fail'])).toEqual([]);
  const how = between(body, 'How you work:', 'Extra:');
  expect(how.indexOf('extend the existing test that covers')).toBeGreaterThan(-1);
  expect(how.indexOf('extend the existing test that covers')).toBeLessThan(how.indexOf('When you fix review or debug findings, make the stated property hold everywhere'));
  const line = between(body, 'When your brief is a fix', '- ');
  expect(line).not.toMatch(/never (change|edit|touch|modify)[^.]*test/i);
});

it('risk:regression the reviewer test policy keeps every item and adds a stale test title and a text-only check (12-ac-12, D-08)', () => {
  const text = agent('reviewer');
  expect(text.length, 'accord-reviewer.md is missing from the render output').toBeGreaterThan(0);
  const policy = between(flat(text), '- The test policy:', '- The repository');
  expect(
    lacks(policy, [
      'no test restates the implementation',
      'tests a getter or setter',
      'only asserts on mocks',
      'tests again a behaviour a criterion test covers at another layer',
      'no test keeps a title its body no longer checks',
      'no test checks text alone where a behaviour could be observed',
    ]),
  ).toEqual([]);
});

it('risk:regression CHANGELOG.md holds the 0.30.0 section above 0.29.1 that names the hint of accord round, the lane S grounds round, the executor and reviewer test lines and verify\'s enforcement order, and says no rule moves to a new cut-off', () => {
  const releases = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  // the section is `## 0.30.0 — <date>` once released and `## Unreleased` before the release pull request renames it
  let start = releases.indexOf('\n## 0.30.0 — ');
  if (start < 0) start = releases.indexOf('\n## Unreleased\n');
  expect(start, 'CHANGELOG.md has no ## 0.30.0 or ## Unreleased section').toBeGreaterThan(-1);
  const released = releases.indexOf('\n## 0.29.1 — ');
  expect(start, 'the 0.30.0 section is not above ## 0.29.1').toBeLessThan(released);
  // a later `## Unreleased` section and every release after 0.30.0 sit above it: set them aside, then the first section left is 0.30.0
  const rest = releases
    .replace(/^## Unreleased\n[\s\S]*?(?=^## )/m, '')
    .replace(/^## (?:0\.30\.[1-9]\d*|0\.(?:3[1-9]|[4-9]\d)\.\d+|[1-9]\d*\.\d+\.\d+) —[^\n]*\n[\s\S]*?(?=^## 0\.30\.0 — )/m, '');
  expect(/^## 0\.30\.0 — \d{4}-\d{2}-\d{2}\n/.test(rest.slice(rest.search(/^## /m))), 'the first released section of CHANGELOG.md is not ## 0.30.0').toBe(true);
  const section = flat(releases.slice(start, releases.indexOf('\n## ', start + 1)));
  expect(
    lacks(section, [
      '`accord round`',
      '`hint:`',
      '`accord/product/security.md`',
      '`risk: security`',
      'lane S',
      'grounds',
      'round 2',
      'executor',
      'reviewer',
      '`./verify-enforcement.md`',
      'moves no rule to a new cut-off',
    ]),
  ).toEqual([]);
});

/** Every rendered copy of `file`, in each skill folder of each runtime that carries it. */
function copies(file: string): { label: string; text: string; dir: string }[] {
  return RUNTIMES.flatMap((runtime) =>
    skillTargets(config(runtime))
      .filter((t) => t.path.endsWith('/' + file))
      .map((t) => ({ label: `${runtime}: ${t.path}`, text: flat(t.text), dir: t.path.slice(0, t.path.lastIndexOf('/')) })),
  );
}

/** What a text lacks of `parts`, and whether the ones it holds stand in the order given. */
function inOrder(label: string, text: string, parts: readonly string[]): string[] {
  const at = parts.map((p) => text.indexOf(p));
  const bad = parts.filter((_, i) => at[i] < 0).map((p) => `${label} lacks: ${p}`);
  if (bad.length === 0 && at.join() !== [...at].sort((a, b) => a - b).join()) bad.push(`${label} has them out of order: ${at.join()}`);
  return bad;
}

it('risk:regression ask.md records a correction of an approved ticket word for word and then asks one question that approves only on an explicit yes', () => {
  const files = copies('ask.md');
  expect(files.length).toBeGreaterThan(0);
  const bad = files.flatMap((f) =>
    inOrder(f.label, between(f.text, '## A correction of an approved ticket', '## Recording a rule'), [
      'write the correction under `## Corrections` word for word before anything else',
      '`approved_hash:`',
      'one question that shows the recorded line and any section you edited for it and asks whether the ticket stays approved with it',
      'On an explicit yes in that answer, run `accord approve <id>` and commit',
      'Without one the ticket stays unapproved, and you say so',
      'A ticket that was never approved, and an answer that is no clear yes, change nothing about the approval',
    ]),
  );
  expect(bad).toEqual([]);
});

it('risk:regression ask.md keeps the question on the result at verify and the new approval of an approach apart from the one question on a correction', () => {
  const files = copies('ask.md');
  expect(files.length).toBeGreaterThan(0);
  const bad = files.flatMap((f) => {
    const section = between(f.text, '## A correction of an approved ticket', '## Recording a rule');
    const parts = [
      "Verify's question, approve the result or not yet, is about the work and not about the ticket's text, and is still asked",
      "At the approval of an approach the owner's no goes back to the options or the intent, so the sections change and the approval asked for them is a new decision, as that stage says",
    ];
    // the text is copied into several skills, so it names no file beside it
    return [...lacks(section, parts).map((p) => `${f.label} lacks: ${p}`), ...(/\.md\b/.test(section) ? [`${f.label} names a skill file in the section`] : [])];
  });
  expect(bad).toEqual([]);
});

it('risk:regression a failure after verify and an answer at verify step 5 that corrects the ticket are sent to ./ask.md before the debugger starts', () => {
  const failures = copies('failure.md');
  expect(failures.length).toBeGreaterThan(0);
  const bad: string[] = [];
  const hop = 'A report or an answer in which the owner corrects what the ticket says is recorded and asked about as `./ask.md` says before anything else';
  for (const f of failures) {
    const before = f.text.slice(0, f.text.indexOf('1. Never judge the cause yourself'));
    if (!before.includes(hop)) bad.push(f.label + ' lacks before step 1: ' + hop);
  }
  // every skill that carries the failure text carries the text it names
  const asked = new Set(copies('ask.md').map((a) => a.label));
  for (const f of failures) if (!asked.has(f.label.replace(/failure\.md$/, 'ask.md'))) bad.push(f.label + ' has no ask.md beside it');
  const verify = rendered('verify.md');
  expect(verify.length).toBeGreaterThan(0);
  for (const f of verify) {
    const step5 = between(f.text, '5. **Owner.**', '6. Run `accord gate done <id>`');
    const sentence = 'An answer that corrects the ticket and names no failure is recorded and asked about as `./ask.md` says.';
    if (!step5.includes(sentence)) bad.push(f.label + ' step 5 lacks: ' + sentence);
  }
  expect(bad).toEqual([]);
});
