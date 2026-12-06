// The prompt text half of enforcement first, asserted over the RENDERED text of every tool a runtime loads, not the source files.
import { expect, it } from 'vitest';
import { skillDirs, skills, skillTargets } from '../src/index.js';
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
    for (const p of lacks(f.text, ['— enforced by: <rule id or path>', '— enforced by: prose', '/accord queue <idea>', "only on the owner's yes", 'Never build a check, change a linter config or turn a rule on at verify']))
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
