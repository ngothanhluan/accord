// GitHub #521: a decision whose cost if wrong loses, skips or duplicates user data, or leaves a resource in a failed state, is an owner question and never a Ruling; and a reviewer treats every Ruling as a
// claim to test against the code and the threat model. Asserted over the RENDERED text an agent follows; sources wrap lines, so the text is flattened before it is matched.
import { expect, it } from 'vitest';
import { agentTargets, rulesetText, skillTargets } from '../src/index.js';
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
const agent = (path: string): string => flat(agentTargets(config({ review: 'impeccable' })).find((f) => f.path === path)?.text ?? '');
const skill = (path: string): string => flat(skillTargets(config()).find((f) => f.path === path)?.text ?? '');
const CORE = 'cost if wrong loses, skips or duplicates user data or leaves a resource in a failed state';

it('risk:regression the accord rules, every stage skill that states the Ruling rule and the executor send a decision that can lose user data to the owner, never to a Ruling (#521)', () => {
  expect(flat(rulesetText('npx --yes @x/accord@1.2.3'))).toContain(CORE);
  for (const path of ['approach', 'build', 'intent', 'plan', 'review'].map((n) => `.claude/skills/accord/${n}.md`).concat('.claude/skills/accord-debug/SKILL.md')) {
    const text = skill(path);
    expect(text, path).not.toBe('');
    expect(text, path).toContain(CORE);
    expect(text, path).toContain('asks the owner: never a Ruling');
  }
  const executor = agent('.claude/agents/accord-executor.md');
  expect(executor).toContain(CORE);
  expect(executor).toContain('return `BLOCKED` with it, never a Ruling');
});

it('risk:regression every rendered reviewer tests a Ruling against the code and the threat model, a deliberate attacker included, and never drops a finding on it (#521)', () => {
  for (const path of ['.claude/agents/accord-reviewer.md', '.claude/agents/accord-reviewer-ui.md', '.claude/agents/accord-final-reviewer.md']) {
    const text = agent(path);
    for (const part of ['is a claim to test against the code and the threat model', 'with a deliberate attacker as well as an honest user', 'never a settled fact', 'a Ruling never makes a finding go away']) {
      expect(text, `${path}: ${part}`).toContain(part);
    }
  }
});
