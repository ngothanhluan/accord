// GitHub #549: gate.ui-evidence-missing also judges a ticket whose screen lives in another repository (`ui_repo: <name>`, `ui: false`). Each `Result: pass` block of a `@ui` scenario needs what a `ui: true`
// ticket needs, plus a `UI repository: <name> <sha>` line. Real loader, real gate, in-memory files: only this rule is asserted.
import { describe, expect, it } from 'vitest';
import { gateDone, loadSnapshot, UI_EVIDENCE_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { ISSUE_549_CONFIG, issue549 } from './helpers/issue-549.js';

const RULE = 'gate.ui-evidence-missing';
const FILE = 'accord/tickets/T-1/verification.md';
const FOLDER = 'accord/tickets/T-1/evidence/';
const SHA = 'e'.repeat(40);
const UI_SHA = 'b'.repeat(40);
const TREE = [`${FOLDER}ac-2-done.png`, `${FOLDER}ac-3-empty.png`, `${FOLDER}ac-4-running.png`];
const text = (...blocks: string[][]): string => ['---', 'ticket: "T-1"', `commit: "${SHA}"`, 'reviewed_on: "2026-12-18"', '---', '', ...blocks.flat()].join('\n');
/** The `## @ac-n` block of a `@ui` scenario: the tier, this repository's verified commit, the optional label lines, then the evidence. */
const block = (n: number, name: string, ...lines: string[]): string[] => [`## @ac-${n} ${name}`, 'Result: pass', 'Tier: verifier', `Evidence commit: ${SHA.slice(0, 7)}`, ...lines, 'Evidence: src/export.ts', ''];
const LABEL = `UI repository: web ${UI_SHA}`;
const FULL = [block(2, 'leaves reply', LABEL), block(3, 'no reply yet', LABEL), block(4, 'running', LABEL)];

interface Opts {
  verification?: string | null;
  ticket?: string;
  tree?: string[];
  config?: string;
  claim?: { pin: string } | null;
  slice?: string[];
}
const done = ({ verification = text(...FULL), ticket = issue549({ marked: true }), tree = TREE, config = ISSUE_549_CONFIG, claim = { pin: UI_EVIDENCE_FROM }, slice }: Opts = {}): GateResult => {
  const files: Record<string, string> = approved(
    { 'accord/config.yml': config, 'accord/tickets/T-1.md': ticket, 'src/export.ts': 'export const w = 1;\n', ...(verification === null ? {} : { [FILE]: verification }) },
    'T-1',
  );
  const snapshot = loadSnapshot({ files, tree: [...Object.keys(files), ...tree].sort() });
  const extra: Partial<RepoSnapshot> = { ...(claim === null ? {} : { claimPins: { 'T-1': claim } }), ...(slice === undefined ? {} : { doneSlice: { 'T-1': slice } }) };
  return gateDone({ ...snapshot, ...extra }, 'T-1');
};
const ui = (r: GateResult) => r.findings.filter((f) => f.rule === RULE);

describe('a ticket whose screen lives in another repository needs its UI evidence at gate done', () => {
  it('risk:regression a #549 ticket marked ui_repo, with tier, files, evidence commit and the UI repository line on each @ui pass, raises no ui evidence finding (GitHub #549, UIX-01, UIX-02)', () => {
    expect(ui(done())).toEqual([]);
  });

  it('risk:regression a @ui pass block with no UI repository line is refused once, at its line, naming the line to write (GitHub #549, UIX-02)', () => {
    const r = ui(done({ verification: text(block(2, 'leaves reply'), block(3, 'no reply yet', LABEL), block(4, 'running', LABEL)) }));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ level: 'error', file: FILE, line: 7 });
    expect(r[0].reason.startsWith('@ui scenario "@ac-2" is recorded Result: pass')).toBe(true);
    expect(r[0].reason).toContain('UI repository: web');
  });

  it('risk:regression a plain ui: false ticket with no ui_repo gets no ui evidence finding, even with no evidence at all (GitHub #549, UIX-01)', () => {
    expect(ui(done({ ticket: issue549({ marked: false }), verification: null, tree: [] }))).toEqual([]);
    expect(ui(done({ ticket: issue549({ marked: false }), verification: text(['## @ac-2 leaves reply', 'Result: pass', 'Evidence: src/export.ts', '']), tree: [] }))).toEqual([]);
  });
});
