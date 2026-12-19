// An `Answers: <path>` line in an owner-check block names the file the owner's answers were written to. `accord gate done` refuses a path that lies inside the repository for a ticket claimed at or after the cut-off,
// by reading the host fact `answersFacts` (the path is judged, never the file). The label's line is not evidence text and never a citation. Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { ANSWERS_PATH_FROM, gateDone, loadSnapshot } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { parseVerification } from '../src/load/verification.js';
import { approved } from './helpers/approve.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const FILE = 'accord/tickets/T-1/verification.md';
const SHA = 'e'.repeat(40);
const BODY = laneTicket('T-1').replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui').replace('ui: false', 'ui: true');
const text = (...blocks: string[][]): string => ['---', 'ticket: "T-1"', `commit: "${SHA}"`, 'reviewed_on: "2026-11-28"', '---', '', ...blocks.flat()].join('\n');
const ac1 = (...lines: string[]): string[] => ['## @ac-1 export writes a csv', ...lines, ''];
const ac2 = (...lines: string[]): string[] => ['## @ac-2 commas', 'Result: pass', 'Evidence: src/export.ts', ''];
const OWNER = ['Result: pass', 'Tier: owner check', 'Owner: "looks right"', 'Evidence: src/export.ts'];
const TMP = 'C:/Users/me/AppData/Local/Temp';
const inside = (path: string) => ({ acTag: 'ac-1', line: 9, path });

const done = (verification: string, claim: { pin: string }, answersFacts?: RepoSnapshot['answersFacts']): GateResult => {
  const files: Record<string, string> = approved(
    { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': BODY, 'src/export.ts': 'export const w = 1;\n', [FILE]: verification },
    'T-1',
  );
  const snapshot: RepoSnapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return gateDone({ ...snapshot, claimPins: { 'T-1': claim }, ...(answersFacts === undefined ? {} : { answersFacts }) }, 'T-1');
};
const found = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.owner-answers-inside');
const RECORD = text(ac1(...OWNER, 'Answers: answers.txt'), ac2());

describe('an answers file inside the repository is refused at Done (D-13)', () => {
  it('risk:data-loss a path inside the repository is an error naming the scenario, the path and the temporary folder, at the label line (D-13)', () => {
    const r = done(RECORD, { pin: ANSWERS_PATH_FROM }, { 'T-1': { tmp: TMP, inside: [inside('answers.txt')] } });
    expect(found(r)).toHaveLength(1);
    expect(found(r)[0]).toMatchObject({ level: 'error', file: FILE, line: 9 });
    expect(found(r)[0].reason).toContain('"@ac-1"');
    expect(found(r)[0].reason).toContain('answers.txt');
    expect(found(r)[0].reason).toContain(TMP);
    expect(r.verdict).toBe('fail');
  });

  it('risk:regression a path outside the repository gives no finding (D-13)', () => {
    const r = done(RECORD, { pin: ANSWERS_PATH_FROM }, { 'T-1': { tmp: TMP, inside: [] } });
    expect(found(r)).toEqual([]);
  });

  it('risk:regression the same inside path on a ticket claimed before the cut-off gives no finding (D-13)', () => {
    const r = done(RECORD, { pin: '0.36.0' }, { 'T-1': { tmp: TMP, inside: [inside('answers.txt')] } });
    expect(found(r)).toEqual([]);
  });

  it('risk:regression a run with no host fact gives no finding (D-13)', () => {
    expect(found(done(RECORD, { pin: ANSWERS_PATH_FROM }))).toEqual([]);
  });
});

describe('the Answers: label is read and never counted as evidence (D-13)', () => {
  const read = (...block: string[]) => parseVerification('T-1', FILE, text(['## @ac-1 one', 'Result: pass', ...block, ''])).verification.blocks[0];

  it('risk:parsing an Answers: line gives the path with its line, and the line is not part of the evidence text (D-13)', () => {
    const b = read('Tier: owner check', 'Owner: "ok"', 'Evidence: it ran', 'Answers: /tmp/answers.txt');
    expect(b.answers).toEqual({ path: '/tmp/answers.txt', line: 12 });
    expect(b.evidence).toBe('it ran');
    expect(b.evidence).not.toContain('answers.txt');
    expect(b.evidenceWithLabels).toContain('answers.txt');
  });

  it('risk:regression an Answers: line with no path reads as no answers path (edge RVT-11 empty) (D-13)', () => {
    expect(read('Evidence: it ran', 'Answers:').answers).toBeUndefined();
    expect(read('Evidence: it ran', 'Answers:   ').answers).toBeUndefined();
    expect(read('Evidence: it ran')).not.toHaveProperty('answers');
  });

  it('risk:regression a path in the Answers: line is no citation: an owner-check block that cites only it is still unresolved (D-13)', () => {
    const r = done(text(ac1('Result: pass', 'Tier: owner check', 'Owner: "ok"', 'Evidence: nothing', 'Answers: src/export.ts'), ac2()), { pin: ANSWERS_PATH_FROM });
    expect(r.findings.filter((f) => f.rule === 'gate.ui-evidence-missing' && f.line === 7)).toHaveLength(1);
  });
});
