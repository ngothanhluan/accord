// GitHub #521: every reviewer of a live run cited lines of the review package (src/slug.js:151) instead of lines of the file. The review agents say that a `<path>:<line>` names a line of the file at the reviewed head,
// never a line number of the package, in the bullet that names the package; no body line is added. Asserted over the RENDERED text.
import { expect, it } from 'vitest';
import { agentTargets, withoutMarker } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config: AccordConfig = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev', 'designer'],
  runtimes: ['claude'],
};

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const bodyOf = (text: string): string => withoutMarker(text).split('\n---\n').slice(1).join('\n---\n');
const agents = agentTargets(config);
const agent = (role: string): string | undefined => agents.find((f) => f.path === `.claude/agents/accord-${role}.md`)?.text;

it('risk:regression accord-reviewer, accord-final-reviewer and accord-reviewer-ui say in the bullet that names the review package that a path:line is a line of the file, never a line number of the review package', () => {
  const roles = ['reviewer', 'final-reviewer', 'reviewer-ui'].filter((r) => agent(r) !== undefined);
  expect(roles).toContain('reviewer');
  expect(roles).toContain('final-reviewer');
  for (const role of roles) {
    const body = bodyOf(agent(role) ?? '');
    const line = flat(body.split('\n').find((l) => l.includes('the path of a review package from `accord review-package`')) ?? '');
    expect(line, `${role}: no bullet names the review package`).not.toBe('');
    expect(line, role).toContain('names a line of the file itself at the head you review');
    expect(line, role).toContain('never a line number of the review package');
  }
});

it('risk:regression accord-foreign-reviewer says in its read-only bullet that a path:line is a line of the file in the export, never a line number of the package', () => {
  const text = agent('foreign-reviewer');
  expect(text, 'accord-foreign-reviewer.md is missing from the render output').toBeDefined();
  const line = flat(bodyOf(text ?? '').split('\n').find((l) => l.startsWith('- Read only the two files')) ?? '');
  expect(line, 'no Read only the two files bullet').not.toBe('');
  expect(line).toContain('names a line of that file in the export');
  expect(line).toContain('never a line number of the package');
});
