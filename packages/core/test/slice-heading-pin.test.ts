// A plan written before slices existed may carry a heading such as `## Slice 1 results` (a results section, not a slice). From the release that
// reads slices, such a heading is reported as a broken slice heading; a ticket claimed before that release is not judged by it, and one
// claimed at or after it, or whose claim cannot be read, still is.
import { describe, expect, it } from 'vitest';
import { gatePlan, lintSnapshot, loadSnapshot, SLICES_FROM } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, PLAN, REPORT, sized } from '../../../test/helpers/lane.js';

type Claim = { pin: string } | { error: string };

const snapshotOf = (claim: Claim) => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1', { body: sized(8) }),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'accord/tickets/T-1/plan.md': PLAN + '\n## Slice 1 results\nWhat the first pass found.\n',
    },
    'T-1',
  );
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return { ...snapshot, claimPins: { 'T-1': claim } };
};
const heading = (findings: ReadonlyArray<{ rule: string }>) => findings.filter((f) => f.rule === 'load.slice-heading');

describe('risk:regression a slice-like heading in a plan claimed before slices existed', () => {
  it('risk:regression a ticket claimed at 0.20.3 carries no load.slice-heading in lint or in the plan gate', () => {
    const snapshot = snapshotOf({ pin: '0.20.3' });
    expect(heading(snapshot.errors), 'the loader still reports it').toHaveLength(1);
    expect(heading(lintSnapshot(snapshot).findings)).toEqual([]);
    expect(heading(gatePlan(snapshot, 'T-1').findings)).toEqual([]);
  });

  it('risk:regression a ticket claimed at the release that reads slices keeps the error and fails the plan gate', () => {
    const snapshot = snapshotOf({ pin: SLICES_FROM });
    expect(heading(lintSnapshot(snapshot).findings)).toHaveLength(1);
    const gate = gatePlan(snapshot, 'T-1');
    expect(heading(gate.findings)).toHaveLength(1);
    expect(gate.verdict).toBe('fail');
  });

  it('risk:security a claim fact that failed to read keeps the error, so a hand edit cannot hide it', () => {
    const snapshot = snapshotOf({ error: 'git could not read the claim' });
    expect(heading(lintSnapshot(snapshot).findings)).toHaveLength(1);
    expect(heading(gatePlan(snapshot, 'T-1').findings)).toHaveLength(1);
  });
});
