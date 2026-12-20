// An `Owner:` line whose words hold a double quote is not read, and gate.ui-evidence-missing says so with the line; and the label lines after `Evidence:` (Tier, Evidence commit, Owner, UI repository) count as
// evidence text again for a ticket claimed before the release that stopped counting them (11 IN-04). Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { gateDone, loadSnapshot, UI_EVIDENCE_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { parseVerification } from '../src/load/verification.js';
import { approved } from './helpers/approve.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const FILE = 'accord/tickets/T-1/verification.md';
const SHA = 'e'.repeat(40);
const BODY = laneTicket('T-1').replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui').replace('ui: false', 'ui: true');
const text = (...blocks: string[][]): string => ['---', 'ticket: "T-1"', `commit: "${SHA}"`, 'reviewed_on: "2026-11-28"', '---', '', ...blocks.flat()].join('\n');
const ac1 = (...lines: string[]): string[] => ['## @ac-1 export writes a csv', ...lines, ''];
const ac2 = (...lines: string[]): string[] => ['## @ac-2 commas', ...lines, ''];
const AC1_OK = ac1('Result: pass', 'Evidence: src/export.ts');
const read = (...block: string[]) => parseVerification('T-1', FILE, text(['## @ac-1 one', 'Result: pass', ...block, '']));

const done = (verification: string, claim: { pin: string } = { pin: UI_EVIDENCE_FROM }): GateResult => {
  const files: Record<string, string> = approved(
    { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': BODY, 'src/export.ts': 'export const w = 1;\n', [FILE]: verification },
    'T-1',
  );
  const snapshot: RepoSnapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return gateDone({ ...snapshot, claimPins: { 'T-1': claim } }, 'T-1');
};
const ruleOf = (r: GateResult, rule: string) => r.findings.filter((f) => f.rule === rule);

describe('the Owner: line that does not read (11 IN-04)', () => {
  it('risk:regression an Owner: line with a double quote inside its words gives no owner and ownerLineUnread at its line; a clean one gives the owner (11 IN-04)', () => {
    const bad = read('Tier: owner check', 'Owner: "it said "ok""', 'Evidence: src/export.ts').verification.blocks[0];
    expect(bad.owner).toBeUndefined();
    expect(bad.ownerLineUnread).toBe(10);
    const good = read('Tier: owner check', 'Owner: "it said ok"', 'Evidence: src/export.ts').verification.blocks[0];
    expect(good.owner).toBe('it said ok');
    expect(good).not.toHaveProperty('ownerLineUnread');
    expect(read('Evidence: src/export.ts').verification.blocks[0]).not.toHaveProperty('ownerLineUnread');
  });

  it('risk:regression gate.ui-evidence-missing for such a block names the double quote and the line, and how to write the words (11 IN-04)', () => {
    const r = done(text(ac1('Result: pass', 'Tier: owner check', 'Owner: "it said "ok""', 'Evidence: src/export.ts'), ac2('Result: pass', 'Evidence: src/export.ts')));
    const f = ruleOf(r, 'gate.ui-evidence-missing');
    expect(f).toHaveLength(1);
    expect(f[0].reason).toContain('double quote');
    expect(f[0].reason).toContain('line 10');
    expect(f[0].reason).toContain('single quote');
    // a block with no Owner: line at all keeps the plain request
    const none = ruleOf(done(text(ac1('Result: pass', 'Tier: owner check', 'Evidence: src/export.ts'), ac2('Result: pass', 'Evidence: src/export.ts'))), 'gate.ui-evidence-missing');
    expect(none).toHaveLength(1);
    expect(none[0].reason).not.toContain('double quote');
  });
});

describe('label lines after Evidence: for a ticket claimed before the labels (11 IN-04)', () => {
  const block = ['Result: pass', 'Evidence: it looked right', 'Tier: manual', 'Owner: "I opened src/export.ts"'];
  it('risk:regression a citation that sits only on a Tier: or Owner: line after Evidence: counts for a ticket claimed before UI_EVIDENCE_FROM (11 IN-04)', () => {
    const verification = text(AC1_OK, ac2(...block));
    expect(ruleOf(done(verification, { pin: '0.22.0' }), 'gate.evidence-unresolved')).toEqual([]);
    expect(ruleOf(done(verification, { pin: '0.22.0' }), 'gate.reference-unknown')).toEqual([]);
  });

  it('risk:regression the same block on a ticket claimed at UI_EVIDENCE_FROM still gets gate.evidence-unresolved (11 IN-04)', () => {
    const r = done(text(AC1_OK, ac2(...block)), { pin: UI_EVIDENCE_FROM });
    expect(ruleOf(r, 'gate.evidence-unresolved')).toHaveLength(1);
  });

  it('risk:regression a path named only on a label line that does not exist is a reference warning for an old claim and none for a new one (11 IN-04)', () => {
    const verification = text(AC1_OK, ac2('Result: pass', 'Evidence: src/export.ts', 'Owner: "see src/missing.ts"'));
    expect(ruleOf(done(verification, { pin: '0.22.0' }), 'gate.reference-unknown')).toHaveLength(1);
    expect(ruleOf(done(verification, { pin: UI_EVIDENCE_FROM }), 'gate.reference-unknown')).toEqual([]);
  });
});
