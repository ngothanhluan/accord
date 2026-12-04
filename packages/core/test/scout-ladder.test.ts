// Phase 9 D-01, D-02, D-03, D-08: the ladder's plan for every start a team can configure, its next step, and one structured kind for each failure the scout check returns.
import { describe, expect, it } from 'vitest';
import { nextStep, repairPlan, SCOUT_LADDER, scoutCheck, scoutStart } from '../src/index.js';
import type { AttemptKind, Rung } from '../src/index.js';
import { SCOUT_FAILURE_KINDS } from '../src/scout/check.js';

const rung = (model: string, effort: Rung['effort']): Rung => ({ model, effort });
const names = (r: { rungs: Rung[] }): string[] => r.rungs.map((x) => `${x.model} ${x.effort}`);

describe('the start rung (D-02)', () => {
  it('risk:calculation no models.scout starts at haiku low and an entry merges field by field over it (9-ac-2, D-02)', () => {
    expect(scoutStart(undefined)).toEqual(rung('haiku', 'low'));
    expect(scoutStart({})).toEqual(rung('haiku', 'low'));
    expect(scoutStart({ scout: { model: 'sonnet' } })).toEqual(rung('sonnet', 'low'));
    expect(scoutStart({ scout: { model: 'sonnet', effort: 'medium' } })).toEqual(rung('sonnet', 'medium'));
    expect(SCOUT_LADDER.map((r) => `${r.model} ${r.effort}`)).toEqual(['haiku low', 'haiku high', 'sonnet medium', 'opus medium']);
  });
});

describe('the repair plan (R1)', () => {
  it('risk:calculation the default start repairs with haiku high, sonnet medium, opus medium, all named (9-ac-1, D-01)', () => {
    const plan = repairPlan(rung('haiku', 'low'));
    expect(names(plan)).toEqual(['haiku high', 'sonnet medium', 'opus medium']);
    expect(plan.named).toBe(true);
  });

  it('risk:calculation a start above the first rung takes only the rungs above it (9-ac-2, D-02)', () => {
    expect(names(repairPlan(rung('sonnet', 'medium')))).toEqual(['opus medium']);
    expect(names(repairPlan(rung('sonnet', 'low')))).toEqual(['sonnet medium', 'opus medium']);
    expect(names(repairPlan(rung('haiku', 'medium')))).toEqual(['haiku high', 'sonnet medium', 'opus medium']);
    expect(names(repairPlan(rung('haiku', 'high')))).toEqual(['sonnet medium', 'opus medium']);
  });

  it('risk:calculation a start on or above the last rung repeats itself three times, named (R1)', () => {
    expect(names(repairPlan(rung('opus', 'medium')))).toEqual(['opus medium', 'opus medium', 'opus medium']);
    const high = repairPlan(rung('opus', 'high'));
    expect(names(high)).toEqual(['opus high', 'opus high', 'opus high']);
    expect(high.named).toBe(true);
    const max = repairPlan(rung('opus', 'max'));
    expect(names(max)).toEqual(['opus max', 'opus max', 'opus max']);
    expect(max.named).toBe(true);
  });

  it('risk:calculation a start the dispatch cannot name repeats three times with named false (R1, T-09-03)', () => {
    for (const model of ['inherit', 'claude-opus-4-1']) {
      const plan = repairPlan(rung(model, 'medium'));
      expect(plan.rungs).toEqual([rung(model, 'medium'), rung(model, 'medium'), rung(model, 'medium')]);
      expect(plan.named).toBe(false);
    }
  });
});

describe('the next step (D-01, D-03)', () => {
  const start = rung('haiku', 'low');
  const steps = (history: AttemptKind[], outcome: 'pass' | 'fail') => nextStep({ start, history, outcome });

  it('risk:complex-branching a failing first reply gives retry 1 of 3 at haiku high (9-ac-1)', () => {
    expect(steps(['first'], 'fail')).toEqual({ kind: 'retry', n: 1, of: 3, rung: rung('haiku', 'high'), named: true });
    expect(steps(['first', 'repair'], 'fail')).toEqual({ kind: 'retry', n: 2, of: 3, rung: rung('sonnet', 'medium'), named: true });
    expect(steps(['first', 'repair', 'repair'], 'fail')).toEqual({ kind: 'retry', n: 3, of: 3, rung: rung('opus', 'medium'), named: true });
  });

  it('risk:complex-branching the third failed repair asks the owner (9-ac-1)', () => {
    expect(steps(['first', 'repair', 'repair', 'repair'], 'fail')).toEqual({ kind: 'ask', repairs: 3 });
  });

  it('risk:complex-branching any history and a pass gives pass (9-ac-1)', () => {
    expect(steps(['first'], 'pass')).toEqual({ kind: 'pass' });
    expect(steps(['first', 'repair', 'repair', 'repair'], 'pass')).toEqual({ kind: 'pass' });
  });

  it('risk:complex-branching a configured sonnet medium start has one repair and then asks (9-ac-2)', () => {
    const sonnet = rung('sonnet', 'medium');
    expect(nextStep({ start: sonnet, history: ['first'], outcome: 'fail' })).toEqual({ kind: 'retry', n: 1, of: 1, rung: rung('opus', 'medium'), named: true });
    expect(nextStep({ start: sonnet, history: ['first', 'repair'], outcome: 'fail' })).toEqual({ kind: 'ask', repairs: 1 });
  });
});

describe('one kind per failure (D-08)', () => {
  const tracked = ['src/a.ts', 'src/b.ts'];
  const files: Record<string, string> = { 'src/a.ts': 'export const a = foo(1);\n', 'src/b.ts': 'export const b = 2;\n' };
  const check = (text: string, extra: object = {}) => scoutCheck({ text, tracked, read: (paths) => paths.map((p) => files[p]), ...extra });
  const ABSENT = '\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n';

  it('risk:regression a reply with an untracked Files path and a contradicted Absent row gives both kinds in failure order and the same strings (D-08)', () => {
    const result = check('## Files\n- `src/missing.ts`\n' + ABSENT + '| no foo caller | `foo\\(` | `src/` | `src/b.ts` |\n');
    expect(result.kinds).toEqual(['files-untracked', 'absent-contradicted']);
    expect(result.failures).toEqual([
      '## Files lists src/missing.ts, which git does not track; ## Files takes one tracked path per bullet in backticks, and labels and notes go under ## Facts',
      'absent claim "no foo caller" (row 7): src/a.ts:1 matches its pattern outside its allowed hits',
    ]);
  });

  it('risk:regression every failure has a kind of the list, in the same length and order as the failures (D-08)', () => {
    const replies: string[] = [
      '## Facts\n- nothing\n',
      '## Files\n- `src/a.ts`\n\n## Absent\n| a | b | c |\n',
      '## Files\n- `src/missing.ts`\n',
      '## Files\n- `other:src/x.ts`\n',
      '## Files\n- `src/a.ts`\n\n## New files\n- `src/b.ts`\n',
      '## Files\n- `src/a.ts`\n\n## New files\n- `other:src/x.ts`\n',
      '## Files\n- `src/a.ts`\n\n## Facts\n- see src/a.ts:99\n',
      '## Files\n- `src/a.ts`\n' + ABSENT + '| x | `(a+)+$` | `src/` | none |\n',
      '## Files\n- `src/a.ts`\n' + ABSENT + '| x | `(` | `src/` | none |\n',
      '## Files\n- `src/a.ts`\n' + ABSENT + '| x | `foo` | `nowhere/` | none |\n',
    ];
    const seen = new Set<string>();
    for (const text of replies) {
      const result = check(text);
      expect(result.failures.length, text).toBeGreaterThan(0);
      expect(result.kinds, text).toHaveLength(result.failures.length);
      for (const k of result.kinds) {
        expect(SCOUT_FAILURE_KINDS).toContain(k);
        seen.add(k);
      }
    }
    expect([...seen].sort()).toEqual(
      ['absent-invalid', 'absent-no-folder', 'absent-refused', 'citation', 'files-other-repo', 'files-untracked', 'new-files-other-repo', 'new-files-tracked', 'no-files', 'table-fault'].sort(),
    );
  });

  it('risk:regression a passing reply has no failures and no kinds (D-08)', () => {
    const result = check('## Files\n- `src/a.ts`\n');
    expect(result.failures).toEqual([]);
    expect(result.kinds).toEqual([]);
  });
});
