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
