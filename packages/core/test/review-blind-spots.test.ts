// The review blind spots of GitHub #523: generic defect kinds, the early-return finding on any condition of the environment, and the verifier's pass over each Intent sentence. Asserted over the RENDERED
// agent and skill text, since that is what an agent follows; sources wrap lines, so the text is flattened before it is matched.
import { expect, it } from 'vitest';
import { agentTargets, FINDING_KINDS, kindValid, skillTargets } from '../src/index.js';
import { parseVerification } from '../src/load/verification.js';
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
const agentText = (path: string): string => flat(agentTargets(config({ review: 'impeccable' })).find((f) => f.path === path)?.text ?? '');
const skillText = (path: string): string => flat(skillTargets(config()).find((f) => f.path === path)?.text ?? '');
const REVIEWERS = ['.claude/agents/accord-reviewer.md', '.claude/agents/accord-reviewer-ui.md', '.claude/agents/accord-final-reviewer.md'];

it('risk:regression the five generic defect kinds are on the list and the quality lens of every rendered reviewer asks for each (#523)', () => {
  for (const id of ['quality:poison-item', 'quality:unbounded-expansion', 'quality:stale-snapshot', 'quality:partial-failure-replay', 'quality:one-not-many']) {
    expect(FINDING_KINDS, id).toContain(id);
    expect(kindValid(id), id).toBe(true);
  }
  for (const path of REVIEWERS) {
    const text = agentText(path);
    const lens = text.slice(text.indexOf('Lens `quality`:'), text.indexOf('Lens `security`:'));
    expect(lens, path).not.toBe('');
    for (const part of ['holds up the queue behind it', 'not the items they expand into', 'after later calls changed it', 'a crash between two writes', 'fails for two or more']) {
      expect(lens, `${path}: ${part}`).toContain(part);
    }
  }
});

it('risk:regression every rendered reviewer reports an early return on any environment condition, and the executor makes such a test report a skip (#523)', () => {
  for (const path of REVIEWERS) {
    const text = agentText(path);
    for (const part of ['any other condition of the environment', 'a missing database or service', 'instead of reporting a skip']) expect(text, `${path}: ${part}`).toContain(part);
    const at = text.indexOf('`quality:test-os-branch` (');
    expect(at, path + ' glosses quality:test-os-branch').toBeGreaterThan(-1);
    expect(text.slice(at, at + 200), path).toContain('another condition of the environment');
  }
  const executor = agentText('.claude/agents/accord-executor.md');
  expect(executor).toContain('any other condition of the environment');
  expect(executor).toContain("reports a skip through the test runner's own skip");
});

it('risk:regression the verifier checks each Intent sentence with more than one item and the verify stage shows each gap to the owner (#523)', () => {
  const verifier = agentText('.claude/agents/accord-verifier.md');
  for (const part of ['`Holds: "<sentence>" — <evidence>`', '`Gap: "<sentence>" — <the case that fails>`', 'with more than one', 'it changes no `Result:`, adds no criterion']) expect(verifier, part).toContain(part);
  const writer = skillText('.claude/skills/accord/verify-writer.md');
  expect(writer).toContain('show each `Gap:` line of it to the owner');
  expect(writer).toContain('a gap never becomes a criterion');
});

it('risk:parsing a verification.md with an Intent section of Holds and Gap lines loads with no finding and the same criterion blocks (#523)', () => {
  const FILE = 'accord/tickets/T-1/verification.md';
  const head = ['---', 'ticket: "T-1"', `commit: "${'e'.repeat(40)}"`, 'reviewed_on: "2026-12-09"', '---', '', '## @ac-1 writes the file', 'Result: pass', 'Evidence: src/a.ts:3', ''];
  const intent = ['## Intent', 'Holds: "the file is written" — @ac-1 above', 'Gap: "a slow server does not hold up other mailboxes" — two slow servers: the second waits for the first', ''];
  const without = parseVerification('T-1', FILE, head.join(String.fromCharCode(10)));
  const withIntent = parseVerification('T-1', FILE, [...head, ...intent].join(String.fromCharCode(10)));
  expect(withIntent.findings).toEqual([]);
  expect(withIntent.verification.blocks).toEqual(without.verification.blocks);
});
