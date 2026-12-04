// #466: plan-baseline.md item 5 tells the session how a Done-stage fallback runs in both baseline modes, and that --yes (and --include-unmapped) go only on the owner's yes.
// The gate's texts and the command's last line point to it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { baselineGap, loadSnapshot } from '../src/index.js';
import { gateDone } from '../src/gate/index.js';
import { CONFIG, REPORT, junit, laneTicket } from '../../../test/helpers/lane.js';

const collapse = (text: string): string => text.replace(/\s+/g, ' ');
const SOURCE = collapse(readFileSync(fileURLToPath(new URL('../skills/accord/plan-baseline.md', import.meta.url)), 'utf8'));
const RENDERED = collapse(readFileSync(fileURLToPath(new URL('../../../.claude/skills/accord/plan-baseline.md', import.meta.url)), 'utf8'));

describe('plan-baseline.md item 5 (#466)', () => {
  it.each([
    ['source', SOURCE],
    ['rendered copy', RENDERED],
  ])('risk:regression the %s ties --yes and --include-unmapped to the owner\'s yes and names the strict path (#466)', (_name, text) => {
    expect(text).toContain('run it without `--yes` and show the owner every list it prints');
    expect(text).toContain("Only on the owner's yes, run it again with `--yes`");
    expect(text).toContain('add `--include-unmapped` only when the owner has checked');
    expect(text).toContain('Under `tests.baseline: strict` it never writes this branch');
  });

  it('risk:regression item 5 sits after item 4 and before the closing line (#466)', () => {
    const four = SOURCE.indexOf('On a team, the file reaches the main branch');
    const five = SOURCE.indexOf('--from-default-branch');
    const closing = SOURCE.indexOf('Never create the file in any other step');
    expect(four).toBeGreaterThan(-1);
    expect(five).toBeGreaterThan(four);
    expect(closing).toBeGreaterThan(five);
  });

  it('risk:regression the gate texts point to plan-baseline.md and say only on the owner\'s yes (#466)', () => {
    const cases = { 'test/main.test.ts#from-main': 'passed', 'Shop.Tests.CartTests#adds-item': 'passed' } as const;
    const s = loadSnapshot({
      files: { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), [REPORT]: junit(cases) },
      tree: ['test/main.test.ts', 'accord/config.yml', 'accord/tickets/T-1.md', REPORT],
      branchFacts: {
        'T-1': {
          base: 'b'.repeat(40),
          changes: [{ path: 'src/a.ts', kind: 'modified', lines: 1 }],
          synced: [],
          untracedFacts: { uncommitted: [], baselineAtBase: null, baselineNow: null },
        },
      },
    });
    const findings = gateDone(s, 'T-1').findings.filter((f) => f.rule === 'gate.test-untraced' || f.rule === 'gate.test-untraced-default');
    expect(findings.map((f) => f.rule).sort()).toEqual(['gate.test-untraced', 'gate.test-untraced-default']);
    for (const f of findings) {
      expect(f.reason).toContain('(plan-baseline.md)');
      expect(f.reason).toContain("only on the owner's yes");
    }
  });
});

describe('the audit fix for removable baseline lines (#466)', () => {
  it('risk:regression it says that by hand the baseline only shrinks, so deleting is allowed (#466)', () => {
    expect(baselineGap([{ id: 'a#x', why: 'absent', line: 3 }], 1)?.fix).toMatch(
      /of accord\/tests-baseline\.txt, from the bottom up, \(by hand the baseline only shrinks, so deleting is allowed\)$/,
    );
  });
});
