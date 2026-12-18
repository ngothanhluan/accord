// GitHub #549: gate.screen-unmarked warns, at gate ready and gate done, when a scenario's outcome says what a user sees but the scenario carries no `@ui` tag (on a marked or an unmarked ticket), and when a ticket
// tags a scenario `@ui` but sets neither `ui: true` nor `ui_repo`. A warning by default; a team raises it with strictness.levels. Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { gateDone, gateReady, lintSnapshot, loadSnapshot } from '../src/index.js';
import { UI_WORDING_FROM } from '../src/round/pin.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { discussFor } from '../../../test/helpers/lane.js';
import { ISSUE_549_CONFIG, issue549 } from './helpers/issue-549.js';

const RULE = 'gate.screen-unmarked';
const FILE = 'accord/tickets/T-1.md';

interface Opts {
  ticket?: string;
  config?: string;
  claim?: { pin: string } | { error: string } | null;
  slice?: string[];
}
const build = ({ ticket = issue549({ marked: false }), config = ISSUE_549_CONFIG, claim = { pin: UI_WORDING_FROM }, slice }: Opts = {}): RepoSnapshot => {
  const files: Record<string, string> = approved({ 'accord/config.yml': config, [FILE]: ticket, 'accord/tickets/T-1/discuss.md': discussFor('T-1') }, 'T-1');
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return { ...snapshot, ...(claim === null ? {} : { claimPins: { 'T-1': claim } }), ...(slice === undefined ? {} : { doneSlice: { 'T-1': slice } }) };
};
const ready = (o: Opts = {}): GateResult => gateReady(build(o), 'T-1');
const done = (o: Opts = {}): GateResult => gateDone(build(o), 'T-1');
const screen = (r: GateResult) => r.findings.filter((f) => f.rule === RULE);
/** The Markdown line, in the approved ticket file the gate reads (approval adds a frontmatter line), of the first line of `ticket` that holds `needle`. */
const lineOf = (ticket: string, needle: string): number =>
  approved({ 'accord/config.yml': ISSUE_549_CONFIG, [FILE]: ticket }, 'T-1')[FILE].split('\n').findIndex((l) => l.includes(needle)) + 1;
/** The #549 ticket marked `ui_repo: web` with that line removed: every screen scenario tagged `@ui`, neither marker (the D-15 shape). */
const unmarked549 = (): string => {
  const marked = issue549({ marked: true });
  const text = marked.replace('ui_repo: web\n', '');
  expect(text).not.toBe(marked);
  return text;
};
const level = (v: string): string => ISSUE_549_CONFIG + `strictness:\n  levels:\n    ${RULE}: ${v}\n`;

describe('the screen-unmarked warning at gate ready (GitHub #549, UIX-01)', () => {
  it('risk:regression an unmarked #549 ticket gets two warnings, for ac-2 (leaves only) and ac-3 (shows), and none for ac-4 (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: false });
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(2);
    expect(f.every((x) => x.level === 'warning' && x.file === FILE)).toBe(true);
    const ac2 = lineOf(ticket, 'Scenario: the chat leaves only');
    const ac3 = lineOf(ticket, 'Scenario: the chat shows that');
    const at2 = f.find((x) => x.line === ac2)!;
    const at3 = f.find((x) => x.line === ac3)!;
    expect(at2.reason).toContain('leaves only');
    expect(at2.reason).toContain(JSON.stringify("the chat leaves only the agent's reply"));
    expect(at3.reason).toContain('shows');
    for (const x of f) for (const word of ['@ui', 'ui: true', 'ui_repo']) expect(x.reason, word).toContain(word);
    expect(f.some((x) => x.line === lineOf(ticket, 'Scenario: the agent is reported as running'))).toBe(false);
  });

  it('risk:regression the same ticket with the rule off gives no finding and the same verdict as the default (GitHub #549, UIX-01)', () => {
    const off = ready({ config: level('off') });
    expect(screen(off)).toEqual([]);
    expect(ready().verdict).toBe(off.verdict);
  });

  it('risk:regression a marked #549 ticket with every screen scenario tagged @ui gives no finding (GitHub #549, UIX-01)', () => {
    expect(screen(ready({ ticket: issue549({ marked: true }) }))).toEqual([]);
  });

  it('risk:regression a marked ticket with ac-3 left untagged gets one warning at ac-3 that names @ui and the ui_repo it already sets, and asks for no marker (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: true, untagged: ['ac-3'] });
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'warning', file: FILE, line: lineOf(ticket, 'Scenario: the chat shows that') });
    expect(f[0].reason).toContain('shows');
    expect(f[0].reason).toContain('@ui');
    expect(f[0].reason).toContain('"web"');
    expect(f[0].reason).not.toContain('ui: true');
  });

  it('risk:regression no finding names ac-4, whose outcome holds no screen word (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: false });
    expect(screen(ready({ ticket })).map((x) => x.line)).not.toContain(lineOf(ticket, 'Scenario: the agent is reported as running'));
  });

  it('risk:regression a ticket with every screen scenario tagged @ui but no marker gets one marker warning at the ticket and the first @ui scenario (GitHub #549, UIX-01)', () => {
    const ticket = unmarked549();
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'warning', file: FILE, line: lineOf(ticket, 'Scenario: the chat leaves only') });
    expect(f[0].reason).toContain(JSON.stringify("the chat leaves only the agent's reply"));
    expect(f[0].reason).toContain('3 tagged @ui');
    expect(f[0].reason).toContain('ui_repo: ');
    expect(f[0].reason).toContain('ui: true');
  });
});

// Task 2 extends this file below.
void [done, lintSnapshot];
