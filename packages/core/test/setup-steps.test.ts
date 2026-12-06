// The setup steps the dashboard names: pure core, facts in and bracket texts out. Nothing is read here.
import { expect, it } from 'vitest';
import { setupSteps } from '../src/index.js';

it('risk:regression an untrusted script gives the trust step and nothing missing gives none (D-04)', () => {
  expect(setupSteps({ untrusted: ['pr.command'], listed: true })).toEqual(['set up: accord trust']);
  expect(setupSteps({ untrusted: [], listed: true })).toEqual([]);
  expect(setupSteps({ untrusted: [] })).toEqual([]);
});
