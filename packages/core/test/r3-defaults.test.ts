import { expect, it } from 'vitest';
import { AGENT_DEFAULTS } from '../src/skills/agents.js';

// The picks the owner accepted on 2026-12-04 from benchmark round r3 (docs/benchmark/round-r3.md, "Owner's answers").
// The judge's question was answered "keep sonnet high", so its default is pinned unchanged.
const accepted = {
  reviewer: { model: 'sonnet', effort: 'medium' },
  'reviewer.final': { model: 'opus', effort: 'medium' },
  judge: { model: 'sonnet', effort: 'high' },
} as const;

it('risk:regression AGENT_DEFAULTS holds the picks the owner accepted from round r3 (10.1-ac-15, D-06)', () => {
  for (const [route, pick] of Object.entries(accepted)) expect(AGENT_DEFAULTS[route as keyof typeof AGENT_DEFAULTS], route).toEqual(pick);
});
