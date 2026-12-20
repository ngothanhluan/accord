// The five cut-off constants of the review and record findings fixes (R2, R3): each is exported from the core index, all five hold one value, and that value is the lens-section cut-off or a later release, so no ticket claimed before it meets a new refusal. The tests state behaviour only.
import { expect, it } from 'vitest';
import { ANSWERS_PATH_FROM, FIX_REPORT_KEY_FROM, JUDGE_PLACE_FROM, LENS_BLOCK_FROM, LENS_SECTION_FROM, SCREENSHOTS_TRUST_FROM } from '../src/index.js';

const parts = (v: string): number[] => v.split('.').map(Number);
/** Numeric part-by-part comparison of two plain x.y.z versions: negative when a is lower. */
function compare(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

it('risk:regression the five Phase 21 cut-offs are exported, plain versions, one value, and not below the lens-section cut-off (R2, R3)', () => {
  const all = { FIX_REPORT_KEY_FROM, JUDGE_PLACE_FROM, LENS_BLOCK_FROM, ANSWERS_PATH_FROM, SCREENSHOTS_TRUST_FROM };
  for (const [name, v] of Object.entries(all)) {
    expect(v, name).toMatch(/^\d+\.\d+\.\d+$/);
    expect(compare(v, LENS_SECTION_FROM), name).toBeGreaterThanOrEqual(0);
  }
  expect(new Set(Object.values(all)).size, 'the five cut-offs hold one value').toBe(1);
});
