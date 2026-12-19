// GitHub #549: gate.ui-evidence-missing also judges a ticket whose screen lives in another repository (`ui_repo: <name>`, `ui: false`). Each `Result: pass` block of a `@ui` scenario needs what a `ui: true`
// ticket needs, plus a `UI repository: <name> <sha>` line. Real loader, real gate, in-memory files: only this rule is asserted.
import { describe, expect, it } from 'vitest';
import { gateDone, gateReady, lintSnapshot, loadSnapshot, UI_EVIDENCE_FROM } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, discussFor } from '../../../test/helpers/lane.js';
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
  mutate?: (snapshot: RepoSnapshot) => void;
}
const done = ({ verification = text(...FULL), ticket = issue549({ marked: true }), tree = TREE, config = ISSUE_549_CONFIG, claim = { pin: UI_EVIDENCE_FROM }, slice, mutate }: Opts = {}): GateResult => {
  const files: Record<string, string> = approved(
    { 'accord/config.yml': config, 'accord/tickets/T-1.md': ticket, 'src/export.ts': 'export const w = 1;\n', ...(verification === null ? {} : { [FILE]: verification }) },
    'T-1',
  );
  const snapshot = loadSnapshot({ files, tree: [...Object.keys(files), ...tree].sort() });
  mutate?.(snapshot);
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

describe('the UI repository line names the ticket\'s own ui_repo, and ui_repo names a declared repository', () => {
  it('risk:regression a label that names another repository than the ticket\'s ui_repo is refused once, naming both names (GitHub #549, UIX-02)', () => {
    const r = ui(done({ verification: text(block(2, 'leaves reply', `UI repository: api ${UI_SHA}`), block(3, 'no reply yet', LABEL), block(4, 'running', LABEL)) }));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ file: FILE, line: 7 });
    expect(r[0].reason).toContain('"api"');
    expect(r[0].reason).toContain('"web"');
    expect(r[0].reason).not.toContain('\\');
  });

  it('risk:regression a ui_repo that repos: does not declare, or a repository with no repos: key, is one refusal at the ticket file with pointer /ui_repo (GitHub #549, UIX-01)', () => {
    const mobile = issue549({ marked: true }).replace('ui_repo: web', 'ui_repo: mobile');
    const labelled = text(...FULL.map((b) => b.map((l) => l.replace('UI repository: web', 'UI repository: mobile'))));
    for (const r of [ui(done({ ticket: mobile, verification: labelled })), ui(done({ config: CONFIG }))]) {
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ file: 'accord/tickets/T-1.md', pointer: '/ui_repo', level: 'error' });
      expect(r[0].reason).toContain('repos:');
      expect(r[0].reason).not.toContain('\\');
    }
    expect(ui(done({ ticket: mobile, verification: labelled }))[0].reason).toContain('"mobile"');
    expect(ui(done({ config: CONFIG }))[0].reason).toContain('"web"');
  });
});

describe('the label is required at every tier, for both markers, and only for the slice the run judges', () => {
  const tierBlock = (tier: string, withLabel: boolean): string[] => [
    '## @ac-2 leaves reply',
    'Result: pass',
    `Tier: ${tier}`,
    ...(tier === 'owner check' ? ['Owner: "it held on my phone"'] : [`Evidence commit: ${SHA.slice(0, 7)}`]),
    ...(withLabel ? [LABEL] : []),
    `Evidence: src/export.ts${tier === 'owner check' ? ':1' : ''}`,
    '',
  ];

  it('risk:regression the label is refused once without it and silent with it at every tier: command, verifier, manual and owner check (GitHub #549, UIX-02)', () => {
    for (const tier of ['command', 'verifier', 'manual', 'owner check']) {
      const without = ui(done({ verification: text(tierBlock(tier, false), block(3, 'no reply yet', LABEL), block(4, 'running', LABEL)) }));
      expect(without, tier).toHaveLength(1);
      expect(without[0].reason, tier).toContain('UI repository: web');
      expect(ui(done({ verification: text(tierBlock(tier, true), block(3, 'no reply yet', LABEL), block(4, 'running', LABEL)) })), tier).toEqual([]);
    }
  });

  it('risk:regression ui: true with ui_repo needs the label, and ui: true alone does not (GitHub #549, UIX-01)', () => {
    const both = issue549({ marked: true }).replace('ui: false', 'ui: true');
    const bare = both.replace('ui_repo: web\n', '');
    expect(bare).not.toContain('ui_repo');
    const noLabels = text(block(2, 'leaves reply'), block(3, 'no reply yet'), block(4, 'running'));
    expect(ui(done({ ticket: both, verification: noLabels }))).toHaveLength(3);
    expect(ui(done({ ticket: bare, verification: noLabels }))).toEqual([]);
    expect(ui(done({ ticket: both }))).toEqual([]);
  });

  it('risk:regression with a done slice holding only ac-2, a missing label on the ac-3 block raises nothing (GitHub #549, UIX-01)', () => {
    const verification = text(block(2, 'leaves reply', LABEL), block(3, 'no reply yet'), block(4, 'running'));
    expect(ui(done({ verification, slice: ['ac-2'] }))).toEqual([]);
    expect(ui(done({ verification }))).toHaveLength(2);
  });

  it('risk:security no finding of this rule holds a backslash, and a ui_repo value with a control character is printed escaped (GitHub #549, UIX-01)', () => {
    const noLabels = text(block(2, 'leaves reply'), block(3, 'no reply yet'), block(4, 'running'));
    for (const f of ui(done({ verification: noLabels }))) expect(f.reason).not.toContain('\\');
    const hostile = 'we\u001b[31mb';
    const r = ui(done({ verification: noLabels, mutate: (s) => void (s.tickets['T-1'].frontmatter!.ui_repo = hostile) }));
    expect(r.length).toBeGreaterThan(1);
    for (const f of r) {
      expect(f.reason).not.toContain('\u001b');
      expect(f.reason).toContain('\\u001b');
    }
  });
});

describe('a ticket marked only with ui_repo is asked for no design at gate ready', () => {
  const ready = (ticket: string) => {
    const files: Record<string, string> = approved({ 'accord/config.yml': ISSUE_549_CONFIG, 'accord/tickets/T-1.md': ticket }, 'T-1');
    return gateReady(loadSnapshot({ files, tree: Object.keys(files).sort() }), 'T-1').findings.filter((f) => f.rule === 'gate.design-missing');
  };

  it('risk:regression ui: false with ui_repo and no design link or prototype raises no design finding, while ui: true with no design still does (GitHub #549, D-04)', () => {
    const marked = issue549({ marked: true });
    expect(marked).toContain('ui_repo: web');
    expect(marked).not.toContain('design:');
    expect(ready(marked)).toEqual([]);
    expect(ready(marked.replace('ui: false', 'ui: true')).length).toBeGreaterThan(0);
  });
});

it('ac-2 gate ready refuses a ui_repo that repos does not declare naming it and the declared names', () => {
  const ready = (ticket: string): GateResult => {
    const files: Record<string, string> = approved({ 'accord/config.yml': ISSUE_549_CONFIG, 'accord/tickets/T-1.md': ticket, 'accord/tickets/T-1/discuss.md': discussFor('T-1') }, 'T-1');
    const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
    return gateReady({ ...snapshot, claimPins: { 'T-1': { pin: UI_EVIDENCE_FROM } } }, 'T-1');
  };
  const declared = ready(issue549({ marked: true }));
  expect(declared.findings.filter((f) => f.level === 'error'), 'a declared ui_repo is ready').toEqual([]);

  const marked = issue549({ marked: true });
  const mobile = marked.replace('ui_repo: web', 'ui_repo: mobile');
  expect(mobile).not.toBe(marked);
  const r = ready(mobile);
  expect(r.verdict).toBe('fail');
  const errors = r.findings.filter((f) => f.level === 'error');
  expect(errors.map((f) => f.rule)).toEqual(['gate.ui-repo-unknown']);
  expect(errors[0]).toMatchObject({ level: 'error', file: 'accord/tickets/T-1.md', pointer: '/ui_repo' });
  expect(errors[0].reason).toContain('"mobile"');
  expect(errors[0].reason).toContain('"web"');
});

it('ac-4 a malformed ui repository line is one load finding and gate done adds no missing-line refusal', () => {
  const rules = ['load.ui-repository-invalid', RULE];
  const found = (r: GateResult) => r.findings.filter((f) => rules.includes(f.rule));
  expect(found(done()), 'a full record gives neither').toEqual([]);

  const r = done({ verification: text(block(2, 'leaves reply', 'UI repository: Web abc1234'), block(3, 'no reply yet', LABEL), block(4, 'running', LABEL)) });
  const hit = found(r);
  expect(hit.map((f) => f.rule)).toEqual(['load.ui-repository-invalid']);
  expect(hit[0]).toMatchObject({ file: FILE, line: 11 });
});

/** Gate ready on `ticket` with `config`, a claim fact when `claim` is not null, and `mutate` run on the loaded snapshot. */
const readyOf = (ticket: string, config = ISSUE_549_CONFIG, claim: { pin: string } | { error: string } | null = { pin: UI_EVIDENCE_FROM }, mutate?: (snapshot: RepoSnapshot) => void): GateResult => {
  const files: Record<string, string> = approved({ 'accord/config.yml': config, 'accord/tickets/T-1.md': ticket, 'accord/tickets/T-1/discuss.md': discussFor('T-1') }, 'T-1');
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  mutate?.(snapshot);
  return gateReady({ ...snapshot, ...(claim === null ? {} : { claimPins: { 'T-1': claim } }) }, 'T-1');
};
const unknown = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.ui-repo-unknown');

it('risk:complex-branching the ready refusal holds on every lane and claim and names the declared repositories or none', () => {
  const mobile = issue549({ marked: true }).replace('ui_repo: web', 'ui_repo: mobile');
  expect(mobile).not.toBe(issue549({ marked: true }));
  for (const lane of ['M', 'L', 'P', 'S', 'R']) expect(unknown(readyOf(mobile.replace('lane: M', 'lane: ' + lane))), lane).toHaveLength(1);
  expect(unknown(readyOf(mobile.replace('lane: M\n', ''))), 'no lane line').toHaveLength(1);
  for (const claim of [{ pin: '0.35.0' }, null, { error: 'git failed' }]) expect(unknown(readyOf(mobile, ISSUE_549_CONFIG, claim)), JSON.stringify(claim)).toHaveLength(1);
  expect(unknown(readyOf(issue549({ marked: true }))), 'a declared name').toEqual([]);
  expect(unknown(readyOf(issue549({ marked: false }))), 'no ui_repo').toEqual([]);

  expect(unknown(readyOf(mobile, CONFIG))[0].reason).toContain('declares no repository');
  const two = CONFIG + ['repos:', '  web:', '    remote: https://github.com/acme/web.git', '  api:', '    remote: https://github.com/acme/api.git', ''].join('\n');
  const reason = unknown(readyOf(mobile, two))[0].reason;
  expect(reason).toContain('"api"');
  expect(reason.indexOf('"api"')).toBeLessThan(reason.indexOf('"web"'));
  const labelled = text(...FULL.map((b) => b.map((l) => l.replace('UI repository: web', 'UI repository: mobile'))));
  expect(ui(done({ ticket: mobile, verification: labelled }))[0].reason).toContain('"web"');
});

it('risk:security the ready refusal escapes a control character and no team level lowers it', () => {
  const hostile = 'we\u001b[31mb';
  const r = unknown(readyOf(issue549({ marked: true }), ISSUE_549_CONFIG, { pin: UI_EVIDENCE_FROM }, (s) => void (s.tickets['T-1'].frontmatter!.ui_repo = hostile)));
  expect(r).toHaveLength(1);
  expect(r[0].reason).not.toContain('\u001b');
  expect(r[0].reason).toContain('\\u001b');

  const mobile = issue549({ marked: true }).replace('ui_repo: web', 'ui_repo: mobile');
  for (const v of ['warning', 'off']) {
    const config = ISSUE_549_CONFIG + `strictness:\n  levels:\n    gate.ui-repo-unknown: ${v}\n`;
    const result = readyOf(mobile, config);
    expect(unknown(result).map((f) => f.level), v).toEqual(['error']);
    expect(result.verdict, v).toBe('fail');
    const files: Record<string, string> = approved({ 'accord/config.yml': config, 'accord/tickets/T-1.md': mobile }, 'T-1');
    expect(lintSnapshot(loadSnapshot({ files, tree: Object.keys(files).sort() })).findings.some((f) => f.rule === 'lint.config-floor'), v).toBe(true);
  }
});

it('risk:regression an unrelated config error does not make a declared ui_repo look undeclared at ready or at done', () => {
  const config = ISSUE_549_CONFIG + 'profile: buidl\n';
  const ticket = issue549({ marked: true });
  const files: Record<string, string> = approved({ 'accord/config.yml': config, 'accord/tickets/T-1.md': ticket }, 'T-1');
  expect(loadSnapshot({ files, tree: Object.keys(files).sort() }).config, 'the config fails its schema and loads as undefined').toBeUndefined();
  expect(unknown(readyOf(ticket, config)), 'ready').toEqual([]);
  expect(ui(done({ config })).filter((f) => f.reason.includes('is not declared')), 'done').toEqual([]);
});
