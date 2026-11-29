// Phase 10 plan 12 (10-ac-2r, D-13 shrinking D-08): a skill source names no next stage file itself; `accord anchor` prints the file on its `Stage file:` line, so no skill can drift from it.
// STILL_TO_CONVERT is the shrinking list of files that still do; each later plan removes its files (intent.md in plan 13, review.md in plan 14, build.md and build-no-plan.md in plan 15), and the test fails
// when a listed file no longer names one, so an emptied entry cannot be left behind.
import { describe, expect, it } from 'vitest';
import { skills } from '../src/index.js';

/** The skill sources that still name a next stage file themselves, as keys of `skills`. Plans 13 to 15 empty it. */
export const STILL_TO_CONVERT: readonly string[] = ['accord/intent.md', 'accord/review.md', 'accord/build.md', 'accord/build-no-plan.md'];

const STAGES = 'intent|approach|plan|build|review|verify|lane-s|lane-r';
/** A line that names the next stage's file: `next:`, `Next:` or `names next,` followed by `./<stage>.md` in backticks, or a "go to `accord-<stage>`" line. */
const NAMES_NEXT = new RegExp(`(?:\\bnext:|\\bnames next,)\\s*\`\\./(?:${STAGES})\\.md\`|go to \`accord-(?:intent|approach|plan|build|review|verify)\``, 'i');

/** The lines of a text that name a next stage file, with their 1-based line numbers. */
export function nextStageLines(text: string): { line: number; text: string }[] {
  return text
    .split('\n')
    .map((t, i) => ({ line: i + 1, text: t }))
    .filter((l) => NAMES_NEXT.test(l.text));
}

describe('no skill names a next stage file itself (10-ac-2r, D-13)', () => {
  const sources = Object.entries(skills).map(([key, text]) => ({ key, path: `packages/core/skills/${key}`, text }));

  it('risk:regression a skill source outside the list of files still to convert names no next stage file (10-ac-2r, D-13)', () => {
    expect(sources.length, 'the skill sources are loaded').toBeGreaterThan(20);
    const offences = sources
      .filter((s) => !STILL_TO_CONVERT.includes(s.key))
      .flatMap((s) => nextStageLines(s.text).map((l) => `${s.path}:${l.line}: names a next stage file; end on the anchor's Stage file: line instead: ${l.text.trim()}`));
    expect(offences).toEqual([]);
  });

  it('risk:regression a file on the list of files still to convert still names a next stage file (10-ac-2r, D-13)', () => {
    for (const key of STILL_TO_CONVERT) {
      const source = sources.find((s) => s.key === key);
      expect(source, `${key} is a skill source`).toBeDefined();
      expect(nextStageLines(source?.text ?? '').length, `packages/core/skills/${key} no longer names a next stage file: remove it from STILL_TO_CONVERT`).toBeGreaterThan(0);
    }
  });

  it('risk:regression the scan names the file and the line, finds the old approach.md step 6 and each form it forbids, and passes the anchor line (10-ac-2r, D-13)', () => {
    const old = '5. Yes.\n\n6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it\n   fails, stop.\n';
    expect(nextStageLines(old)).toEqual([{ line: 3, text: '6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it' }]);
    for (const line of [
      '9. Next: `./build.md`.',
      '8. When every task has a ledger line, next: `./review.md`. Otherwise stop.',
      'and go to the stage it names next, `./verify.md`, which reads the record.',
      'Next: `./lane-s.md`',
      'Then go to `accord-review`.',
    ]) expect(nextStageLines(line), line).toHaveLength(1);
    for (const line of [
      'Run `accord anchor <id>` and read the file its `Stage file:` line names.',
      'A lane S ticket follows `./lane-s.md`; the next round reads `./review-record.md`.',
      'The next step is the owner\'s approval.',
    ]) expect(nextStageLines(line), line).toEqual([]);
    // a copy of approach.md with its old step 6 restored is caught, and is named by file and line
    const approach = skills['accord/approach.md'] ?? '';
    const restored = approach.replace(/\n6\. [^\n]*(?:\n {3}[^\n]*)*/, '\n6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it\n   fails, stop.');
    expect(restored).not.toBe(approach);
    expect(nextStageLines(restored).map((l) => l.text)).toEqual(['6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it']);
  });
});
