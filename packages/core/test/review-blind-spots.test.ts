// The review blind spots of GitHub #523: generic defect kinds, the early-return finding on any condition of the environment, and the verifier's pass over each Intent sentence. Asserted over the RENDERED
// agent and skill text, since that is what an agent follows; sources wrap lines, so the text is flattened before it is matched.
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { agentTargets, FINDING_KINDS, kindValid, skillTargets } from '../src/index.js';
import { stageWithSibling } from './helpers/stage-files.js';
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
  expect(executor).toContain('A test that cannot run in this environment');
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
  const intent = ['## Intent', 'Holds: "the file is written" — @ac-1 above', 'Gap: "a slow server does not hold up other mailboxes" — two slow servers: the second waits for the first', 'Later: "a second file is written" — a later slice delivers it', ''];
  const without = parseVerification('T-1', FILE, head.join(String.fromCharCode(10)));
  const withIntent = parseVerification('T-1', FILE, [...head, ...intent].join(String.fromCharCode(10)));
  expect(withIntent.findings).toEqual([]);
  expect(withIntent.verification.blocks).toEqual(without.verification.blocks);
});

/** The gloss of `id` in a reviewer's Kinds block: from its opening parenthesis to the one that closes it. */
const gloss = (text: string, id: string): string => {
  const at = text.indexOf('`' + id + '` (');
  if (at < 0) return '';
  const from = at + id.length + 4;
  return text.slice(from, text.indexOf('), `quality:', from));
};

it('risk:regression the glosses of the kinds that overlap say which kind wins, so one defect maps to one id (#523)', () => {
  for (const path of REVIEWERS) {
    const text = agentText(path);
    expect(gloss(text, 'quality:test-pinned-to-data'), path).toBe('a test that asserts on live data');
    const os = gloss(text, 'quality:test-os-branch');
    expect(os, path).toContain('returns early or skips silently on the operating system or another condition of the environment');
    const replay = gloss(text, 'quality:partial-failure-replay');
    expect(replay, path).toContain('a marker written before its step succeeds is ordering, and a clean or delete that removes kept work is data-loss');
  }
});

it('risk:regression the verify report shows each Gap line of the Intent section, and the verifier names the sentences a later slice delivers as later, not as gaps (#523)', () => {
  // D-08: step 4's report bullets moved into verify-report.md, so the stage is read together with that sibling.
  const report = flat(stageWithSibling('verify.md', 'verify-report.md'));
  expect(report).toContain('- each `Gap:` line of `## Intent`;');
  const verifier = agentText('.claude/agents/accord-verifier.md');
  const intent = verifier.slice(verifier.indexOf('After the criterion blocks, read the ticket'), verifier.indexOf('For each other repository'));
  expect(intent).not.toBe('');
  for (const part of ['On a slice below the last, where `accord anchor` prints `Slice: <n> of <m>` with `<n>` below `<m>`, check only the sentences this slice\'s criteria deliver','`Later: "<sentence>" — a later slice delivers it`', 'which is no gap']) expect(intent, part).toContain(part);
});

it('risk:regression docs/design.md says verification.md holds an Intent section after the criterion blocks (#523)', () => {
  const design = readFileSync(new URL('../../../docs/design.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  expect(design).toContain('`## Intent` section of `Holds:` and `Gap:` lines');
});
