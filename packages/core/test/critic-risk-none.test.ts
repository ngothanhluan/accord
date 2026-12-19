// The critic's text names every `risk:` value its record writer accepts: `none` beside `data-loss` and `security`, so a finding with no such risk is not told to leave the mark off or to write a sentence.
import { expect, it } from 'vitest';
import { agentTargets, appendRound } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config = (): AccordConfig => ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'] });
const critic = (): string => agentTargets(config()).find((f) => f.path === '.claude/agents/accord-critic.md')?.text ?? '';
/** The `risk: <value>` spellings the critic's text writes between backticks. */
const spellings = (text: string): string[] => [...new Set([...text.matchAll(/`risk: ([a-z-]+)`/g)].map((m) => m[1]))].sort();
const OPTS = { file: 'accord/tickets/T-1/approach-review.md', noNice: true };
const reply = (risk: string): string => `1. Should — the impact list misses the export caller\n   failing case: the export caller is not listed → it breaks\n   rests on: risk: ${risk}`;

it('risk:regression the critic names risk: none beside data-loss and security, and the writer accepts each value it names (item 10)', () => {
  const found = spellings(critic());
  expect(found).toEqual(['data-loss', 'none', 'security']);
  for (const value of found) {
    const written = appendRound('approach', undefined, reply(value), OPTS);
    expect('faults' in written ? written.faults : [], value).toEqual([]);
  }
  const sentence = appendRound('approach', undefined, reply('data-loss when the export runs twice'), OPTS);
  expect('faults' in sentence, 'a risk value with a sentence is refused').toBe(true);
});
