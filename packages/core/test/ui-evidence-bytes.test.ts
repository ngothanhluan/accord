// gate.ui-evidence-bytes: a warning for each evidence screenshot the host found empty or not an image, named by file. It never refuses, never changes the verdict, and the accepted file names (png, jpg, jpeg, webp)
// stay what they were. The rule reads the host fact `evidenceBytes` and nothing else. Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { DONE_RULES } from '../src/gate/rules.js';
import { gateDone, isEvidenceFile, loadSnapshot, UI_EVIDENCE_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const FILE = 'accord/tickets/T-1/verification.md';
const SHOT = 'accord/tickets/T-1/evidence/ac-1-home.png';
const SHA = 'e'.repeat(40);
const UI_BODY = laneTicket('T-1').replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui').replace('ui: false', 'ui: true');
const RECORD = ['---', 'ticket: "T-1"', `commit: "${SHA}"`, 'reviewed_on: "2026-11-28"', '---', '', '## @ac-1 export writes a csv', 'Result: pass', 'Tier: command', `Evidence commit: ${SHA.slice(0, 7)}`, 'Evidence: src/export.ts', ''].join('\n');

const done = (bytes?: RepoSnapshot['evidenceBytes'], body = UI_BODY): GateResult => {
  const files: Record<string, string> = approved({ 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': body, 'src/export.ts': 'export const w = 1;\n', [FILE]: RECORD }, 'T-1');
  const snapshot: RepoSnapshot = loadSnapshot({ files, tree: [...Object.keys(files), SHOT].sort() });
  return gateDone({ ...snapshot, claimPins: { 'T-1': { pin: UI_EVIDENCE_FROM } }, ...(bytes === undefined ? {} : { evidenceBytes: bytes }) }, 'T-1');
};
const warned = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.ui-evidence-bytes');

describe('a screenshot that is empty or no image is named by a warning (D-05)', () => {
  it('risk:regression an empty screenshot gives one warning naming the file and "empty" (D-05)', () => {
    const r = done({ [SHOT]: 'empty' });
    expect(warned(r)).toHaveLength(1);
    expect(warned(r)[0]).toMatchObject({ level: 'warning' });
    expect(warned(r)[0].reason).toContain(SHOT);
    expect(warned(r)[0].reason).toContain('empty');
  });

  it('risk:regression a screenshot of the wrong type is named "not a PNG, JPEG or WebP image" (D-05)', () => {
    const r = done({ [SHOT]: 'unknown-type' });
    expect(warned(r)).toHaveLength(1);
    expect(warned(r)[0].reason).toContain('not a PNG, JPEG or WebP image');
    expect(warned(r)[0].reason).toContain('take the screenshot again');
  });

  it('risk:regression an image gives no warning, and no fact gives none (D-05)', () => {
    expect(warned(done({ [SHOT]: 'ok' }))).toEqual([]);
    expect(warned(done())).toEqual([]);
  });

  it('risk:regression the warning never changes the verdict or adds an error (D-05)', () => {
    const without = done({ [SHOT]: 'ok' });
    const withBad = done({ [SHOT]: 'empty' });
    expect(withBad.verdict).toBe(without.verdict);
    expect(withBad.findings.filter((f) => f.level === 'error')).toEqual(without.findings.filter((f) => f.level === 'error'));
  });

  it('risk:regression a ticket the screenshot rule does not judge, and a path of another ticket, give no warning (D-05)', () => {
    expect(warned(done({ [SHOT]: 'empty' }, laneTicket('T-1')))).toEqual([]);
    expect(warned(done({ 'accord/tickets/T-2/evidence/ac-1-home.png': 'empty' }))).toEqual([]);
  });

  it('risk:regression the rule row is a warning and the accepted names stay png, jpg, jpeg and webp, never gif (D-05, D-16)', () => {
    expect(DONE_RULES.find((r) => r.id === 'gate.ui-evidence-bytes')?.level).toBe('warning');
    for (const ext of ['png', 'jpg', 'jpeg', 'webp']) expect(isEvidenceFile(`accord/tickets/T-1/evidence/ac-1-home.${ext}`, 'T-1', 'ac-1'), ext).toBe(true);
    for (const ext of ['gif', 'svg', 'bmp']) expect(isEvidenceFile(`accord/tickets/T-1/evidence/ac-1-home.${ext}`, 'T-1', 'ac-1'), ext).toBe(false);
  });
});
