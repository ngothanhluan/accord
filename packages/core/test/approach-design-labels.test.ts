// The three design lines of an approach written bold or numbered count as labels; a value that is empty or only an angle-bracket placeholder does not (10.1.1 IN-04, the adjacency edge of a bold label
// touching its colon and value). The rule stays a warning.
import { describe, expect, it } from 'vitest';
import { gateReady, loadSnapshot } from '../src/index.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { discussFor, junit, laneTicket, LANE_BODY, pinned, REPORT } from '../../../test/helpers/lane.js';

const RULE = 'gate.approach-design-missing';
const bodyWith = (lines: string[]): string => LANE_BODY.slice(0, LANE_BODY.indexOf('## Approach')) + '## Approach\n' + lines.join('\n') + '\n';
const build = (approach: string[]): RepoSnapshot => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': pinned('0.29.0'),
      'accord/tickets/T-1.md': laneTicket('T-1', { body: bodyWith(approach) }),
      'accord/tickets/T-1/discuss.md': discussFor('T-1'),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
    },
    'T-1',
  );
  return loadSnapshot({ files, tree: Object.keys(files).sort() });
};
const check = (approach: string[]): GateResult => gateReady(build(approach), 'T-1');
const design = (r: GateResult) => r.findings.filter((f) => f.rule === RULE);
const missingOf = (r: GateResult): string => design(r)[0].reason.split(': write')[0];
const OTHERS = ['- Layers and ports: a', '- New pattern: none — x'];

describe('design labels written bold or numbered (10.1.1 IN-04)', () => {
  it('risk:parsing a bold or numbered label with its value counts (10.1.1 IN-04)', () => {
    expect(design(check(['- **Layers and ports:** cli to core', '- **Follows**: src/x.ts', '1. New pattern: none — reuse']))).toEqual([]);
    expect(design(check(['1. **Layers and ports:** cli', '2) Follows: a.ts', '3) __New pattern__: none — reuse']))).toEqual([]);
    expect(design(check(['- __Layers and ports:__ a', '* **Follows:** b', '+ **New pattern**: c']))).toEqual([]);
  });

  it('risk:parsing a bold label touching its colon and value counts (10.1.1 IN-04, RVT-10 adjacency)', () => {
    expect(design(check(['- **Follows:**x', ...OTHERS]))).toEqual([]);
    expect(design(check(['- **Follows**:x', ...OTHERS]))).toEqual([]);
  });

  it('risk:parsing a label with nothing after it, or only a placeholder, stays missing and the finding stays a warning (10.1.1 IN-04)', () => {
    for (const line of ['- **Follows:**', '- **Follows**:', '- **Follows:** <the file it follows>', '- Follows: <file>', '- Follows:   ', '1. Follows: <a file>']) {
      const r = check([line, ...OTHERS]);
      expect(design(r), line).toHaveLength(1);
      expect(missingOf(r), line).toContain('Follows');
      expect(missingOf(r), line).not.toContain('Layers');
      expect(design(r)[0].level).toBe('warning');
    }
  });

  it('risk:regression a value that only starts with an angle bracket still counts, and the plain three labels give no warning as before (10.1.1 IN-04)', () => {
    expect(design(check(['- Follows: <a href> in src/x.html', ...OTHERS]))).toEqual([]);
    expect(design(check(['- Layers and ports: x', '- Follows: src/a.ts', '- New pattern: none — reason']))).toEqual([]);
  });
});
