// An `agents.<role>.tools` entry is judged by its tool names after every parenthesised part is removed: a specifier, commas included, belongs to the tool before it, as the host reads it.
import { expect, it } from 'vitest';
import { agentsProblems } from '../src/index.js';
import type { AccordConfig, RouteKey } from '../src/index.js';

const config = (role: RouteKey, tools: string[]): AccordConfig =>
  ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'], agents: { [role]: { tools } } }) as AccordConfig;
const refused = (role: RouteKey, tools: string[]): string[] => agentsProblems(config(role, tools)).map((p) => p.entry);

it('risk:security a leftover bracket ends a name, so Write after "Read(a, b), " is refused on the reviewer (O-1)', () => {
  const problems = agentsProblems(config('reviewer', ['Read(a, b), Write)']));
  expect(problems).toHaveLength(1);
  expect(problems[0]?.reason).toContain('the reviewer never edits a file');
});

it('risk:security a specifier holding a comma or a nested bracket is one Read rule and is accepted on the reviewer (O-1)', () => {
  expect(refused('reviewer', ['Read(a, Write)'])).toEqual([]);
  expect(refused('reviewer', ['Read(x, Edit(y))'])).toEqual([]);
});

it('risk:security separate entries and plain names are judged as before (O-1)', () => {
  expect(refused('reviewer', ['Read(a), Write(b)'])).toEqual(['Read(a), Write(b)']);
  expect(refused('reviewer', ['Write'])).toEqual(['Write']);
  expect(refused('executor', ['Bash(git push *)'])).toEqual([]);
});
