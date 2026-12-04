// #466: at Done, an untraced report case whose test file the ticket's branch does not change is not an error: it came with
// the default branch, and one warning lists it. The ticket's own cases and the cases that map to no file stay errors.
import { describe, expect, it } from 'vitest';
import { loadSnapshot } from '../src/index.js';
import type { BranchFact, Finding } from '../src/index.js';
import { gateDone } from '../src/gate/index.js';
import { OVERRIDABLE } from '../src/gate/floor.js';
import { DONE_RULES } from '../src/gate/rules.js';
import { baselineMarker, caseFile, splitUntraced } from '../src/index.js';
import { CONFIG, LANE_BODY, REPORT, junit, laneTicket } from '../../../test/helpers/lane.js';

type Cases = Record<string, 'passed' | 'failed' | 'skipped'>;

const UNTRACED = (id: string): string =>
  `test "${id}" is named by no scenario's @test:, carries no risk:, and is not in accord/tests-baseline.txt`;
const UNMAPPED_HINT =
  '; its class name is no file of this repository, so the gate cannot tell whether it came with the default branch: if it did, add it to the baseline with accord tests baseline --from-default-branch --include-unmapped, which takes --yes only on the owner\'s yes (plan-baseline.md)';
const UNTRACED_DEFAULT = (n: number, shown: string): string =>
  n === 1
    ? `1 untraced test case came with the default branch: this branch does not change its test file, so it does not block Done (${shown}); trace each with @test: or risk:, or add them to the baseline with accord tests baseline --from-default-branch, which takes --yes only on the owner's yes (plan-baseline.md)`
    : `${n} untraced test cases came with the default branch: this branch does not change their test files, so they do not block Done (${shown}); trace each with @test: or risk:, or add them to the baseline with accord tests baseline --from-default-branch, which takes --yes only on the owner's yes (plan-baseline.md)`;
const FACTS_UNREAD = (error: string): string =>
  `git could not read what gate.test-untraced needs from this branch (its uncommitted paths and accord/tests-baseline.txt at the merge base with the default branch): ${error}; fix that and run accord gate done again`;

const CASES: Cases = {
  'test/main.test.ts#from-main': 'passed',
  'test/other.test.ts#from-pr': 'passed',
  'test/own.test.ts#mine': 'passed',
  'test/wip.test.ts#wip': 'passed',
  'Shop.Tests.CartTests#adds-item': 'passed',
};
const OLD = '# a header\nlegacy#kept\n';
const BASE = 'b'.repeat(40);
const MARK = baselineMarker('c'.repeat(40));
const BASELINED_OWN = (id: string, file: string): string =>
  `test "${id}" is under a "# from the default branch" line this branch added to accord/tests-baseline.txt, but this branch changes its test file ${file}, so it is the ticket's own case: remove its line and trace it with @test: or risk:`;
const tree = [
  'src/a.ts',
  'src/Shop.Tests/CartTests.cs',
  'test/main.test.ts',
  'test/other.test.ts',
  'test/own.test.ts',
  'test/wip.test.ts',
  'accord/config.yml',
  'accord/tickets/T-1.md',
  'accord/tests-baseline.txt',
  REPORT,
];
const CHANGES: Extract<BranchFact, { base: string }>['changes'] = [
  { path: 'test/own.test.ts', kind: 'added', lines: 4 },
  { path: 'src/Shop.Tests/CartTests.cs', kind: 'added', lines: 9 },
  { path: 'src/a.ts', kind: 'modified', lines: 3 },
  { path: 'accord/tickets/T-1/plan.md', kind: 'added', lines: 8 },
];
const FACT: BranchFact = {
  base: BASE,
  changes: CHANGES,
  synced: [],
  untracedFacts: { uncommitted: ['test/wip.test.ts'], baselineAtBase: OLD, baselineNow: OLD },
};

function snap(over: { files?: Record<string, string>; fact?: BranchFact; cases?: Cases; tree?: string[] } = {}) {
  return loadSnapshot({
    files: {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1'),
      [REPORT]: junit(over.cases ?? CASES),
      'accord/tests-baseline.txt': OLD,
      ...over.files,
    },
    tree: over.tree ?? tree,
    branchFacts: { 'T-1': over.fact ?? FACT },
  });
}
const by = (s: ReturnType<typeof snap>, rule: string): Finding[] => gateDone(s, 'T-1').findings.filter((f) => f.rule === rule);

describe('gate.test-untraced and gate.test-untraced-default (#466)', () => {
  it('risk:regression own and unmapped cases stay errors, in report order (#466)', () => {
    const f = by(snap(), 'gate.test-untraced');
    expect(f.map((x) => x.reason)).toEqual([
      UNTRACED('Shop.Tests.CartTests#adds-item') + UNMAPPED_HINT,
      UNTRACED('test/own.test.ts#mine'),
      UNTRACED('test/wip.test.ts#wip'),
    ]);
    expect(f.every((x) => x.level === 'error' && x.file === REPORT)).toBe(true);
  });

  it('risk:regression cases of files the branch does not change are one warning (#466)', () => {
    const f = by(snap(), 'gate.test-untraced-default');
    expect(f).toHaveLength(1);
    expect(f[0].level).toBe('warning');
    expect(f[0].file).toBe(REPORT);
    expect(f[0].reason).toBe(UNTRACED_DEFAULT(2, 'test/main.test.ts#from-main, test/other.test.ts#from-pr'));
  });

  it('risk:regression a file the branch changes makes its case an error again (#466)', () => {
    const fact: BranchFact = { ...FACT, changes: [...CHANGES, { path: 'test/main.test.ts', kind: 'modified', lines: 0 }] } as BranchFact;
    const s = snap({ fact });
    expect(by(s, 'gate.test-untraced').map((x) => x.reason)).toContain(UNTRACED('test/main.test.ts#from-main'));
    expect(by(s, 'gate.test-untraced-default')[0].reason).toBe(UNTRACED_DEFAULT(1, 'test/other.test.ts#from-pr'));
  });

  it('risk:regression a backslash in a class name reads as a slash (#466)', () => {
    expect(caseFile('test\\other.test.ts#back')).toBe('test/other.test.ts');
    expect(caseFile('./test/other.test.ts#back')).toBe('test/other.test.ts');
    expect(caseFile('no-hash')).toBeUndefined();
    expect(splitUntraced(['test\\other.test.ts#back'], new Set(['test/other.test.ts']), new Set())).toEqual({
      own: [],
      fromDefault: ['test\\other.test.ts#back'],
      unmapped: [],
    });
    const f = by(snap({ cases: { ...CASES, 'test\\other.test.ts#back': 'passed' } }), 'gate.test-untraced-default');
    expect(f).toHaveLength(1);
    expect(f[0].reason).toMatch(/^3 untraced test cases/);
  });

  it('risk:regression more than five cases show the first five and an ellipsis (#466)', () => {
    const cases: Cases = {};
    const files: string[] = [];
    for (let i = 1; i <= 7; i++) {
      cases[`test/f${i}.test.ts#c`] = 'passed';
      files.push(`test/f${i}.test.ts`);
    }
    const f = by(snap({ cases, tree: [...tree, ...files] }), 'gate.test-untraced-default');
    expect(f).toHaveLength(1);
    expect(f[0].reason).toBe(
      UNTRACED_DEFAULT(7, 'test/f1.test.ts#c, test/f2.test.ts#c, test/f3.test.ts#c, test/f4.test.ts#c, test/f5.test.ts#c, ...'),
    );
  });

  it('risk:regression without host facts every untraced case is an error and no warning is given (#466)', () => {
    const noFacts: BranchFact = { base: BASE, changes: CHANGES, synced: [] };
    for (const fact of [noFacts, { error: 'no git' } as BranchFact]) {
      const s = snap({ fact });
      expect(by(s, 'gate.test-untraced').map((x) => x.reason)).toEqual(Object.keys(CASES).sort().map(UNTRACED));
      expect(by(s, 'gate.test-untraced-default')).toEqual([]);
    }
  });

  it('risk:regression facts git could not read add one error and keep every case an error (#466)', () => {
    const fact: BranchFact = { base: BASE, changes: CHANGES, synced: [], untracedFacts: { error: 'boom' } };
    const f = by(snap({ fact }), 'gate.test-untraced');
    // gateDone sorts findings by file, so the finding on accord/tests-baseline.txt comes before the ones on the report.
    expect(f.filter((x) => x.file === REPORT).map((x) => x.reason)).toEqual(Object.keys(CASES).sort().map(UNTRACED));
    expect(f.filter((x) => x.file === 'accord/tests-baseline.txt').map((x) => x.reason)).toEqual([FACTS_UNREAD('boom')]);
    expect(f).toHaveLength(6);
    expect(by(snap({ fact }), 'gate.test-untraced-default')).toEqual([]);
  });

  it('risk:regression the warning row follows the error row and a team may lower it (#466)', () => {
    const ids = DONE_RULES.map((r) => r.id);
    const i = ids.indexOf('gate.test-untraced');
    expect(ids[i + 1]).toBe('gate.test-untraced-default');
    const row = DONE_RULES[i + 1];
    expect(row.level).toBe('warning');
    expect(row.profiles).toEqual(['build', 'maintain']);
    expect(OVERRIDABLE).toContain('gate.test-untraced-default');
  });
});

describe('the flexible guard (#466 R19)', () => {
  const withBaseline = (now: string, atBase: string | null = OLD, extra: { ticket?: string } = {}) =>
    snap({
      files: { 'accord/tests-baseline.txt': now, ...(extra.ticket === undefined ? {} : { 'accord/tickets/T-1.md': extra.ticket }) },
      fact: { base: BASE, changes: CHANGES, synced: [], untracedFacts: { uncommitted: ['test/wip.test.ts'], baselineAtBase: atBase, baselineNow: now } },
    });
  const guard = (s: ReturnType<typeof snap>) => by(s, 'gate.test-untraced').filter((f) => f.file === 'accord/tests-baseline.txt');

  it('risk:regression a marked line this branch added for a case of a changed test file fails (#466)', () => {
    const f = guard(withBaseline(OLD + MARK + '\ntest/own.test.ts#mine\n'));
    expect(f).toHaveLength(1);
    expect(f[0].level).toBe('error');
    expect(f[0].reason).toBe(BASELINED_OWN('test/own.test.ts#mine', 'test/own.test.ts'));
  });

  it('risk:regression an older, untouched, unmapped, traced or risk-named marked id does not fail (#466)', () => {
    const older = OLD + MARK + '\ntest/own.test.ts#mine\n';
    expect(guard(withBaseline(older, older))).toEqual([]);
    expect(guard(withBaseline(OLD + MARK + '\ntest/main.test.ts#from-main\n'))).toEqual([]);
    expect(guard(withBaseline(OLD + MARK + '\nShop.Tests.CartTests#adds-item\n'))).toEqual([]);
    const named = laneTicket('T-1', { body: LANE_BODY.replace('@test:export#writes-csv', '@test:test/own.test.ts#mine') });
    expect(guard(withBaseline(older, OLD, { ticket: named }))).toEqual([]);
    const riskText = OLD + MARK + '\ntest/own.test.ts#risk:mine\n';
    const s = snap({
      cases: { ...CASES, 'test/own.test.ts#risk:mine': 'passed' },
      files: { 'accord/tests-baseline.txt': riskText },
      fact: { base: BASE, changes: CHANGES, synced: [], untracedFacts: { uncommitted: [], baselineAtBase: OLD, baselineNow: riskText } },
    });
    expect(guard(s)).toEqual([]);
  });

  it('risk:regression an unmarked hand-added line counts as before (#466)', () => {
    const s = withBaseline(OLD + 'test/own.test.ts#mine\n');
    expect(guard(s)).toEqual([]);
    expect(by(s, 'gate.test-untraced').map((f) => f.reason)).not.toContain(UNTRACED('test/own.test.ts#mine'));
  });

  it('risk:regression a file absent at the merge base still counts under flexible (#466)', () => {
    const s = snap({
      cases: { ...CASES, 'legacy#kept': 'passed' },
      files: { 'accord/tests-baseline.txt': 'legacy#kept\n' },
      fact: { base: BASE, changes: CHANGES, synced: [], untracedFacts: { uncommitted: [], baselineAtBase: null, baselineNow: 'legacy#kept\n' } },
    });
    const reasons = by(s, 'gate.test-untraced').map((f) => f.reason);
    expect(reasons).not.toContain(UNTRACED('legacy#kept'));
    expect(reasons).not.toContain(UNTRACED('legacy#kept') + UNMAPPED_HINT);
    expect(guard(s)).toEqual([]);
  });
});

describe('tests.baseline strict (#466 R13, R17)', () => {
  const STRICT = CONFIG.replace(`  report: ${REPORT}\n`, `  report: ${REPORT}\n  baseline: strict\n`);
  const SHOP = 'Shop.Tests.CartTests#adds-item';
  const strictSnap = (now: string | null, atBase: string | null, over: { cases?: Cases } = {}) =>
    snap({
      cases: over.cases,
      files: { 'accord/config.yml': STRICT, ...(now === null ? {} : { 'accord/tests-baseline.txt': now }) },
      fact: { base: BASE, changes: CHANGES, synced: [], untracedFacts: { uncommitted: ['test/wip.test.ts'], baselineAtBase: atBase, baselineNow: now } },
    });
  const BRANCH_ONLY = (id: string): string =>
    `test "${id}" is named by no scenario's @test: and carries no risk:, and its line in accord/tests-baseline.txt is not on the default branch (merge base ${BASE.slice(0, 7)}): under tests.baseline: strict a baseline line counts at Done only once it is on the default branch`;
  const reasons = (s: ReturnType<typeof snap>) => by(s, 'gate.test-untraced').map((f) => f.reason);

  it('risk:regression the setting validates and defaults to flexible (#466)', () => {
    expect(snap({ files: { 'accord/config.yml': STRICT } }).config?.tests?.baseline).toBe('strict');
    expect(snap({ files: { 'accord/config.yml': STRICT } }).errors).toEqual([]);
    expect(snap().config?.tests?.baseline).toBeUndefined();
    const bad = snap({ files: { 'accord/config.yml': STRICT.replace('baseline: strict', 'baseline: loose') } });
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it('risk:regression a hand-written marked line on the branch still fails under strict, even for an unmapped case (#466)', () => {
    const s = strictSnap(OLD + MARK + `\n${SHOP}\ntest/own.test.ts#mine\n`, OLD);
    expect(reasons(s)).toContain(BRANCH_ONLY(SHOP) + UNMAPPED_HINT);
    expect(reasons(s)).toContain(BRANCH_ONLY('test/own.test.ts#mine'));
    expect(reasons(s).some((r) => r.includes('is under a "# from the default branch" line'))).toBe(false);
    expect(gateDone(s, 'T-1').verdict).toBe('fail');
  });

  it('risk:regression lines already at the merge base exempt their cases (#466)', () => {
    const text = OLD + MARK + `\n${SHOP}\ntest/own.test.ts#mine\n`;
    const r = reasons(strictSnap(text, text));
    expect(r.some((x) => x.includes(SHOP) || x.includes('test/own.test.ts#mine'))).toBe(false);
  });

  it('risk:regression a baseline file absent at the merge base is an empty baseline (#466)', () => {
    const r = reasons(strictSnap('legacy#kept\n', null, { cases: { ...CASES, 'legacy#kept': 'passed' } }));
    expect(r).toContain(BRANCH_ONLY('legacy#kept') + UNMAPPED_HINT);
  });

  it('risk:regression a line removed on the branch is untraced as before (#466)', () => {
    const r = reasons(strictSnap('# a header\n', OLD, { cases: { ...CASES, 'legacy#kept': 'passed' } }));
    expect(r).toContain(UNTRACED('legacy#kept') + UNMAPPED_HINT);
  });

  it('risk:regression the same fixture under the default counts the unmapped case and fails only the own one (#466)', () => {
    const text = OLD + MARK + `\n${SHOP}\ntest/own.test.ts#mine\n`;
    const s = snap({
      files: { 'accord/tests-baseline.txt': text },
      fact: { base: BASE, changes: CHANGES, synced: [], untracedFacts: { uncommitted: ['test/wip.test.ts'], baselineAtBase: OLD, baselineNow: text } },
    });
    const r = reasons(s);
    expect(r.some((x) => x.includes(SHOP))).toBe(false);
    expect(r).toContain(BASELINED_OWN('test/own.test.ts#mine', 'test/own.test.ts'));
  });
});
