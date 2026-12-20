// A `Result: pass` block of a `@ui` scenario at Tier: owner check that cites nothing is one error, gate.ui-evidence-missing, and not also gate.evidence-unresolved (item 28).
// Every other block that cites nothing keeps gate.evidence-unresolved. Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { gateDone, loadSnapshot, UI_EVIDENCE_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const FILE = 'accord/tickets/T-1/verification.md';
const FOLDER = 'accord/tickets/T-1/evidence/';
const SHA = 'e'.repeat(40);
const BODY = laneTicket('T-1').replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui').replace('ui: false', 'ui: true');
const text = (...blocks: string[][]): string => ['---', 'ticket: "T-1"', `commit: "${SHA}"`, 'reviewed_on: "2026-11-28"', '---', '', ...blocks.flat()].join('\n');
const ac1 = (...lines: string[]): string[] => ['## @ac-1 export writes a csv', ...lines, ''];
const ac2 = (...lines: string[]): string[] => ['## @ac-2 commas', ...lines, ''];
const CITED = ['Result: pass', 'Evidence: src/export.ts'];

const done = (verification: string, claim: { pin: string } = { pin: UI_EVIDENCE_FROM }, tree: string[] = []): GateResult => {
  const files: Record<string, string> = approved(
    { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': BODY, 'src/export.ts': 'export const w = 1;\n', [FILE]: verification },
    'T-1',
  );
  const snapshot: RepoSnapshot = loadSnapshot({ files, tree: [...Object.keys(files), ...tree].sort() });
  return gateDone({ ...snapshot, claimPins: { 'T-1': claim } }, 'T-1');
};
const of = (r: GateResult, rule: string, line: number | undefined = undefined) => r.findings.filter((f) => f.rule === rule && (line === undefined || f.line === line));
const UI = 'gate.ui-evidence-missing';
const UNRESOLVED = 'gate.evidence-unresolved';

describe('one missing citation on a ui owner check is one error (item 28)', () => {
  it('risk:regression an owner-check pass block of a ui scenario that cites nothing gets gate.ui-evidence-missing and not gate.evidence-unresolved (item 28)', () => {
    const r = done(text(ac1('Result: pass', 'Tier: owner check', 'Owner: "looks right"', 'Evidence:'), ac2(...CITED)));
    expect(of(r, UI, 7)).toHaveLength(1);
    expect(of(r, UI, 7)[0].reason).toContain('cites a repository path');
    expect(of(r, UNRESOLVED, 7)).toEqual([]);
  });

  it('risk:regression a command-tier pass block citing nothing still gets gate.evidence-unresolved (item 28)', () => {
    const r = done(text(ac1('Result: pass', 'Tier: command', `Evidence commit: ${SHA.slice(0, 7)}`, 'Evidence: it ran'), ac2(...CITED)), undefined, [`${FOLDER}ac-1-empty.png`]);
    expect(of(r, UNRESOLVED, 7)).toHaveLength(1);
  });

  it('risk:regression a block of a scenario that is not ui, citing nothing, still gets gate.evidence-unresolved (item 28)', () => {
    const r = done(text(ac1('Result: pass', 'Tier: owner check', 'Owner: "ok"', 'Evidence: src/export.ts'), ac2('Result: pass', 'Evidence: nothing here')));
    expect(of(r, UNRESOLVED, 13)).toHaveLength(1);
    expect(of(r, UI)).toEqual([]);
  });

  it('risk:regression an owner-check block on a ticket claimed before the ui evidence release still gets gate.evidence-unresolved and no ui finding (item 28)', () => {
    const r = done(text(ac1('Result: pass', 'Tier: owner check', 'Owner: "looks right"', 'Evidence: nothing'), ac2(...CITED)), { pin: '0.22.0' });
    expect(of(r, UNRESOLVED, 7)).toHaveLength(1);
    expect(of(r, UI)).toEqual([]);
  });

  it('risk:regression an owner-check block that is not a pass keeps gate.evidence-unresolved, so no block loses its only finding (item 28)', () => {
    const r = done(text(ac1('Result: fail', 'Tier: owner check', 'Owner: "no"', 'Evidence: nothing'), ac2(...CITED)));
    expect(of(r, UNRESOLVED, 7)).toHaveLength(1);
  });
});
