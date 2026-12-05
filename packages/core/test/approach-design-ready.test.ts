// Phase 10.1.1 D-15, D-16 (GitHub #465): `gate ready` warns when the `## Approach` of a lane M or P ticket claimed at DESIGN_FIRST_FROM or later lacks
// one of the three labelled design lines. A warning, never an error; a ticket claimed earlier, another lane, an empty approach and a switched-off stage get none.
import { describe, expect, it } from 'vitest';
import { gateReady, lintSnapshot, loadSnapshot, resolveStrictness, templates } from '../src/index.js';
import { DESIGN_FIRST_FROM } from '../src/round/pin.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { discussFor, junit, laneTicket, LANE_BODY, LANE_S_BODY, pinned, REPORT } from '../../../test/helpers/lane.js';

const RULE = 'gate.approach-design-missing';
const THREE = ['- Layers and ports: the report writer only, no port', '- Follows: src/export.ts write()', '- New pattern: none — a csv branch is no new abstraction'];
// LANE_BODY with its `## Approach` replaced by `lines`
const bodyWith = (lines: string[]): string => LANE_BODY.slice(0, LANE_BODY.indexOf('## Approach')) + '## Approach\n' + lines.join('\n') + '\n';

interface Opts {
  approach?: string[];
  lane?: string;
  config?: string;
  claim?: { pin: string } | { error: string };
  body?: string;
}
const build = ({ approach = ['- Chosen: a csv mode'], lane, config = pinned('0.29.0'), claim, body }: Opts = {}): RepoSnapshot => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': config,
      'accord/tickets/T-1.md': laneTicket('T-1', { ...(lane === undefined ? {} : { lane }), body: body ?? bodyWith(approach) }),
      'accord/tickets/T-1/discuss.md': discussFor('T-1'),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
    },
    'T-1',
  );
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return claim === undefined ? snapshot : { ...snapshot, claimPins: { 'T-1': claim } };
};
const check = (o: Opts = {}): GateResult => gateReady(build(o), 'T-1');
const design = (r: GateResult) => r.findings.filter((f) => f.rule === RULE);
// the labels a finding names as missing: its reason up to the instruction that lists all three
const named = (r: GateResult): string => design(r)[0].reason.split(': write')[0];

describe('the design-first warning at gate ready (D-15, D-16)', () => {
  it('risk:regression the cut-off is 0.29.0 (D-16)', () => {
    expect(DESIGN_FIRST_FROM).toBe('0.29.0');
  });

  it('risk:regression a lane M approach with no label gets one warning naming all three and the verdict stays pass (D-15, D-16)', () => {
    const r = check();
    const f = design(r);
    expect(f).toHaveLength(1);
    expect(f[0].level).toBe('warning');
    expect(f[0].file).toBe('accord/tickets/T-1.md');
    expect(f[0].reason).toContain('Layers and ports');
    expect(f[0].reason).toContain('Follows');
    expect(f[0].reason).toContain('New pattern');
    expect(r.verdict).toBe('pass');
  });

  it('risk:regression a ticket claimed at 0.28.1 gets no warning, one claimed at 0.29.0 does, and a failed claim read fails closed (D-16)', () => {
    expect(design(check({ claim: { pin: '0.28.1' } }))).toEqual([]);
    expect(design(check({ claim: { pin: '0.29.0' } }))).toHaveLength(1);
    expect(design(check({ claim: { error: 'git failed' } }))).toHaveLength(1);
    // no claim fact: the working-tree pin decides
    expect(design(check({ config: pinned('0.28.1') }))).toEqual([]);
    expect(design(check({ config: pinned('0.29.0') }))).toHaveLength(1);
  });

  it('risk:regression an approach with all three labels, a bare none among them, gets no warning (D-15)', () => {
    expect(design(check({ approach: THREE }))).toEqual([]);
    expect(design(check({ approach: ['- Layers and ports: none', '- Follows: none', '- New pattern: none'] }))).toEqual([]);
  });

  it('risk:parsing a label counts with any list marker, no marker, any case and extra spaces (D-15)', () => {
    expect(design(check({ approach: ['* Layers and ports: a', '- Follows: b', 'New pattern: c'] }))).toEqual([]);
    expect(design(check({ approach: ['+ layers and ports: domain only', '* Follows: src/a.ts', '- NEW PATTERN:   x'] }))).toEqual([]);
    expect(design(check({ approach: ['-   Layers and ports:   a', 'Follows:   b', '* New pattern:	c'] }))).toEqual([]);
  });

  it('risk:parsing a label with no value, or inside an HTML comment, does not count and only the missing labels are named (D-15)', () => {
    const emptied = check({ approach: ['- Layers and ports: a', '- Follows:', '- New pattern:   '] });
    expect(design(emptied)).toHaveLength(1);
    expect(named(emptied)).toBe('"## Approach" lacks Follows, New pattern');

    const commented = check({ approach: ['<!-- - Layers and ports: x', '- Follows: y -->', '- Follows: z', '- New pattern: w'] });
    expect(design(commented)).toHaveLength(1);
    expect(named(commented)).toBe('"## Approach" lacks Layers and ports');
    // a label in prose or a code fence is no line of the list
    expect(design(check({ approach: ['- Chosen: x', 'See Follows: in the docs'] }))).toHaveLength(1);
  });

  it('risk:regression lane P gets the warning; lanes S, R, L and a ticket with no lane get none (D-16 Ruling)', () => {
    expect(design(check({ lane: 'P' }))).toHaveLength(1);
    expect(design(check({ lane: 'M' }))).toHaveLength(1);
    for (const lane of ['L', 'R', '']) expect(design(check({ lane })), `lane ${lane || '(none)'}`).toEqual([]);
    expect(design(check({ lane: 'S', body: LANE_S_BODY }))).toEqual([]);
  });

  it('risk:regression an empty approach gets gate.approach-empty and no design warning (D-15)', () => {
    const r = check({ approach: ['<!-- About fifteen lines -->'] });
    expect(r.findings.some((f) => f.rule === 'gate.approach-empty')).toBe(true);
    expect(design(r)).toEqual([]);
    expect(r.verdict).toBe('fail');
  });

  it('risk:regression with the approach stage switched off for lane M there is no warning (D-16)', () => {
    const off = pinned('0.29.0') + 'strictness:\n  stages:\n    M:\n      approach: off\n';
    expect(design(check({ config: off }))).toEqual([]);
    expect(design(check({ config: pinned('0.29.0') }))).toHaveLength(1);
  });

  it('risk:regression strictness.levels turns the warning off or raises it, and lint reports no config-floor problem (D-16 Ruling)', () => {
    const level = (v: string): string => pinned('0.29.0') + `strictness:\n  levels:\n    ${RULE}: ${v}\n`;
    expect(design(check({ config: level('off') }))).toEqual([]);
    expect(check({ config: level('off') }).verdict).toBe('pass');
    const raised = check({ config: level('error') });
    expect(design(raised).map((f) => f.level)).toEqual(['error']);
    expect(raised.verdict).toBe('fail');
    expect(design(check({ config: level('warning') })).map((f) => f.level)).toEqual(['warning']);
    for (const v of ['off', 'error']) {
      const problems = lintSnapshot(build({ config: level(v) })).findings.filter((f) => f.rule === 'lint.config-floor');
      expect(problems, v).toEqual([]);
    }
    expect(resolveStrictness(build({ config: level('off') }).config).levels[RULE]).toBe('off');
  });

  it('risk:regression the lane ticket template names the three labels inside the Approach comment only, so an untouched template still fails gate.approach-empty (D-15)', () => {
    const text = templates['ticket-lane.md'];
    const at = text.indexOf('## Approach');
    expect(at).toBeGreaterThan(-1);
    const approach = text.slice(at);
    for (const label of ['Layers and ports', 'Follows', 'New pattern']) expect(approach, label).toContain(`- ${label}:`);
    expect(approach).toContain('About fifteen lines');
    // outside its comment the section holds nothing
    expect(approach.replace(/<!--[\s\S]*?-->/g, '').replace('## Approach', '').trim()).toBe('');
    const files = { 'accord/config.yml': pinned('0.29.0'), 'accord/tickets/T-1.md': laneTicket('T-1', { body: LANE_BODY.slice(0, LANE_BODY.indexOf('## Approach')) + approach }) };
    const r = gateReady(loadSnapshot({ files, tree: Object.keys(files).sort() }), 'T-1');
    expect(r.findings.some((f) => f.rule === 'gate.approach-empty')).toBe(true);
    expect(design(r)).toEqual([]);
  });
});
